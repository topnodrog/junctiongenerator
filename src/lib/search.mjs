// @ts-check
/** @typedef {{title: string, path: string, text: string, line: number, end: number}} Passage */
const word = /([\p{L}\p{M}\p{N}]+)/gu;
const limit = 1024 * 1024;

/** @param {string} text */
export function words(text) {
  return new Set(text.normalize("NFC").toLowerCase().match(word) ?? []);
}

/** @param {string} text */
export function parts(text) {
  return text.split(word);
}

/** @param {Passage[]} passages */
export function createSearch(passages) {
  const index = passages.map(passage => ({ passage, found: words(passage.text) }));
  /** @param {string} query */
  return function search(query) {
    const wanted = [...words(query.slice(0, 120))];
    if (!wanted.length) return [];
    const hits = [];
    for (const { passage, found } of index) {
      const matches = wanted.filter(term => found.has(term));
      if (matches.length) hits.push({ ...passage, matches });
    }
    // Stable ties preserve source order on every platform.
    return hits.sort((a, b) => b.matches.length - a.matches.length);
  };
}

/** @param {{name: string, size: number, arrayBuffer: () => Promise<ArrayBuffer>}[]} files */
export async function readFiles(files) {
  if (!files.length || files.length > 20 || files.some(f => !/\.(md|txt)$/i.test(f.name))
    || files.reduce((sum, file) => sum + file.size, 0) > limit) {
    throw new Error("Choose up to 20 .md or .txt files, 1 MiB total.");
  }
  /** @type {Passage[]} */
  const passages = [];
  let lineCount = 0;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  for (const file of files) {
    const bytes = await file.arrayBuffer();
    if (bytes.byteLength !== file.size) throw new Error("A file changed. Select the files again.");
    const text = decoder.decode(bytes);
    if (text.includes("\0")) throw new Error("Choose plain UTF-8 text files.");
    const lines = text.split(/\r\n?|\n/);
    lineCount += lines.length;
    if (lineCount > 12000) throw new Error("Choose shorter files with up to 12,000 lines total.");
    for (const [index, raw] of lines.entries()) {
      const line = index + 1;
      if (raw.length > 4000) throw new Error("Choose shorter lines with up to 4,000 characters.");
      if (raw.trim()) passages.push({ path: file.name, title: file.name, text: raw.trim(), line, end: line });
    }
  }
  if (!passages.length) throw new Error("The selected files contain no text.");
  return passages;
}
