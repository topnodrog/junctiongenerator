"use client";

export default function GlobalError({ retry }: { retry: () => void }) {
  return <html lang="en"><body><main>
    <h1>Junction Generator could not load</h1><p>Please try again in a moment.</p>
    <button onClick={retry}>Try again</button>
  </main></body></html>;
}
