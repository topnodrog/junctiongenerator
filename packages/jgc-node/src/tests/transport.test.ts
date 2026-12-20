import { jest } from "@jest/globals";
import { createNetworkGenesis, TESTNET_NETWORK } from "../config/networks.js";
import { JGCNode } from "../network/node.js";
import { dialPeer, maintainPeers, startP2PServer } from "../network/transport.js";
import { MessageType, type Hash256, type NodeConfig, type PeerMessage } from "../types/index.js";
import { BlockProducer, makePeer, mineBlocks } from "../sim/harness.js";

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

describe("WebSocket transport", () => {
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
      const deadline = Date.now() + 10000;
      while (client.getChainInfo().tipHeight < 15 && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 25));
      }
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
