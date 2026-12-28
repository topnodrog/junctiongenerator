async function readStatus(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(5000), redirect: "error" });
  if (!response.ok) throw new Error(`Explorer HTTP ${response.status}`);
  const data = await response.json();
  if (/1QGC|"participants"|"producer"|"address"|"lastError"/.test(JSON.stringify(data))) {
    throw new Error("Private fields appeared on a public route");
  }
  return data;
}

async function main() {
  const timeoutMs = Number(process.env.JGC_COMPOSE_SMOKE_TIMEOUT_MS ?? 120_000);
  // Compare the two validated tips. Producer diagnostics are private.
  const endpoints = {
    producer: process.env.JGC_PRODUCER_STATUS ?? "http://127.0.0.1:7777/explorer",
    backchecker: process.env.JGC_BACKCHECKER_STATUS ?? "http://127.0.0.1:7778/explorer",
  };
  const deadline = Date.now() + timeoutMs;
  let lastError = "containers did not become ready";

  while (Date.now() < deadline) {
    try {
      const [producer, backchecker] = await Promise.all([
        readStatus(endpoints.producer),
        readStatus(endpoints.backchecker),
      ]);
      const sameNetwork = producer.network === "jgtc-testnet-v2" && backchecker.network === producer.network;
      const connected = producer.peerCount >= 1 && backchecker.peerCount >= 1;
      const advanced = Number.isSafeInteger(producer.height) && producer.height >= 1 && backchecker.height === producer.height;
      const tip = producer.recentBlocks?.[0];
      const produced = producer.health === "healthy" && tip?.height === producer.height
        && Number.isSafeInteger(tip.contributionCount) && tip.contributionCount > 0
        && typeof tip.hash === "string" && tip.hash === producer.tipHash && /^[0-9a-f]{64}$/.test(tip.hash);
      const agree = backchecker.tipHash === producer.tipHash && backchecker.recentBlocks?.[0]?.hash === producer.tipHash
        && producer.issuance?.supplyConserved === true && backchecker.issuance?.supplyConserved === true;

      if (sameNetwork && connected && advanced && produced && agree) {
        for (const endpoint of Object.values(endpoints)) {
          for (const route of ["/status", "/balance"]) {
            const result = await fetch(new URL(route, endpoint), { redirect: "error", signal: AbortSignal.timeout(5000) });
            if (result.status !== 404) throw new Error("Private route is available on a public bind");
          }
        }
        console.log(JSON.stringify({ height: tip.height, hash: tip.hash, receipts: tip.contributionCount }));
        console.log("[compose-smoke] two connected nodes produced and synchronized a block");
        return;
      }
      lastError = JSON.stringify({ sameNetwork, connected, advanced, produced, agree });
    } catch {
      lastError = "public summary or route isolation check failed";
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }

  throw new Error(`[compose-smoke] timed out: ${lastError}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
