import type { Metadata } from "next";
import Link from "next/link";
import Commands from "@/components/Commands";
import { archive, documents, repository, result, run, runDate, source } from "@/lib/project";

export const metadata: Metadata = {
  title: "Testnet evidence | Junction Generator",
  description: "Replay a recorded guide search, verify the signed receipts and inspect the limits of the zero-value testnet.",
  alternates: { canonical: "/testnet" },
  openGraph: { title: "Testnet evidence", url: "/testnet" },
};

export default function TestnetPage() {
  return (
    <main className="wrap inner">
      <header className="intro">
        <p className="eyebrow">JGTC · Zero-value testnet</p>
        <h1>Check the work.</h1>
        <p className="lead">On {runDate}, two GitHub-hosted virtual machines scored {documents} public documents for six topics. Separate Linux and Windows jobs checked the result. This is a recorded demonstration on an isolated test chain.</p>
        <div className="actions"><a className="button" href={run}>Open the run ↗</a><Link href="/#guides">Read the guides →</Link></div>
      </header>

      <section className="band">
        <div><p className="eyebrow">01 / Record</p><h2>Follow the receipts</h2>
          <p>The job history shows where the work ran. Disposable signatures bind each batch to its inputs and scores.</p>
        </div>
        <div className="stack">
          <dl className="record">
            {result.receipts.map(batch => <div key={batch.shard}>
              <dt>{batch.shard}</dt>
              <dd><a href={`${source}/docs/evidence/guide-work/${batch.shard}.json`}>{batch.documents} documents · signed scores ↗</a></dd>
            </div>)}
            <div><dt>Input revision</dt><dd><a href={`${repository}/commit/${result.commit}`}><code>{result.commit.slice(0, 12)}</code> ↗</a></dd></div>
            <div><dt>Replay</dt><dd><a href={`${source}/docs/evidence/guide-work/guide-results.json`}>{result.scores} scores · six matches ↗</a></dd></div>
            <div><dt>Block {result.isolatedTestnet.height}</dt><dd><code>{result.isolatedTestnet.hash}</code></dd></div>
          </dl>
          <p>Both receipts were accepted in this block. Windows recovered the same tip after an offline restart. The test receipt weights are simulated. The scores can be verified by recomputing them.</p>
        </div>
      </section>

      <section className="band" id="replay">
        <div><p className="eyebrow">02 / Reproduce</p><h2>Replay locally</h2>
          <p>Use Git and Node.js 22 or 24 in an empty folder. The commands fetch both the inputs and the signed results. No wallet or seed is required.</p>
          <a href={`${source}/docs/PUBLIC_WORK.md`}>Read the method ↗</a>
        </div>
        <div className="stack">
          <Commands at={archive} text={`npm run build
node scripts/guide-archive.mjs --hosted`} />
          <p>Check the block hash above. The hosted check also queries GitHub for this exact run and attempt. Omit <code>--hosted</code> for offline replay after setup.</p>
        </div>
      </section>

      <section className="band">
        <div><p className="eyebrow">03 / Limits</p><h2>Still unproven</h2></div>
        <div className="stack">
          <p>One project controlled the hosted jobs. Independent operators, paid work, a stable public seed and long-running reliability each need separate evidence.</p>
          <p>The wall-clock run failed at block 6,049 when simulated work fell below the target. In a separate <a href={`${source}/docs/evidence/solo-soak.json`}>single-computer simulation</a>, one node disconnected at 50,000 and caught up to the other four at 100,000. That took 16h 23m 34s with synthetic block dates.</p>
          <p>Observers can check aggregate chain data at their own node. Peers can still see network connections and public ledger addresses. Keep private status and raw logs off the web.</p>
          <div className="links"><a href={`${source}/packages/jgc-node/docs/SOLO-SOAK.md`}>Compare both runs ↗</a><Link href="/review#readiness">Review launch gates →</Link></div>
        </div>
      </section>
    </main>
  );
}
