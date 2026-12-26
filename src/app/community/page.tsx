import { repository } from "@/lib/project";
import Link from "next/link";
import Contact from "./contact";

export const metadata = {
  title: "Contribute | Junction Generator",
  description: "Reproduce a distributed calculation, test the local demo or work with the maintainer.",
  alternates: { canonical: "/community" },
};

export default function Community() {
  return (
    <main className="wrap reading">
      <header className="intro" id="join">
        <p className="eyebrow">Contribute</p>
        <h1>Check a result.</h1>
        <p className="lead">Reproduce the <Link href="/review">two-machine ranking experiment</Link>, review the verification design or test search with a few invented lines. Tell us what you expected and what you saw.</p>
        <div className="actions"><a className="button" href={repository + "/issues/new/choose"}>Report an issue ↗</a><a href={repository}>Read the code ↗</a></div>
      </header>
      <article className="prose">
        <h2 id="activate">Your first change</h2>
        <p>Use <Link href="/#how">the command-line example</Link> in a clean checkout. Run the search tests, add your example, then open a small pull request with the before and after results.</p>
        <pre tabIndex={0}><code>node --test scripts/test/search.test.mjs</code></pre>
        <p>Leave identifying details, logs, local paths and real documents out of public reports. Send vulnerabilities through <a href={repository + "/security/policy"}>the private reporting process ↗</a>.</p>
        <h2 id="support">Contact the maintainer</h2>
        <p id="hire">To request a <Link href="/downloads">Windows soak</Link> slot, email James your preferred time in UTC and test duration. Keep invitations, addresses and logs out of public issues.</p>
        <Contact />
        <p>James Gordon maintains Junction Generator. For help with distributed computing, test tooling or an engineering review, include a short, non-sensitive description of your project.</p>
        <div className="links" id="newsletter"><a href={repository + "/actions"}>Build history ↗</a><Link href="/blog">Field notes →</Link><a href="/feed.xml">RSS feed</a></div>
      </article>
    </main>
  );
}
