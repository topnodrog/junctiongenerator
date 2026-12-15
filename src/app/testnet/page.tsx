import Link from "next/link";
import { archive, source } from "@/lib/project";

export const metadata = {
  title: "Testnet research | Junction Generator",
  description: "Status, limits and safety notes for Junction Generator’s experimental network and legacy contracts.",
  alternates: { canonical: "/testnet" },
};

export default function Testnet() {
  return (
    <main className="wrap reading">
      <header className="intro">
        <p className="eyebrow">Network research</p>
        <h1>Testnet only.</h1>
        <p className="lead">Junction Generator began as an experiment in verifying work across computers. The prototype uses a blockchain to record results. Its test units, JGTC, have no monetary value.</p>
      </header>
      <article className="prose">
        <h2 id="replay">What ran</h2>
        <p>In a <Link href="/review">document search experiment</Link>, two GitHub-hosted machines scored public files. A verifier replayed the work before recording it in one isolated test block. The original public pilot servers have retired.</p>
        <h2>Recovery tests</h2>
        <p>On 13 December 2026, a run using real timestamps stopped when block 6,049 failed the difficulty check. In a separate simulation with synthetic timestamps, one node stayed at 50,000 while four reached 100,000. It caught up after reconnecting. All five nodes ran on one computer.</p>
        <div className="links"><a href={source + "/packages/jgc-node/docs/SOLO-SOAK.md"}>Read both tests ↗</a><a href={archive + "/evidence/solo-soak.json"}>Check the five final hashes ↗</a></div>
        <h2>What remains open</h2>
        <p>JGC mainnet has not launched. We still need independent review, 72 hours of testing at normal speed across multiple hosts and signed release evidence. There is no token sale or production reward program.</p>
        <div className="links"><Link href="/review#readiness">Check the launch record →</Link><Link href="/whitepaper">Read the concept paper →</Link><Link href="/downloads">Software and release history →</Link></div>
        <h2>Legacy contracts</h2>
        <p>JGT on Base is a separate legacy token. Its original deployer wallet is compromised. Never use it. The faucet is inactive. Do not fund the old market, staking or dispenser contracts. Document search requires no wallet.</p>
        <div className="links"><a href={source + "/SECURITY.md"}>Security policy ↗</a><a href={source + "/docs/JGT_FAUCET.md"}>Historical contract notes ↗</a></div>
      </article>
    </main>
  );
}
