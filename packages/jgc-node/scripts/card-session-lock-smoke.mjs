// Run on Windows in a separate process so the clock only affects this check.
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { superviseCard } from "../dist/ops/card-session.js";

assert.equal(process.platform, "win32");
const dir = mkdtempSync(join(tmpdir(), "jgtc-status-"));
const view = join(dir, "session-status.json");
const staged = view + ".tmp";
const read = file => JSON.parse(readFileSync(file, "utf8"));
const start = (id, expiresAt = 0) => superviseCard(dir, [], { id, selected: { expiresAt } });

async function finish(id, endsAt, pending) {
  await assert.rejects(start("contender"), { code: "EADDRINUSE" });
  const before = read(staged);
  assert.deepEqual([before.cardId, before.state, before.endsAt], [id, pending, endsAt]);
  chmodSync(view, 0o600);
  let status;
  for (let i = 0; i < 100; i++) {
    status = read(view);
    if (status.cardId === id && status.state === "Expired") break;
    await wait(20);
  }
  assert.deepEqual([status.cardId, status.state, status.endsAt], [id, "Expired", endsAt]);
  assert.equal(existsSync(staged), false);
}

try {
  writeFileSync(join(dir, "pause-settings.json"), JSON.stringify({ manual: true, quietStart: null }));
  writeFileSync(view, "{}");
  // The read-only destination causes a real Windows EPERM. Advance only the
  // controller's poll and wall clock before the real rename retry can run.
  mock.timers.enable({ apis: ["Date", "setInterval"], now: Date.now() });
  const deadline = Date.now() + 500;
  chmodSync(view, 0o444);
  await start("first", deadline);
  assert.equal(read(staged).state, "Paused");
  mock.timers.tick(1000);
  await finish("first", deadline, "Paused");

  // The next owner can acquire the lock, and must also hold it during its last write.
  chmodSync(view, 0o444);
  await start("next");
  await finish("next", 0, "Expired");
  console.log("Contenders refused during pending pause and expiry writes. Next owner acquired the lock.");
} finally {
  mock.timers.reset();
  if (existsSync(view)) chmodSync(view, 0o600);
  rmSync(dir, { recursive: true, force: true });
}
