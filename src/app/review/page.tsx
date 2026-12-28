import Link from "next/link";
import { archive, experiment, repository, source } from "@/lib/project";

const snapshot = repository + "/blob/c11f6b9602b8ea354ac57b1e1a8534f59935c9ac/";
const matches = [
  ["Connect a node", "Run a node", "packages/jgc-node/docs/RUN-A-NODE.md"],
  ["Recover a wallet", "Wallet recovery", "packages/jgc-node/docs/WALLET-RECOVERY.md"],
  ["Understand assignments", "Assigned work", "docs/mainnet/ASSIGNED_WORK.md"],
  ["Study payment privacy", "Shielded payments design", "docs/mainnet/SHIELDED_PAYMENTS_V3_DESIGN.md"],
  ["Review the project", "Reviewer onboarding", "docs/mainnet/EXTERNAL_REVIEW_ONBOARDING.md"],
  ["Check launch requirements", "Gate closure protocol", "docs/mainnet/GATE_CLOSURE_PROTOCOL.md"],
];

export const metadata = {
  title: "Research | Junction Generator",
  description: "Explore six reading recommendations and replay a document search across Windows, macOS and Linux.",
  alternates: { canonical: "/review" },
};

export default function Research() {
  return (
    <main className="wrap reading">
      <header className="intro">
        <p className="eyebrow">Research · 27 December 2026</p>
        <h1>Three computers, one reading list.</h1>
        <p className="lead">We split 29 public guides across Windows, macOS and Linux to find a starting point for six topics. A fourth computer checked all 174 scores.</p>
        <div className="actions"><a className="button" href="#results">See the six picks ↓</a><a href={experiment}>Inspect the run ↗</a></div>
      </header>
      <article className="prose">
        <h2 id="results">Which guide should I read?</h2>
        <table aria-labelledby="results">
          <thead><tr><th scope="col">I want to</th><th scope="col">Top match</th></tr></thead>
          <tbody>{matches.map(([topic, title, path]) => (
            <tr key={path}><td>{topic}</td><td><a href={snapshot + path}>{title} ↗</a></td></tr>
          ))}</tbody>
        </table>
        <p>These links open the versions we tested. Check the <a href={repository}>current instructions</a> before following a guide.</p>
        <h2 id="rebuild">How we checked it</h2>
        <p>Windows and macOS scored ten guides each. Linux scored nine. Each machine counted keywords, gave extra weight to title matches and signed its scores with a temporary key.</p>
        <p>A fresh Windows machine checked all three signatures and recalculated every score from the public files. A <a href={repository + "/actions/runs/52227299726/attempts/1"}>second run on December 28</a> returned the same scores.</p>
        <div className="links"><a href={archive + "/README.md#check-the-work"}>Repeat the check offline ↗</a>
          <a href={archive + "/guide-replay.json"}>Inspect the signed results ↗</a></div>
        <h2>What the result tells us</h2>
        <p>The ranking is reproducible for these files and scoring rules. GitHub hosted all four machines under our control. This test measures neither search quality nor model inference. It provides no evidence of independent volunteers or private data processing.</p>
        <p>The <Link href="/#demo">browser demo</Link> uses a simpler word count to find specific lines. Your files and queries stay in your browser.</p>
        <h2 id="readiness">Experimental network</h2>
        <p>The verifier also checked that one isolated test block survived a restart. The <Link href="/testnet">live connection test</Link> is separate. Mainnet remains blocked. A successful search cannot close a launch gate.</p>
        <div className="links"><a href={source + "/docs/mainnet/GATE_CLOSURE_PROTOCOL.md"}>Evidence requirements ↗</a>
          <a href={source + "/docs/mainnet/gate-status.json"}>Published gate record ↗</a>
          <Link href="/blog">Archived field notes →</Link></div>
      </article>
    </main>
  );
}
