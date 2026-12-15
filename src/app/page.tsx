import Link from "next/link";
import Search from "@/components/Search";
import { experiment, repository } from "@/lib/project";

export default function Home() {
  return (
    <main>
      <Search />
      <section className="wrap band" id="how">
        <div className="stack">
          <p className="eyebrow">How it works</p>
          <h2>See why a line matched.</h2>
          <p>Search a log, a runbook or your notes. Each exact word you enter counts once per line, regardless of case. Lines that match more words come first. Ties keep their original order.</p>
          <p>The samples use eight short passages from our engineering guides. Each one links to a specific revision on GitHub.</p>
        </div>
        <div className="terminal">
          <p><span aria-hidden="true">›_</span> Run it offline</p>
          <p>Clone the <a href={repository}>repository</a> and open its folder. Use Node.js 22 or 24. No package install or API key needed.</p>
          <pre><code>node scripts/search.mjs backup</code></pre>
          <p>Expect two sample matches. Add a file path after the query to search your own notes.</p>
        </div>
      </section>
      <section className="study">
        <div className="wrap band">
          <div className="stack">
            <p className="eyebrow">Research · December 2026</p>
            <h2>Can two machines agree on a reading list?</h2>
          </div>
          <div className="stack">
            <p>We split 29 public guides between Linux and Windows on GitHub Actions. A separate job recalculated all 174 scores for six topics. The results matched.</p>
            <p>That experiment used a different ranking method. Today’s browser search runs entirely on your device.</p>
            <div className="actions"><Link href="/review">Explore the experiment →</Link><a href={experiment}>View run ↗</a></div>
          </div>
        </div>
      </section>
      <section className="wrap band" id="support">
        <div className="stack"><p className="eyebrow">Open source</p><h2>Help improve search.</h2></div>
        <div className="stack">
          <p>Found an unexpected match? A tiny example with invented text makes a useful bug report. Keep your real files private.</p>
          <div className="actions"><Link href="/community">Contribute →</Link><a href={repository}>Browse the code ↗</a></div>
        </div>
      </section>
    </main>
  );
}
