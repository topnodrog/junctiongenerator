import type { Metadata } from "next";
import Link from "next/link";
import { BLOG_POSTS } from "@/lib/blogPosts";

export const metadata: Metadata = {
  title: "Blog | Junction Generator",
  description: "Technical writing on Proof-of-Useful-Compute, verifiable AI inference, crypto security, and the JGC protocol.",
  alternates: { canonical: "/blog", types: { "application/rss+xml": "/feed.xml" } },
  openGraph: {
    title: "Junction Generator Blog",
    description: "Technical writing on Proof-of-Useful-Compute, verifiable AI inference, crypto security, and the JGC protocol.",
    url: "/blog",
    type: "website",
  },
};

export default function BlogIndexPage() {
  return (
    <main className="wrap reading">
      <header className="intro">
        <p className="eyebrow">From the archive</p>
        <h1>Field notes.</h1>
        <p className="lead">Research and engineering notes from earlier stages of Junction Generator. For the current testnet, <Link href="/testnet">check the evidence →</Link></p>
      </header>
      {BLOG_POSTS.map(post => (
        <article className="entry stack" key={post.slug}>
          <p className="eyebrow"><time dateTime={post.dateISO}>{post.date}</time> · {post.readTime}</p>
          <h2><Link href={`/blog/${post.slug}`}>{post.title} ↗</Link></h2>
          <p>{post.excerpt}</p>
        </article>
      ))}
      <a href="/feed.xml">Follow via RSS →</a>
    </main>
  );
}
