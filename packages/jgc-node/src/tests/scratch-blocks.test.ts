import { mkdtempSync, readdirSync, rmSync, truncateSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TESTNET_NETWORK } from "../config/networks.js";
import { JGCNode } from "../network/node.js";
import { BlockProducer, DEFAULT_MINERS, makeContribution, makeGenesisBlock } from "../sim/harness.js";
import { ScratchBlocks } from "../sim/scratch-blocks.js";

test("each simulation retains its own full blocks, detects damage and removes scratch files", () => {
  const dir = mkdtempSync(join(tmpdir(), "jg-sim-"));
  const first = new ScratchBlocks(dir);
  const filename = join(dir, readdirSync(dir)[0]);
  const second = new ScratchBlocks(dir);
  try {
    const genesis = makeGenesisBlock();
    const block = new BlockProducer(genesis).produceBlock(DEFAULT_MINERS.map(miner => makeContribution(miner, 1)));
    first.set("a", genesis);
    first.set("b", block);
    second.set("b", block);
    expect(first.get("a")).toEqual(genesis);
    expect(first.get("b")).toEqual(block);
    expect(first.delete("a")).toBe(true);
    expect(first.has("a")).toBe(false);
    expect(first.get("a")).toBeUndefined();
    truncateSync(filename);
    expect(() => first.get("b")).toThrow("corrupt simulation block");
    expect(second.get("b")).toEqual(block);
    expect(() => new JGCNode({
      listenPort: 0, rpcPort: 0, maxPeers: 8, enableBroker: false, junctionGeneratorMode: false,
      chainId: TESTNET_NETWORK.chainId, networkMagic: TESTNET_NETWORK.networkMagic,
    }, genesis, second)).toThrow("restricted to ephemeral simulations");
  } finally {
    first.close();
    second.close();
    expect(readdirSync(dir)).toEqual([]);
    rmSync(dir, { recursive: true });
  }
});
