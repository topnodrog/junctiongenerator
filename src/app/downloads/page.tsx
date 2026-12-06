import type { Metadata } from "next";
import Link from "next/link";
import styles from "./downloads.module.css";

const repository = "https://github.com/topnodrog/junctiongenerator";
const release = `${repository}/releases`;
const windowsVolunteerRelease = {
  tag: "jgtc-volunteer-2026-11-22",
  archiveName: "JGTC-Volunteer-Windows-x64-2026-11-22.zip",
  archiveSize: "42.5 MiB",
  releaseDate: "November 22, 2026",
  sha256: "070877a5f6ab2dff1208dd30305829d254c87813f92f877d98de669ef76804ef",
};
const zip = `${release}/download/${windowsVolunteerRelease.tag}/${windowsVolunteerRelease.archiveName}`;

function volunteerConnectionAddress(): string | undefined {
  const address = process.env.NEXT_PUBLIC_JGTC_VOLUNTEER_SEED_URL?.trim();
  if (!address?.startsWith("wss://") || !URL.canParse(address)) return;

  const url = new URL(address);
  if (!url.hostname || url.username || url.password || url.search || url.hash) return;

  return address;
}

export const metadata: Metadata = {
  title: "Node downloads | Junction Generator",
  alternates: { canonical: "/downloads" },
  openGraph: { title: "Node downloads | Junction Generator", url: "/downloads" },
  description: "Download the JGTC volunteer testnet node and wallet for Windows x64 and check JGC mainnet availability.",
};

export default function DownloadsPage() {
  const connectionAddress = volunteerConnectionAddress();

  return (
    <div className="jg-testnet-page">
      <header className="jg-simple-nav">
        <Link href="/" className="jg-brand" aria-label="Junction Generator home">
          <span className="jg-mark" aria-hidden="true">JG</span>
          <strong>Junction Generator</strong>
        </Link>
        <Link href="/testnet" className="jg-text-link">Testnet explorer</Link>
      </header>
      <main className={styles.downloads}>
        <h1>Node downloads</h1>
        <section className={styles.release}>
          <div>
            <h2>JGTC volunteer testnet</h2>
            <p>Run a participant node on your PC. The ZIP includes the wallet, resource controls and a daily pause schedule. Testnet coins have no monetary value.</p>
            <a className="jg-button jg-button-primary" href={zip}>Download for Windows x64 <span aria-hidden="true">↓</span></a>
            <small>ZIP · {windowsVolunteerRelease.archiveSize} · {windowsVolunteerRelease.releaseDate}</small>
          </div>
          <div className={styles.setup}>
            <h3>Connect to the testnet</h3>
            {connectionAddress ? (
              <p>
                <strong>Testnet connection address</strong>
                <br />
                <code>{connectionAddress}</code>
              </p>
            ) : (
              <p>
                A testnet connection address has not been published here yet. If you do not
                already have one, wait for a connection address before setting up a wallet.
              </p>
            )}
            <p>
              For a connection and sync check without a wallet,{" "}
              <a
                className="jg-text-link"
                href={`${repository}/blob/${windowsVolunteerRelease.tag}/packages/jgc-node/docs/RUN-A-NODE.md#check-that-it-is-working`}
              >
                run an observer from source
              </a>{" "}
              with Node.js and a testnet connection address. Use the Windows ZIP on this page
              to join as a participant with a wallet.
            </p>
            <h3>Join as a participant</h3>
            <ol>
              <li>Extract the entire ZIP to a folder.</li>
              <li>
                If you need a wallet, double-click <strong>Open JGTC Wallet.cmd</strong> and choose{" "}
                <strong>Create my first wallet</strong>. Write down and verify your 24 recovery words,
                set a password, and wait for <strong>Done</strong>. Keep your words and password private.
              </li>
              <li>
                Double-click <strong>Join JGTC Soak.cmd</strong>. If your existing JGTC testnet wallet
                is saved elsewhere, use <strong>Browse</strong> to select its encrypted wallet file.
                Enter the testnet connection address (the <code>wss://</code> URL) in the{" "}
                <strong>Seed address</strong> field and click <strong>Join testnet</strong>.
                This field accepts the connection URL only. Keep your wallet recovery words on paper.
              </li>
              <li>
                In the terminal, unlock your wallet, choose the CPU and memory you want to share,
                and type <code>ACCEPT</code> after reviewing the system card.
              </li>
            </ol>
          </div>
          <details>
            <summary>Verify the download</summary>
            <p>Compare the ZIP’s SHA-256 checksum with this value.</p>
            <code>{windowsVolunteerRelease.sha256}</code>
            <a className="jg-text-link" href={`${release}/tag/${windowsVolunteerRelease.tag}`}>View release on GitHub ↗</a>
          </details>
        </section>
        <section className={styles.mainnet}>
          <h2>JGC mainnet</h2>
          <p>A mainnet node package will appear here when an official release is available.</p>
        </section>
      </main>
    </div>
  );
}
