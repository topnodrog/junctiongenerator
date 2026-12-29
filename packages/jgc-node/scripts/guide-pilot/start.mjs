import { command } from "./terminal.mjs";
import { check, createRound, invite, parseInvite, parseRound } from "./batch.mjs";
import { groups, privateSeed, rehearse, run } from "./network.mjs";

function show(summary, say) {
  say(summary.verified + " distinct signatures verified. " + summary.scores + " scores across " + summary.guides + " guides.");
  if (!summary.complete) {
    say("Incomplete. Missing assignments " + summary.missing.join(", ") + ".");
    process.exitCode = 2;
    return;
  }
  for (const [topic, path] of Object.entries(summary.best)) say(topic + "  " + path);
  say("All answers reproduced after an offline restart. Machine independence needs separate confirmation.");
}

async function main({ ask, say, signal }) {
  say("Junction Generator   |   Public guide search   |   Testnet only");
  say("No wallet or payment. Input is hidden. Press Ctrl+C to stop.");
  say("1  Check this PC offline     2  Create a round     3  Join     4  Review answers");
  const mode = process.argv[2] === "local" ? "1" : await ask("Choose 1 to 4");
  if (mode === "1") {
    say("One PC only. Two local workers and a temporary testnet producer.");
    return show(await rehearse(2, say), say);
  }
  if (mode === "2") {
    const count = Number(await ask("Number of workers including any organizer doing work (2 to 5)"));
    const height = Number(await ask("Trusted testnet checkpoint height"));
    const hash = await ask("Trusted block hash");
    check(height > 0, "Use a recent checkpoint.");
    const round = createRound(count, height, hash);
    say("Save this organizer code for review. Keep it private.");
    say(round.code);
    say("Give each worker one W1 line privately. Wait for the operator to call each group.");
    if (count > 2) say("Call " + groups(count).map(g => g.join(" + ")).join(", then ") + ". Wait for replies between groups.");
    for (let slot = 1; slot <= count; slot++) say(invite(round, slot));
    return;
  }
  check(mode === "3" || mode === "4", "Unknown choice.");
  const round = mode === "3" ? parseInvite(await ask("Paste your W1 invitation"))
    : parseRound(await ask("Paste your private G1 organizer code"));
  check(round.height > 0, "Use a recent checkpoint.");
  say("Check block " + round.height + " with the operator before continuing.");
  say(round.hash);
  let slot, answers;
  if (mode === "3") {
    slot = round.slot;
    say("Assignment " + slot + " of " + round.count + ".");
    say("The testnet records a disposable public key, test address, time and result commitment.");
  } else {
    answers = [];
    while (answers.length < round.count) {
      const line = await ask("Paste answer " + (answers.length + 1) + " or press Enter to finish");
      if (!line) break;
      answers.push(line);
    }
    check(answers.length, "No answers supplied.");
  }
  say("The operator and network provider may see your IP. Use only a trusted operator.");
  const url = privateSeed(await ask("Private WSS address"));
  check(await ask("Type YES to connect for this check") === "YES", "Stopped before connecting.");
  const { result, reply } = await run({ url, round, slot, lines: answers, announce: say, signal });
  if (reply) {
    say("Confirmed after offline restart. Return this one answer privately to the organizer.");
    say(reply);
  } else show(result, say);
}

await command(main);
