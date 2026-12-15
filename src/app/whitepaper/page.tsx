import type { Metadata } from "next";
import Link from "next/link";
import { source } from "@/lib/project";

export const metadata: Metadata = {
  alternates: { canonical: "/whitepaper" },
  title: "Concept paper | Junction Generator",
  description: "How Junction Generator proposes to assign, verify and pay for useful computation.",
};

export default function WhitepaperPage() {
  return (
    <main className="wrap reading">
      <header className="intro">
        <p className="eyebrow">Concept paper · Proposed design</p>
        <h1>Proof of useful compute.</h1>
        <p className="lead">Can a network reward work that someone actually needs and let others verify the result? Junction Generator is testing that idea with public data and a zero-value test coin, JGTC.</p>
      </header>
      <article className="prose">
        <h2>1. Choose a useful task</h2>
        <p>Mining secures a ledger. The calculation used to find a valid block rarely answers a customer’s question. Our aim is to connect suitable spare computing power with people who need a result.</p>
        <p>Start with jobs that have a precise answer. In our <Link href="/review">recorded search</Link>, two hosted machines scored public project documents for six questions. Readers can use the resulting guides. A verifier can recompute every score using integer arithmetic.</p>
        <h2>2. Verify the result</h2>
        <p>The proposed service would assign bounded jobs, commit to their inputs and record signed outputs. A signature identifies the key that signed a result. Checking correctness requires replay or a reviewed proof system. A test receipt alone cannot prove useful work.</p>
        <p>The node supports deterministic checks for a limited class of calculations. Production work needs independent review of sampling, verifier selection, economic incentives, dispute handling and recovery after faults. Public scores reveal nothing about the system’s ability to protect private customer data.</p>
        <p>AI inference, fine-tuning and distributed training are longer-term goals. Hardware differences, model licences, privacy, verification costs and customer demand all need testing.</p>
        <h2>3. Pay for services</h2>
        <p>The proposal is to charge for computation and inference. Service revenue would cover workers, infrastructure and other obligations first. Any purchase of JGC from a remaining surplus would need audited accounts, treasury controls, limits, reporting and a policy for the coins acquired. Subsidies would need a budget.</p>
        <p>Purchases are inactive. The proposal provides no price floor, redemption right or guaranteed liquidity. Test coins cannot be redeemed. Mainnet issuance, bonds and governance require separate approval.</p>
        <h3>Intelligence must be free</h3>
        <p>Founder James Gordon believes intelligence will resist containment. His goal is broad access to intelligence while paying for the resources needed to run it. This is a personal conviction. Infrastructure still costs money.</p>
        <h3>Open-source contributors</h3>
        <p>The Open-Source Contributor Reward Protocol (OSCRP) is a proposal. Funding, eligibility, scoring and treasury participation remain undecided. Merging code grants no automatic payout or equity claim.</p>
        <h2>4. What remains</h2>
        <p>The original public seeds have retired. We need stable operator-run connections, independent testing, a sustained multi-host trial and review of all twelve launch gates. Mainnet remains blocked.</p>
        <div className="links"><Link href="/review#readiness">Read the requirements →</Link>
          <a href={`${source}/docs/mainnet/ASSIGNED_WORK.md`}>Job assignment design ↗</a></div>
      </article>
    </main>
  );
}
