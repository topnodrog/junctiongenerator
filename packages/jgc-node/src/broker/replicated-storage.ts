/** Private, two-replica rehearsal for small testnet results. No listener, wallet or payment authority. */
import { createCipheriv, createDecipheriv, createHash, generateKeySync, randomBytes, type KeyObject } from "node:crypto";
import { pqIsValidPublicKey, PQ_SIZES, pqSignHash, pqVerifyHashSignature } from "../crypto/pq-signatures.js";

const domain = "jg-test-storage/v1";
const limit = 128 * 1024;
const overhead = 12 + 16; // IV and authentication tag
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const isDigest = (s: string) => typeof s === "string" && /^[0-9a-f]{64}$/.test(s);

type Pair<T> = readonly [T, T];
type Challenge = Readonly<{ id: string; nonce: string }>;
type Answer = { bytes: Buffer | null; signature: string };
export interface StorageReplica {
  read(challenge: Challenge, signal: AbortSignal): Promise<Answer>;
  repair(id: string, bytes: Buffer, signal: AbortSignal): Promise<void>;
}

interface Terms {
  expiresAtMs: number;
  publicKeys: Pair<string>;
}

function context({ expiresAtMs, publicKeys }: Terms): Buffer {
  if (!Number.isSafeInteger(expiresAtMs) || expiresAtMs <= Date.now()) throw Error("Storage contract expired");
  if (!Array.isArray(publicKeys) || publicKeys.length !== 2 ||
      ![publicKeys[0], publicKeys[1]].every(k => pqIsValidPublicKey(k) && k === k.toLowerCase()) ||
      publicKeys[0] === publicKeys[1]) {
    throw Error("Two distinct storage keys required");
  }
  return Buffer.from(JSON.stringify([domain, expiresAtMs, ...publicKeys]));
}

/** Keep the key and contract on the client. Only the sealed bytes and their ID go to storage. */
export function sealResult(data: Buffer, terms: Terms) {
  if (!Buffer.isBuffer(data) || !data.length || data.length > limit) throw Error("Invalid result size");
  const key = generateKeySync("aes", { length: 256 });
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(context(terms));
  const bytes = Buffer.concat([iv, cipher.update(data), cipher.final(), cipher.getAuthTag()]);
  const contract = { id: hash(bytes), expiresAtMs: terms.expiresAtMs, publicKeys: [...terms.publicKeys] as const };
  return { contract, key, bytes };
}

function message({ id, nonce }: Challenge, bytes: Buffer | null) {
  if (!isDigest(id) || !isDigest(nonce)) throw Error("Invalid storage challenge");
  if (bytes !== null && (!Buffer.isBuffer(bytes) || bytes.length <= overhead ||
      bytes.length > limit + overhead || hash(bytes) !== id)) throw Error("Invalid stored object");
  return createHash("sha3-256").update([domain, id, nonce, bytes === null ? "missing" : "present"].join("/"))
    .update(bytes ?? "").digest();
}

/** A missing file must be reported explicitly. Corruption or silence never authorizes a write. */
export function answerStorageRead(request: Challenge, bytes: Buffer | null, privateKey: string): Answer {
  return { bytes, signature: pqSignHash(privateKey, message(request, bytes)) };
}

async function bounded<T>(expiresAtMs: number, action: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const ms = Math.min(10_000, expiresAtMs - Date.now());
  if (ms <= 0) throw Error("Storage contract expired");
  const end = performance.now() + ms;
  const controller = new AbortController();
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { controller.abort(); reject(Error("Storage timeout")); }, ms);
  });
  try {
    const value = await Promise.race([action(controller.signal), timeout]);
    if (performance.now() >= end || Date.now() >= expiresAtMs) throw Error("Storage timeout");
    return value;
  } finally { clearTimeout(timer!); }
}

/** Check both full reads on every call. Repair exactly one signed absence and challenge it again. */
export async function restoreResult(contract: Terms & { id: string }, key: KeyObject, replicas: Pair<StorageReplica>) {
  const aad = context(contract);
  const { id, expiresAtMs } = contract;
  const keys = [...contract.publicKeys];
  const stores = [...replicas];
  if (!isDigest(id) || stores.length !== 2) throw Error("Invalid storage contract");
  async function read(index: number) {
    const request = Object.freeze({ id, nonce: randomBytes(32).toString("hex") });
    const { bytes, signature } = await bounded(expiresAtMs, signal => stores[index].read(request, signal));
    if (typeof signature !== "string" || signature.length !== PQ_SIZES.signature * 2 ||
        !pqVerifyHashSignature(signature, message(request, bytes), keys[index])) throw Error("Invalid storage answer");
    return bytes === null ? null : Buffer.from(bytes);
  }

  const copies = await Promise.all([read(0), read(1)]);
  const source = copies[0] ?? copies[1];
  if (!source) throw Error("No surviving replica");
  const decipher = createDecipheriv("aes-256-gcm", key, source.subarray(0, 12));
  decipher.setAAD(aad);
  decipher.setAuthTag(source.subarray(-16));
  const data = Buffer.concat([decipher.update(source.subarray(12, -16)), decipher.final()]);
  const missing = copies.indexOf(null);
  if (missing !== -1) {
    await bounded(expiresAtMs, signal => stores[missing].repair(id, Buffer.from(source), signal));
    if (!(await read(missing))?.equals(source)) throw Error("Storage repair unconfirmed");
  }
  if (Date.now() >= expiresAtMs) throw Error("Storage contract expired");
  return { data, repaired: missing !== -1 };
}
