import { repository } from "@/lib/project";
import Link from "next/link";

export const metadata = {
  title: "Contribute | Junction Generator",
  description: "Run the search tests, report a reproducible bug or work with the maintainer.",
  alternates: { canonical: "/community" },
};

export default function Community() {
  return (
    <main className="wrap reading">
      <header className="intro" id="join">
        <p className="eyebrow">Contribute</p>
        <h1>Bring one good example.</h1>
        <p className="lead">What did you search for, which line came first and which did you expect? A few lines of made-up text can turn a confusing result into a regression test.</p>
        <div className="actions"><a className="button" href={repository + "/issues/new/choose"}>Report an issue ↗</a><a href={repository}>Read the code ↗</a></div>
      </header>
      <article className="prose">
        <h2 id="activate">Your first change</h2>
        <p>Use <Link href="/#how">the command-line example</Link> in a clean checkout. Run the search tests, add your example, then open a small pull request with the before and after results.</p>
        <pre tabIndex={0}><code>node --test scripts/test/search.test.mjs</code></pre>
        <p>Leave identifying details, logs, local paths and real documents out of public reports. Send vulnerabilities through <a href={repository + "/security/policy"}>the private reporting process ↗</a>.</p>
        <h2 id="support">Support development</h2>
        <p id="hire">James Gordon maintains Junction Generator. If your team needs a reproducible document search, test tooling or an engineering review, <a href="mailto:jgordon5240@gmail.com?subject=Junction%20Generator%20project">contact James</a> with a short, non-sensitive description.</p>
        <div className="links" id="newsletter"><a href={repository + "/actions"}>Build history ↗</a><Link href="/blog">Field notes →</Link><a href="/feed.xml">RSS feed</a></div>
      </article>
    </main>
  );
}
