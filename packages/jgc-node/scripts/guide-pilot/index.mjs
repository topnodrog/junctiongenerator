import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Build-time only. No file supplied by a worker is ever indexed.
const root = fileURLToPath(new URL("../../../../", import.meta.url));
const git = (...args) => execFileSync("git", ["--no-replace-objects", ...args], {
  cwd: root, encoding: "utf8", maxBuffer: 512 * 1024,
});
const topics = {
  connect: "observer node sync seed connection",
  recover: "wallet recovery words backup restore",
  work: "assigned job lease signed settlement",
  privacy: "shielded payments privacy recipient nullifier",
  review: "independent reviewer report review disclosure",
  launch: "gate closure evidence ledger release",
};
const terms = Object.values(topics).flatMap(q => q.split(" "));
const revision = "c11f6b9602b8ea354ac57b1e1a8534f59935c9ac";
const files = [];
for (const folder of ["docs/mainnet", "packages/jgc-node/docs"]) {
  const names = git("ls-tree", "-z", revision + ":" + folder).split("\0")
    .map(row => /^100(?:644|755) blob [0-9a-f]{40}\t([A-Z0-9_-]+\.md)$/.exec(row)?.[1]).filter(Boolean).sort();
  for (const name of names) {
    const path = folder + "/" + name;
    const text = git("show", revision + ":" + path).toLowerCase();
    const title = text.match(/^# (.+)$/m)?.[1].match(/[a-z]+/g) ?? [];
    const words = text.match(/[a-z]+/g) ?? [];
    const counts = new Map();
    for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1);
    files.push({ path, words: words.length, counts: terms.map(t => counts.get(t) ?? 0),
      titles: terms.flatMap((t, i) => title.includes(t) ? [i] : []) });
  }
}
const expected = { revision, topics, files };
const data = JSON.parse(readFileSync(new URL("./guides.json", import.meta.url), "utf8"));
if (JSON.stringify(data) !== JSON.stringify(expected)) throw Error("Pinned guide features differ");
console.log("Verified", files.length, "public guide feature rows at", revision);
