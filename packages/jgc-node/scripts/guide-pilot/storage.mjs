// Two private files on this job's host. Only the recovered public guide result leaves it.
import { lstatSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { answerStorageRead, restoreResult, sealResult } from "../../dist/broker/replicated-storage.js";
import { pqGenerateKeyPair } from "../../dist/crypto/pq-signatures.js";
import { check } from "./batch.mjs";
import { hash, read } from "./replay.mjs";

function replica(file, id, privateKey) {
  return {
    async read(request) {
      check(request.id === id, "Unexpected storage request.");
      const info = lstatSync(file, { throwIfNoEntry: false });
      check(!info || (info.isFile() && info.nlink === 1), "Invalid replica file.");
      return answerStorageRead(request, info ? read(file, 128 * 1024 + 28) : null, privateKey);
    },
    async repair(object, bytes) {
      check(object === id && hash(bytes) === id, "Unexpected storage repair.");
      writeFileSync(file, bytes, { flag: "wx", mode: 0o600, flush: true });
    },
  };
}

export async function recoverCopies(input) {
  const expected = hash(input);
  const keys = [pqGenerateKeyPair(), pqGenerateKeyPair()];
  const { bytes, key, contract } = sealResult(input, {
    publicKeys: keys.map(k => k.publicKey), expiresAtMs: Date.now() + 60_000,
  });
  const dir = mkdtempSync(join(tmpdir(), "jg-guide-copies-"));
  try {
    const files = keys.map((_, i) => join(dir, String(i)));
    const copies = files.map((file, i) => replica(file, contract.id, keys[i].privateKey));
    for (const copy of copies) await copy.repair(contract.id, bytes);
    const verify = async repaired => {
      const result = await restoreResult(contract, key, copies);
      check(result.repaired === repaired && hash(result.data) === expected, "Guide storage check failed.");
      return result.data;
    };
    await verify(false);
    for (const file of files) {
      unlinkSync(file);
      await verify(true); // The second repair can only read the copy recovered in the first.
    }
    return await verify(false);
  } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); }
}
