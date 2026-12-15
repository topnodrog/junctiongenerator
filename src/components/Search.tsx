"use client";

import { useMemo, useRef, useState } from "react";
import { createSearch, parts, readFiles, words } from "@/lib/search.mjs";
import { revision, samples } from "@/lib/samples.json";
import { repository } from "@/lib/project";

const prompts = ["checksum failure", "backup", "verifier"];

export default function Search() {
  const picker = useRef<HTMLInputElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [local, setLocal] = useState<typeof samples | null>(null);
  const [query, setQuery] = useState(prompts[0]);
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const search = useMemo(() => createSearch(local ?? samples), [local]);
  const hits = useMemo(() => search(query), [search, query]);
  const hit = hits[index];

  function change(value: string) {
    setIndex(0);
    setQuery(value);
  }

  function reset() {
    setLocal(null);
    setError("");
    change(prompts[0]);
    input.current?.focus();
  }

  async function open(files: File[]) {
    if (!files.length) return;
    setBusy(true);
    setError("");
    try {
      const passages = await readFiles(files);
      setLocal(passages);
      change("");
      input.current?.focus();
      input.current?.scrollIntoView({ block: "center" });
    } catch (e) {
      setError(e instanceof Error && e.constructor === Error ? e.message : "Choose readable UTF-8 text files.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="hero wrap" id="demo" aria-labelledby="search-title">
      <div className="pitch">
        <p className="eyebrow">Local demo · Open source</p>
        <h2 id="search-title">Search your docs.</h2>
        <p>Try eight cited passages or choose your own text files. This demo runs a simpler search on your device. Each distinct matching word counts once. Ties keep the original order.</p>
        <div className="actions">
          <input hidden type="file" ref={picker} multiple accept=".txt,.md" aria-label="Choose text files"
            onChange={event => {
              const files = Array.from(event.target.files ?? []);
              event.target.value = "";
              void open(files);
            }} />
          <button className="button" type="button" aria-describedby="limits" disabled={busy} onClick={() => picker.current?.click()}>
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <path d="M2 19V5a1 1 0 0 1 1-1h6l3 3h9a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1ZM2 10h20" />
            </svg>
            {busy ? "Reading files…" : local ? "Replace files" : "Choose files"}
          </button>
          <button className="text-link" type="button" disabled={busy} onClick={() => {
            reset();
            input.current?.select();
            input.current?.scrollIntoView({ block: "center" });
          }}>{local ? "Clear files" : "Try sample docs"} <span aria-hidden="true">↓</span></button>
        </div>
        <p className="hint" id="limits">Up to 20 .md or .txt files · 1 MiB total</p>
        <p className="hint">Your files and searches stay in your browser. The site uses Cloudflare for security and page performance measurements.</p>
        <noscript><p>Interactive search needs JavaScript. <a href="#offline">Use the offline tool instead.</a></p></noscript>
        {error && <p className="error" role="alert">{error}</p>}
      </div>

      <div className="stage">
        <div className="finder" role="search" aria-label="Local document search">
          <div className="bar">
            <span className="file-label">{local ? "Your files" : "Sample docs"}</span>
            <span className="local">
              <svg width="14" height="14" viewBox="0 0 16 16" stroke="currentColor" fill="none" strokeWidth="1.5" aria-hidden="true">
                <rect x="3" y="7" width="10" height="8" rx="2" /><path d="M5 7V4a3 3 0 0 1 6 0v3" />
              </svg>
              On device
            </span>
          </div>
          <label className="query">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <circle cx="10" cy="10" r="7" /><path d="m15 15 6 6" />
            </svg>
            <input ref={input} type="search" autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false}
              aria-label="Search words" placeholder="Search words…" maxLength={120}
              value={query} onChange={e => change(e.target.value)} />
          </label>
          {local ? (
            <div className="suggest"><span>{local.length.toLocaleString("en-US")} {local.length === 1 ? "line" : "lines"} indexed</span>
              <button type="button" onClick={reset} disabled={busy}>Clear files</button></div>
          ) : (
            <div className="suggest">{prompts.map(term =>
              <button key={term} type="button" aria-pressed={query === term} onClick={() => change(term)}>{term}</button>
            )}</div>
          )}
          <div className="result" aria-live="polite" aria-atomic="true">
            {hit ? <>
              <h2 dir="auto">{hit.title}</h2>
              <p key={index} dir="auto">{parts(hit.text).map((part, i) => i % 2 && hit.matches.includes(part.normalize("NFC").toLowerCase())
                ? <mark key={i}>{part}</mark> : part)}</p>
              <div className="citation">{local ? "Line " + hit.line :
                <a href={repository + "/blob/" + revision + "/" + hit.path + "#L" + hit.line + "-L" + hit.end}>
                  {hit.path.split("/").at(-1)} · L{hit.line}{hit.end === hit.line ? "" : "–" + hit.end} ↗
                </a>}
              </div>
            </> : <p>{!words(query).size ? "Type a word to find its source." : "No matching words. Try a shorter search or check the spelling."}</p>}
          </div>
          <div className="bar pager">
            <span role="status">{hit ? (index + 1) + " of " + hits.length + (hits.length === 1 ? " match" : " matches") : "0 matches"}</span>
            <div>
              <button type="button" aria-label="Previous match" disabled={index === 0} onClick={() => setIndex(index - 1)}>←</button>
              <button type="button" aria-label="Next match" disabled={index >= hits.length - 1} onClick={() => setIndex(index + 1)}>→</button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
