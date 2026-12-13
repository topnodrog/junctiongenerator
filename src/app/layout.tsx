import type { Metadata } from "next";
import Link from "next/link";
import localFont from "next/font/local";
import { connection } from "next/server";
import { repository } from "@/lib/project";
import "./globals.css";

const outfit = localFont({ src: "./fonts/Outfit-Variable.ttf", variable: "--font-outfit", weight: "100 900", display: "swap" });
const mono = localFont({ src: "./fonts/JetBrainsMono-Variable.ttf", variable: "--font-jetbrains-mono", weight: "100 800", display: "swap" });
const title = "Junction Generator | Useful compute on testnet";
const description = "Use six guides ranked by two hosted machines. Replay the signed results and inspect the evidence still needed for launch.";

export const metadata: Metadata = {
  metadataBase: new URL("https://junctiongenerator.net"),
  title, description,
  alternates: { canonical: "/", types: { "application/rss+xml": "/feed.xml" } },
  openGraph: { siteName: "Junction Generator", type: "website", url: "/", title, description },
  twitter: { card: "summary_large_image", title, description },
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Next applies the per-request script nonce during dynamic rendering.
  await connection();
  return (
    <html lang="en" className={`${outfit.variable} ${mono.variable}`}>
      <head><meta name="bitmedia-site-verification" content="de4d905aa1e9998048618692a23f7f2b" /></head>
      <body>
        <a className="skip" href="#content">Skip to content</a>
        <header className="wrap mast">
          <Link className="brand" href="/">
            <svg viewBox="0 0 36 36" width="36" height="36" aria-hidden="true">
              <rect width="36" height="36" rx="10" fill="var(--mint)" />
              <path d="M9 9h3c8 0 6 9 12 9h3M9 27h3c8 0 6-9 12-9" stroke="var(--bg)" strokeWidth="3" fill="none" />
              <g fill="var(--bg)"><circle cx="9" cy="9" r="3" /><circle cx="9" cy="27" r="3" /><circle cx="27" cy="18" r="3" /></g>
            </svg>
            Junction Generator
          </Link>
          <nav aria-label="Main">
            <Link href="/testnet">Testnet</Link><Link href="/review">Review</Link>
            <Link href="/downloads">Downloads</Link><Link href="/community">Community</Link>
          </nav>
          <a className="source" href={repository}>GitHub ↗</a>
        </header>
        <div id="content" tabIndex={-1}>
          {children}
        </div>
        <footer className="wrap foot">
          <span>Junction Generator</span>
          <nav aria-label="More">
            <Link href="/blog">Field notes</Link><Link href="/whitepaper">Concept paper</Link>
            <a href="/feed.xml">RSS</a>
            <Link href="/community#support">Support</Link>
            <Link href="/community#hire">Hire James</Link>
            <a href={`${repository}/security/policy`}>Security ↗</a>
          </nav>
        </footer>
      </body>
    </html>
  );
}
