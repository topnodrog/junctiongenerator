import type { Metadata } from "next";
import Link from "next/link";
import BackTheProject from "@/components/BackTheProject";
import { repository, revision, source } from "@/lib/project";

export const metadata: Metadata = {
  title: "Community | Junction Generator",
  description: "Review a reproducible result, join a test or follow the project through its public feed.",
  alternates: { canonical: "/community" },
  openGraph: { title: "Junction Generator community", url: "/community" },
};

export default function CommunityPage() {
  const invite = process.env.NEXT_PUBLIC_DISCORD_INVITE_URL || "https://discord.gg/aPvEqe2wKH";
  return (
    <main className="wrap inner">
      <header className="intro" id="join">
        <p className="eyebrow">Community</p><h1>Help check the work.</h1>
        <p className="lead">Rebuild a pinned revision, share a finding or help test a node. You can read the evidence here without signing up or connecting a wallet.</p>
        <div className="actions">
          <Link href="/review#rebuild" className="button">Try a rebuild →</Link>
          {/^https:\/\/(discord\.gg|discord\.com\/invite)\/[\w-]+$/.test(invite) && <a href={invite}>Join Discord ↗</a>}
        </div>
      </header>
      <section id="activate" className="band">
        <div><p className="eyebrow">Contribute</p><h2>Choose a first task</h2></div>
        <div className="stack">
          <p>Start by replaying the public guide search. If you work with networks, review the operator guide before offering a seed. Remove private paths, participant details and credentials from anything you share.</p>
          <div className="links">
            <Link href="/testnet#replay">Replay the search →</Link>
            <a href={`${source}/packages/jgc-node/deploy/selfhosted/README.md`}>Operator guide ↗</a>
            <a href={`${repository}/tree/${revision}/packages/jg-codegen`}>Contract tools ↗</a>
          </div>
        </div>
      </section>
      <section id="newsletter" className="band">
        <div><p className="eyebrow">Stay informed</p><h2>Follow the project</h2></div>
        <div className="stack">
          <p>Follow the field notes in an RSS reader or inspect completed work in the public repository. No email address is required.</p>
          <div className="links"><a href="/feed.xml">RSS feed →</a><Link href="/blog">Field notes →</Link>
            <a id="scoreboard" href={`${repository}/actions`}>Build history ↗</a></div>
        </div>
      </section>
      <section id="support" className="band">
        <div>
          <p className="eyebrow">Support</p><h2>Back development</h2>
          <p>Voluntary donations carry no promise of tokens, equity or returns.</p>
        </div>
        <div className="gates">
          <details><summary>Project donation addresses</summary><BackTheProject /></details>
          <details id="partners"><summary>Affiliate resources</summary><div className="stack">
            <p>Junction Generator may earn a commission from these links at no extra cost to you.</p>
            <div className="links">
              <a href="https://shop.ledger.com/?r=3b782b7b6543" rel="sponsored noreferrer">Ledger ↗</a>
              <a href="https://koinly.io/?via=9AA968EC&amp;utm_source=affiliate" rel="sponsored noreferrer">Koinly ↗</a>
            </div>
          </div></details>
        </div>
      </section>
      <section id="hire" className="band">
        <div><p className="eyebrow">Hire James</p><h2>Work with the builder</h2></div>
        <div className="stack"><p>James builds websites and AI assistants. Contact him directly about projects, sponsorships or grants. Never send wallet recovery words or private keys.</p>
          <a href="mailto:jgordon5240@gmail.com">Email James ↗</a>
        </div>
      </section>
    </main>
  );
}
