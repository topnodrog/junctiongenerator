import Link from "next/link";
import { repository, source } from "@/lib/project";

export const metadata = {
  title: "Downloads | Junction Generator",
  description: "Use the local search tool or read the release history for earlier network prototypes.",
  alternates: { canonical: "/downloads" },
};

export default function Downloads() {
  return (
    <main className="wrap reading">
      <header className="intro">
        <p className="eyebrow">Downloads</p>
        <h1>Run search locally.</h1>
        <p className="lead">Use the browser tool directly or clone the repository to search from your terminal. Neither option needs an account or a wallet.</p>
        <div className="actions"><Link className="button" href="/">Try search →</Link><Link href="/#how">Offline instructions →</Link></div>
      </header>
      <article className="prose" id="observer">
        <h2>Earlier Windows testnet software</h2>
        <p>The November volunteer package is an archived prerelease for the zero-value JGTC experiment. It predates subsequent sync fixes. We have no verified current Windows package to recommend.</p>
        <p>Keep recovery words, passwords and keys offline. The original pilot servers have retired. JGC mainnet has not launched.</p>
        <div className="links"><a href={repository + "/releases/tag/jgtc-volunteer-2026-11-22"}>Archived release notes ↗</a>
          <a href={source + "/packages/jgc-node/docs/RUN-A-NODE.md"}>Node documentation ↗</a><Link href="/testnet">Research status →</Link></div>
      </article>
    </main>
  );
}
