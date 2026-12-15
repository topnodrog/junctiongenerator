"use client";

import Link from "next/link";

export default function PageError({ retry }: { retry: () => void }) {
  return <main className="wrap intro stack" role="alert">
    <h1>This page could not load</h1><p>Please try again or return to the home page.</p>
    <button className="button" onClick={retry}>Try again</button>
    {" "}<Link href="/">Go home</Link>
  </main>;
}
