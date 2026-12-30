import { jest } from "@jest/globals";
import { createNetworkGenesis, TESTNET_NETWORK } from "../config/networks.js";
import { JGCNode } from "../network/node.js";
import { dialPeer, maintainPeers, startP2PServer } from "../network/transport.js";
import { MessageType, type Hash256, type NodeConfig, type PeerMessage } from "../types/index.js";
import { BlockProducer, DEFAULT_MINERS, makeContribution, makeMessage, makePeer, mineBlocks } from "../sim/harness.js";

function config(): NodeConfig {
  return {
    listenPort: 0,
    rpcPort: 0,
    networkMagic: TESTNET_NETWORK.networkMagic,
    maxPeers: 8,
    enableBroker: false,
    junctionGeneratorMode: false,
    chainId: TESTNET_NETWORK.chainId,
    consensusVersion: TESTNET_NETWORK.consensusVersion,
    proofMode: TESTNET_NETWORK.proofMode,
    requireNetworkIdentity: true,
  };
}

async function extend(node: JGCNode, label: string) {
  const height = node.getChainInfo().tipHeight + 1;
  for (const miner of DEFAULT_MINERS) {
    expect((await node.broadcastComputeProof(makeContribution(miner, height, label))).ok).toBe(true);
  }
  const block = node.buildBlockCandidate();
  expect((await node.submitBlock(block)).ok).toBe(true);
  return block;
}

async function until(condition: () => boolean) {
  const deadline = Date.now() + 10000;
  while (!condition() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 25));
  expect(condition()).toBe(true);
}

describe("WebSocket transport", () => {
  test.each([false, true])("finds the common ancestor after a split (source knows the stale tip: %s)", async known => {
    const genesis = createNetworkGenesis(TESTNET_NETWORK);
    const seed = new JGCNode({ ...config(), requireNetworkIdentity: false }, genesis);
    const client = new JGCNode(config(), genesis);
    const genesisHash = client.getChainInfo().tipHash;
    expect((await client.submitBlock(await extend(seed, "shared"))).ok).toBe(true);
    const common = seed.getChainInfo().tipHash;
    const stale = await extend(client, "isolated");
    const isolated = client.getChainInfo().tipHash;
    await extend(seed, "winner");
    await extend(seed, "winner");
    if (known) {
      seed.connectPeer(makePeer("history", "local").conn);
      await seed.processMessage("history", makeMessage(MessageType.BLOCK, stale));
      seed.disconnectPeer("history");
    }
    const received = jest.spyOn(seed, "processMessage");
    const server = await startP2PServer(seed, 0);
    try {
      await dialPeer(client, `ws://127.0.0.1:${server.port}`);
      await until(() => client.getChainInfo().tipHash === seed.getChainInfo().tipHash);
      const requests = received.mock.calls.map(([, message]) => message);
      expect(requests.find(m => m.type === MessageType.GETHEADERS)?.payload)
        .toEqual({ fromHashes: [isolated, common, genesisHash] });
      expect(requests.filter(m => m.type === MessageType.GETDATA).map(m => (m.payload as { hashes: Hash256[] }).hashes.length))
        .toEqual([2]);
      expect(client.verifiedOutboundPeerCount()).toBe(1);
    } finally { await server.close(); }
  }, 20000);

  test("learns an equal-height branch without switching until it has more work", async () => {
    const genesis = createNetworkGenesis(TESTNET_NETWORK);
    const seed = new JGCNode(config(), genesis);
    const client = new JGCNode(config(), genesis);
    await extend(seed, "first");
    await extend(client, "second");
    const before = client.getChainInfo().tipHash;
    const received = jest.spyOn(client, "processMessage");
    const server = await startP2PServer(seed, 0);
    try {
      await dialPeer(client, `ws://127.0.0.1:${server.port}`);
      await until(() => received.mock.calls.some(([, m]) => m.type === MessageType.BLOCK));
      expect(client.getChainInfo().tipHash).toBe(before);
      await extend(seed, "first");
      await until(() => client.getChainInfo().tipHash === seed.getChainInfo().tipHash);
    } finally { await server.close(); }
  }, 20000);

  test("can resume through older peers and known pages without looping on an empty reply", async () => {
    const genesis = createNetworkGenesis(TESTNET_NETWORK);
    const node = new JGCNode({ ...config(), requireNetworkIdentity: false }, genesis);
    const origin = node.getChainInfo().tipHash;
    const block = await extend(node, "shared");
    const shared = node.getChainInfo().tipHash;
    await extend(node, "split");
    const { conn, sent } = makePeer("earlier", "local");
    node.connectPeer(conn);
    const requests = () => sent.filter(m => m.type === MessageType.GETHEADERS).map(m => m.payload);
    const reply = (headers: typeof block.header[]) =>
      node.processMessage("earlier", makeMessage(MessageType.HEADERS, { headers }));
    try {
      await node.processMessage("earlier", makeMessage(MessageType.VERSION, { startHeight: 3 }));
      // Older peers can stop on a known inactive tip instead of trying the next hash.
      await reply([]);
      expect(requests()[1]).toEqual({ fromHashes: [origin] });
      await reply([block.header]);
      expect(requests()[2]).toEqual({ fromHashes: [shared] });
      await reply([block.header]);
      await reply([]);
      expect(requests()).toHaveLength(3);
    } finally { node.disconnectPeer("earlier"); }
  });

  test("a fresh validator downloads history across multiple peer message windows", async () => {
    const genesis = createNetworkGenesis(TESTNET_NETWORK);
    const seed = new JGCNode({ ...config(), requireNetworkIdentity: false }, genesis);
    const source = makePeer("test-producer", "local");
    seed.connectPeer(source.conn);
    await mineBlocks(seed, "test-producer", new BlockProducer(genesis), 15);
    const server = await startP2PServer(seed, 0);
    const client = new JGCNode({ ...config(), peerMessagesPerWindow: 10, peerMessageWindowMs: 200 }, genesis);
    try {
      await dialPeer(client, `ws://127.0.0.1:${server.port}`);
      await until(() => client.getChainInfo().tipHeight === 15);
      expect(client.getChainInfo().tipHash).toBe(seed.getChainInfo().tipHash);
      expect(client.peerCount()).toBe(1);
      expect(client.verifiedOutboundPeerCount()).toBe(1);
      expect(seed.verifiedOutboundPeerCount()).toBe(0);
    } finally { await server.close(); }
  }, 20000);

  test("redials a seed that stops answering and resumes from the last accepted block", async () => {
    const genesis = createNetworkGenesis(TESTNET_NETWORK);
    const seed = new JGCNode({ ...config(), requireNetworkIdentity: false }, genesis);
    seed.connectPeer(makePeer("test-producer", "local").conn);
    await mineBlocks(seed, "test-producer", new BlockProducer(genesis), 15);

    let headerRequests = 0;
    const blockRequests: number[] = [];
    const processMessage = seed.processMessage.bind(seed);
    const seedMessages = jest.spyOn(seed, "processMessage").mockImplementation(async (peerId, message) => {
      if (message.type === MessageType.GETHEADERS && ++headerRequests === 1) return;
      if (message.type === MessageType.GETDATA) {
        const { hashes } = message.payload as { hashes: Hash256[] };
        blockRequests.push(hashes.length);
        if (blockRequests.length === 1) {
          await processMessage(peerId, { ...message, payload: { hashes: hashes.slice(0, 4) } });
          return;
        }
      }
      await processMessage(peerId, message);
    });

    const server = await startP2PServer(seed, 0);
    const client = new JGCNode({ ...config(), peerSyncTimeoutMs: 1_000 }, genesis);
    const connections = maintainPeers(client, [`ws://127.0.0.1:${server.port}`], { retryMs: 50 });
    try {
      const deadline = Date.now() + 8_000;
      while (client.getChainInfo().tipHeight < 15 && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      expect(client.getChainInfo().tipHash).toBe(seed.getChainInfo().tipHash);
      expect(blockRequests).toEqual([15, 11]);
      expect(client.peerCount()).toBe(1);
    } finally {
      connections.close();
      await server.close();
      seedMessages.mockRestore();
    }
  }, 20000);

  test("treats a send racing with socket shutdown as a disconnected peer", async () => {
    const serverNode = new JGCNode(config(), createNetworkGenesis(TESTNET_NETWORK));
    const clientNode = new JGCNode(config(), createNetworkGenesis(TESTNET_NETWORK));
    const server = await startP2PServer(serverNode, 0);
    const peer = await dialPeer(clientNode, `ws://127.0.0.1:${server.port}`);
    expect(peer.info.peerId).not.toContain(peer.info.address);
    const message: PeerMessage = {
      type: MessageType.PING,
      payload: { nonce: 1 },
      timestamp: Math.floor(Date.now() / 1000),
      senderPublicKey: "",
      signature: "",
    };

    peer.disconnect();
    await expect(peer.send(message)).resolves.toBeUndefined();
    expect(clientNode.peerCount()).toBe(0);

    await server.close();
  });
});
