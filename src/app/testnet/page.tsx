import Link from "next/link";
import { source } from "@/lib/project";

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
        <h2>Test a connection</h2>
        <p><Link href="/downloads">Join the Windows soak</Link> to check sync, restart and reconnect without a wallet. Anyone can run the offline check. Live sessions use private invitations.</p>
        <h2 id="replay">What ran</h2>
        <p>In a separate <Link href="/review">document search experiment</Link>, three GitHub-hosted machines scored public files. A fourth verified the results and checked that one isolated test block survived a restart. The original public pilot servers have retired.</p>
        <h2>What remains open</h2>
        <p>JGC mainnet has not launched. Launch work is paused. The project still needs independent review, sustained testing and signed evidence. There is no token sale or production reward program.</p>
        <div className="links"><Link href="/review#readiness">Check the launch record →</Link><Link href="/whitepaper">Read the concept paper →</Link><Link href="/downloads">Software and release history →</Link></div>
        <h2>Legacy contracts</h2>
        <p>JGT on Base is a separate legacy token. Its original deployer wallet is compromised. Never use it. The faucet is inactive. Do not fund the old market, staking or dispenser contracts. Document search requires no wallet.</p>
        <div className="links"><a href={source + "/SECURITY.md"}>Security policy ↗</a><a href={source + "/docs/JGT_FAUCET.md"}>Historical contract notes ↗</a></div>
      </article>
    </main>
  );
}
