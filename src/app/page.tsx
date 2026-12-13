import Link from "next/link";
import { documents, gates, repository, result, run, runDate, signed } from "@/lib/project";

const questions: Record<keyof typeof result.guides, string> = {
  observe: "How do I run an observer?",
  recover: "How does wallet recovery work?",
  work: "How is a job assigned?",
  privacy: "What would private payments require?",
  review: "How can I review the project?",
  release: "What evidence can close a gate?",
};

function WorkFigure() {
  return (
    <figure className="work">
      <figcaption><span>Guide search</span><time>{runDate} UTC</time></figcaption>
      <svg viewBox="0 0 460 254" role="img" aria-label={result.receipts.map(r =>
        `${r.shard} ranked ${r.documents} documents`).join(". ") + `. ${result.scores} scores produced six guide matches.`}>
        <g fill="none" strokeWidth="1.6">
          <path stroke="var(--mint)" d="M148 69 H179 Q193 69 193 83 V112 Q193 127 209 127 H241" />
          <path stroke="var(--blue)" d="M148 185 H179 Q193 185 193 171 V142 Q193 127 209 127 H241" />
          <path stroke="var(--muted)" d="M297 127 H349" />
        </g>
        {result.receipts.map(({ shard, documents }, i) => (
          <g key={shard} transform={`translate(7 ${i * 116 + 24})`} fill={i ? "var(--blue)" : "var(--mint)"}>
            <text y="10" fontSize="17" fontWeight="550">{shard}</text>
            {Array.from({ length: documents }, (_, n) => (
              <rect key={n} x={n % 10 * 14} y={29 + Math.floor(n / 10) * 19} width="10" height="15" rx="2" />
            ))}
            <text y="86" className="mono" fontSize="13" fill="var(--muted)">{documents} docs</text>
          </g>
        ))}
        <circle cx="268" cy="127" r="35" fill="var(--bg)" stroke="var(--line)" />
        <path d="m255 127 9 9 17-19" stroke="var(--mint)" fill="none" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
        <g textAnchor="middle">
          <text x="268" y="186" fill="currentColor" fontSize="17">{result.scores} scores</text>
          <text x="268" y="205" className="mono" fill="var(--muted)" fontSize="12">replayed</text>
          {Object.keys(result.guides).map((question, i) => (
            <g key={question} transform={`translate(354 ${79 + 17 * i})`}>
              <rect width="10" height="10" rx="2" fill="var(--mint)" />
              <rect x="17" width={i % 2 ? 56 : 70} height="10" rx="2" fill="currentColor" opacity=".68" />
            </g>
          ))}
          <text x="397" y="205" fill="currentColor" fontSize="17">{Object.keys(result.guides).length} guides</text>
        </g>
      </svg>
      <div className="run-link">
        <span>Recorded on GitHub Actions</span>
        <a href={run}>Inspect run ↗</a>
      </div>
    </figure>
  );
}

export default function Home() {
  return (
    <main className="wrap" id="top">
      <section className="hero" aria-labelledby="title">
        <div>
          <p className="eyebrow">Useful compute · Testnet demo</p>
          <h1 id="title">One search.<br /><span>Two machines.</span></h1>
          <p className="lead">Junction Generator used two hosted machines to rank {documents} public documents for six questions. Read the guides they found and check every score.</p>
          <div className="actions">
            <a href="#guides" className="button">Browse the guides ↓</a>
            <Link href="/testnet" className="button secondary">Verify the run →</Link>
          </div>
        </div>
        <WorkFigure />
      </section>

      <aside className="status-line" id="status">
        <strong>Mainnet blocked</strong>
        <span>{signed} of {gates.gates.length} gates have signed evidence. {gates.baselineMissingGates.length} engineering checks remain open.</span>
        <Link href="/review#readiness">Check the gates →</Link>
      </aside>

      <section className="band" id="guides">
        <div>
          <p className="eyebrow">Search results</p>
          <h2>Six starting points</h2>
          <p>Each link opens the highest-scoring guide at the version the machines read.</p>
          <a href={`${repository}/commit/${result.commit}`} className="mono">Source {result.commit.slice(0, 8)} ↗</a>
        </div>
        <ol className="guides">
          {(Object.keys(questions) as (keyof typeof questions)[]).map((key, i) => (
            <li key={key}><a href={`${repository}/blob/${result.commit}/${result.guides[key]}`}>
              <span className="mono">0{i + 1}</span>{questions[key]}<span aria-hidden="true">↗</span>
            </a></li>
          ))}
        </ol>
      </section>

      <section className="band" id="how-it-works">
        <div>
          <p className="eyebrow">What the run shows</p>
          <h2>A result anyone can replay</h2>
        </div>
        <div className="stack">
          <p>Two hosted virtual machines signed their scores with disposable keys. A fresh Linux machine recomputed the scores and included both receipts in an isolated test block. A Windows machine reproduced the block and checked it again after restart.</p>
          <p>All four jobs ran under one project. Independent operators, payment privacy and paid work still need evidence. Test coins have no monetary value.</p>
          <div className="links"><Link href="/testnet">View the evidence →</Link><Link href="/review">Help with review →</Link></div>
        </div>
      </section>
    </main>
  );
}
