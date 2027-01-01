import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runSoloSoak, soakOptions } from "../scripts/solo-soak.js";

describe("solo soak evidence", () => {
  it("parses the gate command exactly and never defaults a malformed request to a shorter run", () => {
    expect(soakOptions(["--blocks", "100000", "--nodes", "5"])).toMatchObject({ blockCount: 100000, nodeCount: 5 });
    expect(soakOptions(["--blocks=100000"])).toMatchObject({ blockCount: 100000 });
    expect(soakOptions([]).output).not.toBe(soakOptions([]).output);
    for (const argv of [
      ["--blocks"], ["--block", "100000"], ["--nodes", "0"], ["--blocks=100001"],
      ["--blocks=2", "--blocks", "3"], ["--nodes", "2", "--nodes=2"],
      ["--output", ""], ["--output", "one", "--output", "two"], ["--base-port", "-3"],
      ["--base-port", "65535", "--nodes", "2"], ["--blocks", "2.5"], ["--blocks", "1e4"], ["100000"],
    ]) expect(() => soakOptions(argv)).toThrow();
  });

  it("refuses to overwrite any prior attempt before opening a listener", async () => {
    const dir = mkdtempSync(join(tmpdir(), "jg-soak-file-"));
    try {
      const file = join(dir, "previous.json");
      writeFileSync(file, "previous");
      await expect(runSoloSoak(["--output", file, "--blocks", "1"])).rejects.toMatchObject({ code: "EEXIST" });
      expect(readFileSync(file, "utf8")).toBe("previous");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("distinguishes an occupied port from a completed run and reports no endpoint or file path", async () => {
    const dir = mkdtempSync(join(tmpdir(), "jg-soak-port-"));
    const server = createServer();
    try {
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const address = server.address();
      if (!address || typeof address === "string") throw Error("Loopback listener required");
      const args = ["--blocks", "1", "--nodes", "1", "--base-port", String(address.port)];
      for (const outcome of ["failed", "passed"]) {
        if (outcome === "passed") await new Promise<void>(resolve => server.close(() => resolve()));
        const file = join(dir, outcome + ".json");
        const { result, digest } = await runSoloSoak([...args, "--output", file]);
        const raw = readFileSync(file, "utf8");
        expect(createHash("sha256").update(raw).digest("hex")).toBe(digest);
        expect(JSON.parse(raw)).toEqual(result);
        expect(raw).not.toMatch(/127\.0\.|wss?:|peerId|publicKey|minerAddress|privateKey|jg-soak-port-|EADDRINUSE/);
        expect(result).toMatchObject({ mode: "simnet", outcome, nodes: 1, blocksRequested: 1,
          pauseMs: 500, retargetBlocks: 2016, genesisHash: expect.stringMatching(/^[a-f0-9]{64}$/) });
        if (outcome === "failed") {
          expect(result).toMatchObject({ schemaVersion: "jgc-solo-soak-failure/v1", phase: "connect", blocksProduced: 0 });
          expect(result).not.toHaveProperty("allNodesAgree");
        } else {
          expect(result).toMatchObject({ schemaVersion: "jgc-solo-soak/v1", blocksProduced: 1, allNodesAgree: true,
            partition: { exercised: false, reconnectSynced: false } });
        }
      }
    } finally {
      if (server.listening) server.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
