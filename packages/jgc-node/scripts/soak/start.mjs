import { stdin, stdout } from "node:process";
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { check, observe, privateSeed, selfTest, SoakError } from "./observer.mjs";

// Only our own prompts, fixed errors and numeric results go to the console.
// In particular, do not print peer-library diagnostics or remember invitations.
console.log = console.debug = console.info = console.warn = console.error = () => {};
const say = text => stdout.write(text + "\n");
const stop = new AbortController();
const input = createInterface({ input: stdin, terminal: Boolean(stdin.isTTY), historySize: 0,
  output: new Writable({ write(_bytes, _encoding, done) { done(); } }) });
const lines = input[Symbol.asyncIterator]();
function cancel() { stop.abort(); input.close(); }
input.on("SIGINT", cancel);
process.on("SIGINT", cancel);

async function ask(prompt) {
  stdout.write(prompt + "  ");
  const { done, value } = await lines.next();
  say("");
  check(!done && !stop.signal.aborted, "Stopped. No completed run.");
  return value.trim();
}

async function main() {
  say("Junction Generator | Windows testnet observer");
  say("No wallet, payments or remote access. Ctrl+C stops the check.");
  say("Input is hidden. Press Enter after each answer.");
  const mode = await ask("1  Check this PC offline (recommended)\n2  Join a scheduled live soak\nChoose 1 or 2");
  if (mode === "1") {
    await selfTest(stop.signal);
    say("Offline check passed. Restart, reconnect and replies worked on this PC only.");
    return;
  }
  check(mode === "2", "Choose 1 or 2 next time.");
  say("Use only a private invitation from the project maintainer.");
  say("The connection service can see your IP. The seed sees session timing and chain status.");
  say("Uses data, disk, CPU and power. Results stay here unless you share them.");
  const minutes = await ask("Minutes to watch after sync (10, 60, 1440 or 4320)");
  check(["10", "60", "1440", "4320"].includes(minutes), "Choose a listed duration.");
  check(await ask("Type YES to join for " + minutes + " minutes") === "YES", "Cancelled before connecting.");
  const url = privateSeed(await ask("Paste the private wss address (hidden)"));
  say("Checking the seed. Allow up to two minutes for the handshake.");
  const result = await observe({ url, duration: Number(minutes) * 60_000, signal: stop.signal, say });
  say("Watch complete. Both offline checks and reconnect passed.");
  say("Optional private summary");
  say("JGTC observer | " + result.minutes + " min | restart + reconnect OK | blocks " +
    result.from + " to " + result.to + " | " + result.blocks + " new");
  if (result.blocks === 0) say("No chain growth observed during this watch.");
  say("This checks connectivity and history only. No work was submitted.");
}

try { await main(); }
catch (error) {
  say(error instanceof SoakError ? error.message : "Check incomplete. Verify the kit, connection and free disk space.");
  process.exitCode = 1;
} finally {
  input.close();
  stdin.unref?.();
}
