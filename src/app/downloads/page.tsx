import Link from "next/link";
import { repository, source } from "@/lib/project";

export const metadata = {
  title: "Downloads | Junction Generator",
  description: "Check a Windows connection to the test network or run the local search demo.",
  alternates: { canonical: "/downloads" },
};

export default function Downloads() {
  return (
    <main className="wrap reading">
      <header className="intro">
        <p className="eyebrow">Downloads</p>
        <h1>Join the Windows soak.</h1>
        <p className="lead">Help test whether a Windows x64 PC can catch up, restart offline and stay connected. Try the offline check first, then request a private time slot.</p>
        <div className="actions"><a className="button" href={source + "/docs/WINDOWS_SOAK.md"}>Get the kit and guide ↗</a><Link href="/community#hire">Request a slot →</Link></div>
      </header>
      <article className="prose" id="observer">
        <h2>What the observer checks</h2>
        <p>The 10-minute watch starts after sync and reconnect. It reports connection time and new blocks separately. This read-only test needs no wallet, submits no work and pays no rewards.</p>
        <p>Verify the ZIP before opening it. Keep your invitation private. The connection service can see your IP address.</p>
        <h2>Local search demo</h2>
        <p><Link href="/">Try search in your browser</Link> or <Link href="/#how">run it from your terminal</Link>. Neither option needs an account.</p>
        <h2>Earlier Windows software</h2>
        <p>The archived November package predates the sync fixes. Its pilot servers have retired. Keep recovery words, passwords and keys offline. JGC mainnet has not launched.</p>
        <div className="links"><a href={repository + "/releases/tag/jgtc-volunteer-2026-11-22"}>Archived release notes ↗</a>
          <a href={source + "/packages/jgc-node/docs/RUN-A-NODE.md"}>Node documentation ↗</a><Link href="/testnet">Research status →</Link></div>
      </article>
    </main>
  );
}
