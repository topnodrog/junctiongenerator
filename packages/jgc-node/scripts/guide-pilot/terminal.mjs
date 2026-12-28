import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { stdin, stdout } from "node:process";
import { check, PilotError } from "./batch.mjs";

// The underlying peer library logs addresses. The terminal gets only approved
// messages and results. Never echo private input, save history or print errors.
console.log = console.warn = console.error = console.info = console.debug = () => {};
const say = line => stdout.write(line + "\n");
const input = createInterface({ input: stdin, terminal: !!stdin.isTTY, historySize: 0,
  output: new Writable({ write(_chunk, _encoding, done) { done(); } }) });
const lines = input[Symbol.asyncIterator]();
const stop = new AbortController();
input.on("SIGINT", () => { stop.abort(); input.close(); });
process.on("SIGINT", () => { stop.abort(); input.close(); });
async function ask(label) {
  stdout.write(label + "  ");
  const { done, value } = await lines.next();
  say("");
  check(!done && !stop.signal.aborted, "Stopped.");
  return value.trim();
}

export async function command(main) {
  try { await main({ ask, say, signal: stop.signal }); }
  catch (e) {
    say(e instanceof PilotError ? e.message : "Check stopped. Verify the kit, network and free disk space.");
    process.exitCode = 1;
  } finally { input.close(); }
}
