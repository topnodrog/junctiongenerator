"use client";

import React, { useState } from "react";

interface Wallet { key: string; label: string; symbol: string; address: string; }

const WALLETS: Wallet[] = [
  { key: "eth", label: "Ethereum",                 symbol: "Ξ", address: "0x7C627730ade9D882Cd01bC92476389477d30d781" },
  { key: "btc", label: "Bitcoin",                  symbol: "₿", address: "bc1quwwwu9d3p3hdm5y0n55q20c975hv9ca5a63u86" },
  { key: "sol", label: "Solana",                   symbol: "◎", address: "CrfvwTywsJnoccKn6cftdmn2WjB7wib3JfWugHmkaMuz" },
];

export default function BackTheProject() {
  const [message, setMessage] = useState("");
  async function copy(wallet: Wallet) {
    try {
      await navigator.clipboard.writeText(wallet.address);
      setMessage(wallet.label + " address copied.");
    } catch {
      setMessage("Select the address to copy it manually.");
    }
  }
  return <div className="stack">
    {WALLETS.map(wallet => <div className="wallet" key={wallet.key}>
      <strong>{wallet.label}</strong>
      <button type="button" onClick={() => copy(wallet)}>Copy {wallet.key.toUpperCase()} address</button>
      <code>{wallet.address}</code>
    </div>)}
    <p role="status">{message}</p>
  </div>;
}
