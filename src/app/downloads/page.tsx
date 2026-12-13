import type { Metadata } from "next";
import Link from "next/link";
import Commands from "@/components/Commands";
import { checkout, source } from "@/lib/project";

export const metadata: Metadata = {
  title: "Node downloads | Junction Generator",
  description: "Check Windows release status and run a zero-value JGTC observer from source without a wallet.",
  alternates: { canonical: "/downloads" },
  openGraph: { title: "Node downloads", url: "/downloads" },
};

export default function DownloadsPage() {
  return (
    <main className="wrap inner">
      <header className="intro">
        <p className="eyebrow">Node downloads</p>
        <h1>Windows download<br /><span>on hold.</span></h1>
        <p className="lead">The November package predates the current release checks. We’re withholding the download link until the patched ZIP has a published checksum, independent test results and a stable connection address.</p>
        <div className="actions"><a className="button" href="#observer">Run from source ↓</a><Link href="/testnet">See test evidence →</Link></div>
      </header>
      <section className="band" id="observer">
        <div><p className="eyebrow">For developers</p><h2>Try a local observer</h2>
          <p>Use Git and Node.js 22 or 24. This starts a standalone test node when no seed is configured. No wallet or recovery words are needed.</p>
        </div>
        <div className="stack">
          <Commands text={`${checkout}
npm run testnet:public`} />
          <p>Use Ctrl+C to stop. A fresh standalone observer stays at genesis until it connects to a peer. For coordinated testing use a trusted operator’s secure WebSocket address.</p>
          <a href={`${source}/packages/jgc-node/docs/RUN-A-NODE.md`}>Read the node guide ↗</a>
        </div>
      </section>
      <section className="band">
        <div><p className="eyebrow">Release checks</p><h2>Before distribution</h2></div>
        <div className="stack">
          <p>Testers must verify the exact Windows archive and bundled dependencies, sync from genesis, restart offline at the same height and hash, then reconnect.</p>
          <p>JGTC is a zero-value test coin. There is no approved JGC mainnet download. Keep recovery words and passwords offline.</p>
          <Link href="/review#readiness">Read the launch requirements →</Link>
        </div>
      </section>
    </main>
  );
}
