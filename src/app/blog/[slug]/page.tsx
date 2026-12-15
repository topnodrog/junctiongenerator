import { headers } from "next/headers";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BLOG_POSTS, getPost } from "@/lib/blogPosts";
import BlogPostBody from "@/components/BlogPostBody";

export function generateStaticParams() {
  return BLOG_POSTS.map((post) => ({ slug: post.slug }));
}

export const dynamicParams = false;

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const post = getPost(slug);
  if (!post) return {};
  return {
    title: `${post.title} | Junction Generator`,
    description: post.excerpt,
    alternates: { canonical: `/blog/${post.slug}` },
    openGraph: {
      title: `${post.title} | Junction Generator`,
      description: post.excerpt,
      url: `/blog/${post.slug}`,
      type: "article",
      publishedTime: post.dateISO,
      siteName: "Junction Generator",
    },
    twitter: {
      card: "summary_large_image",
      title: post.title,
      description: post.excerpt,
    },
  };
}

export default async function BlogPostPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const post = getPost(slug);
  if (!post) notFound();

  const nonce = (await headers()).get("x-nonce") ?? undefined;
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: post.title,
    description: post.excerpt,
    datePublished: post.dateISO,
    author: { "@type": "Person", name: "James Gordon", url: "https://junctiongenerator.net" },
    publisher: { "@type": "Organization", name: "Junction Generator", url: "https://junctiongenerator.net" },
    mainEntityOfPage: `https://junctiongenerator.net/blog/${post.slug}`,
  };

  return (
    <main className="wrap reading">
      <script nonce={nonce} type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />
      <article>
        <header className="intro">
          <p className="eyebrow"><time dateTime={post.dateISO}>{post.date}</time> · {post.readTime}</p>
          <h1>{post.title}</h1>
          <p className="lead">{post.excerpt}</p>
          <p className="archive">This archived article reflects the project at publication. <Link href="/testnet">Read the current research status →</Link></p>
        </header>
        <BlogPostBody content={post.content} />
      </article>
      <div className="actions"><Link href="/blog">← All field notes</Link><a href="/feed.xml">Follow via RSS →</a><Link href="/community">Contribute →</Link></div>
    </main>
  );
}
