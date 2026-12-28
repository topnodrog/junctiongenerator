import Link from "next/link";
import Search from "@/components/Search";
import { archive, experiment, repository, source } from "@/lib/project";

export default function Home() {
  return (
    <main>
      <section className="hero wrap" aria-labelledby="headline">
        <div className="pitch">
          <p className="eyebrow"><span className="signal" />Research prototype</p>
          <h1 id="headline">Decentralized <em>AI computing</em> infrastructure.</h1>
          <p className="lead">We’re building a way for independently operated computers to share AI workloads. Our first step is making the work easy to check.</p>
          <div className="actions">
            <Link className="button" href="/review">Explore the research →</Link>
            <a href="#demo">Try the local demo ↓</a>
          </div>
        </div>
        <figure className="run">
          <figcaption>Document ranking <span>Recorded run · 27 Dec 2026</span></figcaption>
          <div className="workers">
            <div><strong>Windows</strong>10 guides</div>
            <div><strong>macOS</strong>10 guides</div>
            <div><strong>Linux</strong>9 guides</div>
          </div>
          <svg viewBox="0 0 320 72" preserveAspectRatio="none" width="100%" height="72" aria-hidden="true">
            <path d="M49 0V9Q49 32 72 32H137Q160 32 160 55M271 0V9Q271 32 248 32H183Q160 32 160 55M160 0V72" stroke="#355cce" fill="none" strokeWidth="2" />
            <g fill="#355cce"><circle cx="49" cy="7" r="4" /><circle cx="160" cy="7" r="4" /><circle cx="271" cy="7" r="4" /></g>
          </svg>
          <div className="replay">
            <span aria-hidden="true">✓</span>
            <div><strong>174 scores matched</strong>29 public guides × 6 topics</div>
          </div>
          <div className="run-links"><a href={experiment}>GitHub run ↗</a><Link href="/review#results">Six top matches →</Link></div>
        </figure>
      </section>
      <section className="study" id="how">
        <div className="wrap band">
          <div className="stack">
            <p className="eyebrow">How it works</p>
            <h2>Split the work.<br />Check the result.</h2>
            <p>Three GitHub-hosted machines scored 29 public guides for six topics. A fourth checked each signature and recalculated every score. You can repeat the check on your own computer.</p>
            <a className="more" href={archive + "/README.md#check-the-work"}>Reproduce the run ↗</a>
          </div>
          <div className="stack">
            <p className="eyebrow">What’s next</p>
            <h2>From ranking to AI inference.</h2>
            <p>We controlled all four machines. Running models on independently operated hardware raises questions about privacy, different processors and how to verify an answer. Distributed AI inference remains a research goal.</p>
            <a className="more" href={source + "/packages/jgc-node/docs/BACK-CHECKER-ARCHITECTURE.md"}>Read the verification design ↗</a>
          </div>
        </div>
      </section>
      <Search />
      <section className="wrap band" id="support">
        <div className="stack">
          <p className="eyebrow">Contribute</p>
          <h2>Help check our work.</h2>
          <p>Reproduce a published calculation, test the open-source search tool or review how the prototype handles a failed job.</p>
          <div className="actions"><Link href="/community">Get involved →</Link><a href={repository}>Browse the code ↗</a></div>
        </div>
        <div className="terminal" id="offline">
          <p><span aria-hidden="true">›_</span> Run the local demo offline</p>
          <p>Clone the <a href={repository}>repository</a> and open its folder. Use Node.js 22 or 24. No package install or API key needed.</p>
          <pre><code>node scripts/search.mjs backup</code></pre>
          <p>Expect two sample matches. Add a file path after the query to search your own notes.</p>
        </div>
      </section>
    </main>
  );
}
