import Link from "next/link";
import status from "../../../docs/mainnet/gate-status.json";
import { archive, experiment, source } from "@/lib/project";

export const metadata = {
  title: "Research | Junction Generator",
  description: "Revisit the Linux and Windows document search experiment, its public data and the limits of the result.",
  alternates: { canonical: "/review" },
};

export default function Research() {
  const signed = status.gates.filter(gate => gate.evidenceSatisfied).length;
  return (
    <main className="wrap reading">
      <header className="intro">
        <p className="eyebrow">Research · 14 December 2026</p>
        <h1>One reading list from two machines.</h1>
        <p className="lead">We wanted to know whether a developer could reproduce the same recommendations after splitting a collection of guides between two computers.</p>
        <div className="actions"><a className="button" href={experiment}>Inspect the run ↗</a><a href={archive + "/evidence/guide-work/guide-results.json"}>See the six picks ↗</a></div>
      </header>
      <article className="prose" id="rebuild">
        <h2>How we checked it</h2>
        <p>One Linux runner scored 19 public Markdown guides. A Windows runner scored 10 more. Both used the same six topics and a fixed formula that weights word frequency and titles.</p>
        <p>A fresh Linux job calculated all 174 scores again from the source files and checked both signed batches. A second Windows job replayed the result and confirmed it survived a restart.</p>
        <p><a href={archive + "/PUBLIC_WORK.md#reproduce-the-published-search"}>Reproduction steps and signed results ↗</a></p>
        <h2>What the result tells us</h2>
        <p>The scores were reproducible for this collection, formula and revision. GitHub hosted the virtual machines under one project. The run says nothing about independent operators, customer demand or search quality.</p>
        <p>The <Link href="/">browser tool</Link> uses a simpler word count to find specific lines. It sends no queries to these machines. Anyone can inspect the scoring rules and run them offline.</p>
        <h2 id="readiness">Experimental network</h2>
        <p>Mainnet remains blocked. The <Link href="/testnet">test network</Link> recorded the result in an isolated block. This experiment cannot close a launch gate.</p>
        <p>The published review lists {status.baselineMissingGates.length} open engineering checks. {signed} of {status.gates.length} gates have verified, signed evidence for a release.</p>
        <div className="links"><a href={source + "/docs/mainnet/GATE_CLOSURE_PROTOCOL.md"}>Evidence requirements ↗</a>
          <a href={source + "/docs/mainnet/gate-status.json"}>Published gate record ↗</a>
          <Link href="/blog">Archived field notes →</Link></div>
      </article>
    </main>
  );
}
