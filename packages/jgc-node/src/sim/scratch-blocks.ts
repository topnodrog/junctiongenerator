import { createHash, randomUUID } from "node:crypto";
import { closeSync, openSync, readSync, unlinkSync, writeSync } from "node:fs";
import { join } from "node:path";
import type { BlockIndex } from "../network/node.js";
import { decodeBlock, encodeBlock } from "../storage/persistence.js";
import type { Block } from "../types/index.js";

// One private, disposable file per simulated node. Retain every body for
// catch-up and fork validation without keeping gigabytes of proofs in RAM.
export class ScratchBlocks implements BlockIndex {
  private readonly path: string;
  private readonly fd: number;
  private readonly index = new Map<string, { offset: number; size: number; digest: string }>();
  private end = 0;

  constructor(directory: string) {
    this.path = join(directory, `simnet-${randomUUID()}.tmp`);
    this.fd = openSync(this.path, "wx+", 0o600);
  }

  has(hash: string) { return this.index.has(hash); }
  delete(hash: string) { return this.index.delete(hash); }

  set(hash: string, block: Block) {
    const body = encodeBlock(block);
    const digest = createHash("sha256").update(body).digest("hex");
    if (this.index.get(hash)?.digest === digest) return;
    const size = writeSync(this.fd, body, 0, body.length, this.end);
    if (size !== body.length) throw new Error("incomplete simulation block write");
    this.index.set(hash, { offset: this.end, size, digest });
    this.end += size;
  }

  get(hash: string) {
    const entry = this.index.get(hash);
    if (!entry) return;
    const body = Buffer.alloc(entry.size);
    if (readSync(this.fd, body, 0, entry.size, entry.offset) !== entry.size ||
        createHash("sha256").update(body).digest("hex") !== entry.digest) {
      throw new Error("corrupt simulation block");
    }
    return decodeBlock(body);
  }

  close() {
    closeSync(this.fd);
    unlinkSync(this.path);
  }
}
