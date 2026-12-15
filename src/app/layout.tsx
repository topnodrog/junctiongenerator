import type { Metadata } from "next";
import Link from "next/link";
import localFont from "next/font/local";
import { connection } from "next/server";
import { repository } from "@/lib/project";
import "./globals.css";

const outfit = localFont({ src: "./fonts/Outfit-Variable.ttf", variable: "--outfit", weight: "100 900" });
const mono = localFont({ src: "./fonts/JetBrainsMono-Variable.ttf", variable: "--mono", weight: "100 800" });
const title = "Junction Generator | Decentralized AI computing infrastructure";
const description = "Junction Generator is developing decentralized AI computing infrastructure. See a verified workload across two machines and explore our open-source tools.";

export const metadata: Metadata = {
  metadataBase: new URL("https://junctiongenerator.net"),
  title, description,
  alternates: { canonical: "/", types: { "application/rss+xml": "/feed.xml" } },
  openGraph: { siteName: "Junction Generator", type: "website" },
  twitter: { card: "summary_large_image" },
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // A fresh script nonce per request requires dynamic rendering.
  await connection();
  return (
    <html lang="en" className={outfit.variable + " " + mono.variable}>
      <body>
        <a className="skip" href="#content">Skip to content</a>
        <header className="wrap mast">
          <Link className="brand" href="/">
            <svg width="36" height="36" aria-hidden="true" viewBox="0 0 40 40">
  <rect width="40" height="40" rx="11" fill="#254edb"/>
  <path d="M7 11h3c8 0 7 18 16 18h7M7 29h3c8 0 7-18 16-18h7" fill="none" stroke="#fff" strokeWidth="4.6"/>
  <circle cx="20" cy="20" r="4.2" fill="#c6f899"/>
</svg>
            Junction Generator
          </Link>
          <nav aria-label="Main">
            <Link href="/#how">How it works</Link>
            <Link href="/review">Research</Link>
            <Link href="/community">Contribute</Link>
          </nav>
          <a className="github" href={repository}>GitHub <span aria-hidden="true">↗</span></a>
        </header>
        <div id="content" tabIndex={-1}>{children}</div>
        <footer className="wrap foot">
          <div><strong>Junction Generator</strong><p>Decentralized AI computing infrastructure.</p></div>
          <nav aria-label="Project">
            <Link href="/blog">Field notes</Link>
            <Link href="/testnet">Testnet</Link>
            <Link href="/whitepaper">Concept paper</Link>
            <Link href="/downloads">Downloads</Link>
            <Link href="/community#hire">Work with James</Link>
            <a href={repository + "/security/policy"}>Security ↗</a>
          </nav>
        </footer>
      </body>
    </html>
  );
}
