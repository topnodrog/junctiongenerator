import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createSearch, parts, readFiles, words } from "../../src/lib/search.mjs";

const { samples, revision } = JSON.parse(readFileSync("src/lib/samples.json", "utf8"));
const search = createSearch(samples);
function file(name, text) {
  const bytes = new TextEncoder().encode(text);
  return { name, size: bytes.length, arrayBuffer: async () => bytes.buffer };
}

test("the eight example passages still point to the quoted lines", () => {
  assert.match(revision, /^[a-f0-9]{40}$/);
  assert.equal(samples.length, 8);
  for (const { path, line, end, text } of samples) {
    assert.match(path, /^(?:docs|packages)\/[\w./-]+\.md$/);
    assert.ok(!path.includes("..") && text.length && line > 0 && line <= end);
    const lines = readFileSync(path, "utf8").split(/\r?\n/).slice(line - 1, end);
    assert.ok(lines.map(s => s.trim()).join(" ").includes(text), path + " line " + line);
  }
});

test("the CLI and the browser rank the same matches in the same order", () => {
  const hits = search("checksum failure");
  assert.deepEqual(hits.map(hit => [hit.line, hit.matches.length]), [[33, 2], [28, 2], [21, 1], [19, 1]]);
  const run = (...args) => JSON.parse(execFileSync(process.execPath, ["scripts/search.mjs", ...args], { encoding: "utf8" }));
  assert.deepEqual(run("checksum failure"), hits);
  const [match] = run("corrupt checksum", "docs/mainnet/ASSIGNED_WORK.md");
  assert.equal(match.path, "ASSIGNED_WORK.md");
  assert.equal(match.line, 28);
});

test("repetition cannot inflate rank, ties retain input order, punctuation is literal", () => {
  assert.deepEqual(search("FAILURE, checksum checksum").map(x => x.line), [33, 28, 21, 19]);
  assert.deepEqual(search(".*["), []);
  assert.deepEqual(search("absentword"), []);
  assert.deepEqual(search(""), []);
  assert.deepEqual(search("backup"), [samples[1], samples[3]].map(s => ({ ...s, matches: ["backup"] })));
});

test("local files keep line numbers through blank lines and different line endings", async () => {
  const rows = await readFiles([file("notes.MD", "first\r\n\r\nCafe\u0301! 🤝\r試験"), file("two.txt", "café")]);
  assert.deepEqual(createSearch(rows)("CAFÉ").map(x => [x.path, x.line]), [["notes.MD", 3], ["two.txt", 1]]);
  assert.equal(createSearch(rows)("試験")[0].line, 4);
  assert.equal(words("one ONE").size, 1);
  assert.equal(parts(rows[1].text).join(""), rows[1].text);
});

test("size and type checks happen before opening files", async () => {
  const unread = { name: "a.md", size: 1, arrayBuffer: assert.fail };
  for (const group of [[], Array(21).fill(unread), [{ ...unread, name: "text.md.exe" }],
    [unread, { ...unread, size: 1024 * 1024 }]]) {
    await assert.rejects(() => readFiles(group), /up to 20/);
  }
});

test("a bad file rejects the batch instead of indexing partial data", async () => {
  const good = file("ok.txt", "good");
  const bad = text => file("bad.txt", text);
  await assert.rejects(() => readFiles([bad("   ")]), /no text/);
  await assert.rejects(() => readFiles([good, bad("\0")]), /UTF-8/);
  await assert.rejects(() => readFiles([good, { ...bad("a"), arrayBuffer: async () => Uint8Array.of(255).buffer }]), TypeError);
  await assert.rejects(() => readFiles([good, { ...bad("a"), size: 5 }]), /changed/);
  await assert.rejects(() => readFiles([bad("a".repeat(4001))]), /shorter/);
  await assert.rejects(() => readFiles([bad("a\n".repeat(12001))]), /shorter/);
});
