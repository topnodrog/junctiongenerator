import type { Metadata } from "next";
import Link from "next/link";
import Commands from "@/components/Commands";
import { build, gates, repository, signed, source } from "@/lib/project";

const names: Record<string, string> = {
  proofSystem: "Proof system", postQuantumSecurity: "Post-quantum security",
  paymentPrivacy: "Payment privacy", usefulServices: "Useful services",
  governance: "Governance", deterministicConsensus: "Deterministic consensus",
  permissionlessProduction: "Permissionless production", peerAuthentication: "Peer authentication",
  validatorEconomics: "Validator economics", reproducibleArtifacts: "Reproducible builds",
  soloSoak: "Multi-host reliability", independentSecurityReview: "Independent security review",
};

export const metadata: Metadata = {
  title: "Launch gates | Junction Generator",
  description: "Inspect all twelve release requirements, check the evidence and rebuild a pinned revision.",
  alternates: { canonical: "/review" },
  openGraph: { title: "Launch gates", url: "/review" },
};

export default function ReviewPage() {
  return (
    <main className="wrap inner">
      <header className="intro">
        <p className="eyebrow">Gate record · {gates.generatedAt.slice(0, 10)} UTC</p>
        <h1>Mainnet is blocked.</h1>
        <p className="lead">{signed} of {gates.gates.length} gates have accepted signed evidence. {gates.baselineMissingGates.length} engineering checks remain open. Every gate needs verified files, signatures and a successful CI run for the same release.</p>
        <div className="actions"><a className="button" href="#readiness">Inspect each gate ↓</a><a href="#rebuild">Rebuild from source →</a></div>
      </header>
      <section className="band" id="readiness">
        <div>
          <p className="eyebrow">01 / Requirements</p>
          <h2>Launch gates</h2>
          <p>Select a gate to see its requirements. Each record needs at least {gates.minimumGateSignatures} trusted signatures. A baseline test alone cannot authorize launch.</p>
          <div className="links"><a href={`${source}/docs/mainnet/gate-status.json`}>Status JSON ↗</a><a href={`${source}/docs/mainnet/GATE_CLOSURE_PROTOCOL.md`}>Closure rules ↗</a></div>
        </div>
        <div className="gates">
          {gates.gates.map(gate => (
            <details key={gate.gate}>
              <summary>{names[gate.gate] || gate.gate}<small>{gate.missingTests.length ? "Test missing" : gate.evidenceSatisfied ? "Evidence accepted" : "Evidence needed"}</small></summary>
              <div className="stack">
                <p>{gate.deliverable}</p>
                <p>Engineering baseline {gate.baselineGate ? "met" : "open"}. {gate.requiresIndependentReview && "Independent review required."}</p>
                {gate.missingTests.map(path => <p key={path}>Required test missing from this revision <code>{path}</code></p>)}
                <strong>Required files</strong>
                <ul>{gate.requiredArtifacts.map(file => <li key={file}><code>{file}</code></li>)}</ul>
                <strong>Verification commands</strong>
                {gate.verificationCommands.map(cmd => <code key={cmd}>{cmd}</code>)}
                <p>Review team · {gate.owner}</p>
              </div>
            </details>
          ))}
        </div>
      </section>
      <section className="band" id="rebuild">
        <div><p className="eyebrow">02 / Rebuild</p><h2>Rebuild the node</h2>
          <p>Use Git and Node.js 22 or 24 to reproduce the recorded testnet build and check its launch gates.</p>
          <a href={`${source}/docs/mainnet/REVIEW_PACK.md`}>Review instructions ↗</a>
        </div>
        <div className="stack">
          <Commands text={`npm run release:check
npm run release:stage -- --from-head
npm run release:verify
node scripts/gate-status.mjs --check-snapshot
node scripts/mainnet-launch.mjs --assert-blocked`} />
          <p>Compare the last tree digest with the one below. The {build.files} files in the portable runner produced identical ZIPs on two hosted Ubuntu systems and one local Windows PC. The comparison is unsigned. The Windows volunteer wallet is a separate package.</p>
          <dl className="record">
            <div><dt>Tree</dt><dd><code>{build.sha256.tree}</code></dd></div>
            <div><dt>ZIP</dt><dd><code>{build.sha256.zip}</code></dd></div>
            <div><dt>Inventory</dt><dd><code>{build.sha256.sbom}</code></dd></div>
          </dl>
          <a href={`${repository}/actions/runs/${build.run}/attempts/${build.attempt}`}>Inspect the hosted builds ↗</a>
          <p>Report mismatches with the commit and tool versions. Remove names, machine identifiers, private paths and credentials first.</p>
          <div className="links"><a href={`${repository}/issues/new?template=reproducible-build.yml`}>Report a build ↗</a>
            <a href={`${repository}/security/advisories/new`}>Report security issues privately ↗</a></div>
        </div>
      </section>
      <section className="band" id="tracks">
        <div><p className="eyebrow">03 / Contribute</p><h2>Independent operators needed</h2></div>
        <div className="stack">
          <p>Help verify a release on another machine, review a protocol change or operate a stable testnet seed. Agree on scope and costs before committing resources.</p>
          <div className="links"><a href={`${source}/packages/jgc-node/deploy/selfhosted/README.md`}>Operator guide ↗</a>
            <a href={`${repository}/issues/new?template=join-independent-review.yml`}>Join a review ↗</a><Link href="/community">Community →</Link>
          </div>
        </div>
      </section>
    </main>
  );
}
