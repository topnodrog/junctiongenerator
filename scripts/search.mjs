import { readFile, stat } from "node:fs/promises";
import { basename } from "node:path";
import { createSearch, readFiles } from "../src/lib/search.mjs";

const [query, ...paths] = process.argv.slice(2);
if (!query || query.length > 120 || paths.length > 20) {
  console.error('Usage: node scripts/search.mjs "up to 120 characters" [file.md ...]');
  process.exit(1);
}

try {
  const passages = paths.length ? await readFiles(await Promise.all(paths.map(async path => {
    const info = await stat(path);
    if (!info.isFile()) throw new Error("Choose regular files.");
    return {
      name: basename(path), size: info.size,
      arrayBuffer: async () => Uint8Array.from(await readFile(path)).buffer,
    };
  }))) : JSON.parse(await readFile(new URL("../src/lib/samples.json", import.meta.url), "utf8")).samples;
  const search = createSearch(passages);
  console.log(JSON.stringify(search(query), null, 2));
} catch (error) {
  console.error(error.code || error.message);
  process.exitCode = 1;
}
