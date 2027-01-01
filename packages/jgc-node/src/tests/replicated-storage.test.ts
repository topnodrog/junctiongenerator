import { jest } from "@jest/globals";
import { answerStorageRead, restoreResult, sealResult, type StorageReplica } from "../broker/replicated-storage.js";
import { pqGenerateKeyPair } from "../crypto/pq-signatures.js";

const [a, b] = [pqGenerateKeyPair(), pqGenerateKeyPair()];
const input = Buffer.from("Public guide scores for the storage rehearsal");
const terms = () => ({ publicKeys: [a.publicKey, b.publicKey] as const, expiresAtMs: Date.now() + 60_000 });

function setup() {
  const { bytes, key, contract } = sealResult(input, terms());
  const nonces = new Set<string>();
  function replica(privateKey: string) {
    const store: StorageReplica & { copy: Buffer | null; writes: number } = {
      copy: Buffer.from(bytes), writes: 0,
      read: async (request, _signal) => {
        expect(request.id).toBe(contract.id);
        expect(nonces.has(request.nonce)).toBe(false);
        nonces.add(request.nonce);
        return answerStorageRead(request, store.copy, privateKey);
      },
      repair: async (id, data, _signal) => {
        expect(id).toBe(contract.id);
        store.copy = data;
        store.writes++;
      },
    };
    return store;
  }
  const pair = [replica(a.privateKey), replica(b.privateKey)] as const;
  const run = () => restoreResult(contract, key, pair);
  return { contract, key, bytes, pair, run, nonces };
}

describe("two encrypted test replicas", () => {
  afterEach(() => { jest.useRealTimers(); });

  it("limits object size and requires two distinct, canonical keys", () => {
    const t = terms();
    for (const size of [0, 128 * 1024 + 1]) expect(() => sealResult(Buffer.alloc(size), t)).toThrow(/size/);
    expect(sealResult(Buffer.alloc(128 * 1024), t).bytes.length).toBe(128 * 1024 + 28);
    for (const other of [a.publicKey, b.publicKey.toUpperCase(), ""]) {
      expect(() => sealResult(input, { ...t, publicKeys: [a.publicKey, other] })).toThrow(/distinct/);
    }
    expect(() => sealResult(input, { ...t, expiresAtMs: Date.now() })).toThrow(/expired/);
    const first = sealResult(input, t), second = sealResult(input, t);
    expect(first.bytes.includes(input)).toBe(false);
    expect(first.contract.id).not.toBe(second.contract.id);
  });

  it.each([0, 1])("repairs missing replica %i from a full read and challenges it again", async index => {
    const { pair, run, nonces, bytes } = setup();
    pair[index].copy = null;
    expect(await run()).toEqual({ data: input, repaired: true });
    expect(nonces.size).toBe(3);
    expect(pair[index].copy).toEqual(bytes);
    expect(await run()).toEqual({ data: input, repaired: false });
    expect(nonces.size).toBe(5);
    expect(pair[index].writes).toBe(1);
    expect(pair[1 - index].writes).toBe(0);
  });

  it("rejects stale presence and absence, wrong holders and a changed answer", async () => {
    for (const missing of [false, true]) {
      const { pair: [first], run } = setup();
      if (missing) first.copy = null;
      const original = first.read;
      first.read = async (request, signal) => {
        const saved = await original(request, signal);
        first.read = async () => saved;
        return saved;
      };
      if (!missing) await run();
      await expect(run()).rejects.toThrow(/answer/);
      expect(first.writes).toBe(missing ? 1 : 0);
    }
    const { pair: [first, second], run } = setup();
    const original = first.read;
    first.read = second.read;
    await expect(run()).rejects.toThrow(/answer/);
    first.read = async (...args) => ({ ...await original(...args), bytes: null });
    await expect(run()).rejects.toThrow(/answer/);
    expect(first.writes + second.writes).toBe(0);
  });

  it("rejects altered, oversized and unrelated replies before sending repair bytes", async () => {
    const { pair: [first, second], run, bytes } = setup();
    const read = first.read;
    second.copy = null;
    const changed = Buffer.from(bytes);
    changed[0] ^= 1;
    for (const replacement of [changed, Buffer.alloc(128 * 1024 + 29), sealResult(input, terms()).bytes]) {
      first.read = async (...args) => ({ ...await read(...args), bytes: replacement });
      await expect(run()).rejects.toThrow(/object/);
    }
    expect(second.writes).toBe(0);
  });

  it("never repairs from corruption, a wrong client key, changed terms or two absent files", async () => {
    const { pair, contract, key, run } = setup();
    pair[1].copy = null;
    await expect(restoreResult(contract, sealResult(input, terms()).key, pair)).rejects.toThrow();
    await expect(restoreResult({ ...contract, expiresAtMs: contract.expiresAtMs + 1 }, key, pair)).rejects.toThrow();
    pair[0].copy![0] ^= 1;
    await expect(run()).rejects.toThrow(/object/);
    pair[0].copy = null;
    await expect(run()).rejects.toThrow(/surviving/);
    expect(pair[0].writes + pair[1].writes).toBe(0);
  });

  it("requires a verified read after repair and tolerates a lost write reply on retry", async () => {
    const { pair: [first], run } = setup();
    first.copy = null;
    const repair = first.repair;
    first.repair = async () => {};
    await expect(run()).rejects.toThrow(/unconfirmed/);
    first.repair = async (...args) => { await repair(...args); throw Error("lost reply"); };
    await expect(run()).rejects.toThrow(/lost reply/);
    expect(await run()).toEqual({ data: input, repaired: false });
    expect(first.writes).toBe(1);
  });

  it("aborts a silent reader, refuses late replies and never calls an expired contract", async () => {
    jest.useFakeTimers();
    const { pair: [first, second], contract, run } = setup();
    second.copy = null;
    let requestSignal: AbortSignal | undefined;
    const original = first.read;
    first.read = (_request, signal) => new Promise(() => { requestSignal = signal; });
    const stalled = expect(run()).rejects.toThrow(/timeout/);
    await jest.advanceTimersByTimeAsync(10_000);
    await stalled;
    expect(requestSignal?.aborted).toBe(true);
    first.read = async (...args) => {
      const result = await original(...args);
      jest.setSystemTime(contract.expiresAtMs);
      return result;
    };
    await expect(run()).rejects.toThrow(/timeout/);
    await expect(run()).rejects.toThrow(/expired/);
    expect(second.writes).toBe(0);
  });
});
