import { afterEach, describe, expect, it } from "@jest/globals";
import { get } from "node:http";
import {
  allowedStatusOrigins,
  startStatusServer,
  type NodeStatus,
  type StatusServerHandle,
} from "../network/status-server.js";

const handles: StatusServerHandle[] = [];

const provider = (): NodeStatus => ({
  running: true, version: "test", network: "jgtc-testnet-v2",
  startedAt: 0, uptimeSec: 0, height: 0, peerCount: 0, chain: true,
  address: "1QGC" + "a".repeat(40), label: null, balanceJGC: "123",
  pendingJGC: "0", model: null, role: "back-checker", participating: false,
});

async function serve(opts: Parameters<typeof startStatusServer>[1] = {}): Promise<StatusServerHandle> {
  const handle = await startStatusServer(provider, { port: 0, host: "127.0.0.1", ...opts });
  handles.push(handle);
  return handle;
}

async function url(handle: StatusServerHandle, path: string, init?: RequestInit): Promise<Response> {
  return fetch(`http://127.0.0.1:${handle.port}${path}`, init);
}

afterEach(async () => {
  for (const handle of handles.splice(0)) await handle.close();
});

describe("status server origin and route isolation", () => {
  it("does not reflect unrecognized origins or grant private-network access", async () => {
    const handle = await serve({ allowedOrigins: ["https://allowed.example"] });
    const response = await url(handle, "/healthz", { headers: { Origin: "https://evil.example" } });
    expect(response.status).toBe(403);
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
    expect(response.headers.get("access-control-allow-private-network")).toBeNull();

    const preflight = await url(handle, "/status", {
      method: "OPTIONS",
      headers: { Origin: "https://evil.example", "Access-Control-Request-Private-Network": "true" },
    });
    expect(preflight.status).toBe(403);
    expect(preflight.headers.get("access-control-allow-private-network")).toBeNull();
  });

  it("never grants a web page private access, even to a configured public origin", async () => {
    const handle = await serve({ allowedOrigins: ["https://allowed.example"] });
    const allowed = await url(handle, "/status", {
      method: "OPTIONS",
      headers: { Origin: "https://allowed.example", "Access-Control-Request-Private-Network": "true" },
    });
    expect(allowed.status).toBe(403);
    expect(allowed.headers.get("access-control-allow-origin")).toBeNull();
    expect(allowed.headers.get("access-control-allow-private-network")).toBeNull();
    const headers = { Origin: "https://allowed.example" };
    expect((await url(handle, "/status", { headers })).status).toBe(403);
    expect((await url(handle, "/explorer", { headers })).status).toBe(403);
    const otherHost = await new Promise<number | undefined>((resolve, reject) => {
      get({ host: "127.0.0.1", port: handle.port, path: "/status", headers: { Host: "unrelated.example" } },
        response => { response.resume(); resolve(response.statusCode); }).on("error", reject);
    });
    expect(otherHost).toBe(404);

    const publicHandle = await serve({
      host: "0.0.0.0",
      allowedOrigins: ["https://allowed.example"],
      publicApiOnly: true,
    });
    const pnaOnPublicBind = await fetch(`http://127.0.0.1:${publicHandle.port}/healthz`, {
      method: "OPTIONS",
      headers: { Origin: "https://allowed.example", "Access-Control-Request-Private-Network": "true" },
    });
    expect(pnaOnPublicBind.headers.get("access-control-allow-private-network")).toBeNull();
    expect(pnaOnPublicBind.headers.get("access-control-allow-origin")).toBe(headers.Origin);
    expect((await url(publicHandle, "/status", { headers })).status).toBe(403);
  });

  it("keeps private /status off a non-loopback bind while public routes work", async () => {
    const handle = await serve({
      host: "0.0.0.0",
      publicApiOnly: true,
      publicApi: {
        explorer: () => { throw new Error("private producer connection detail"); },
      },
      localBalance: () => { throw new Error("private balance query"); },
    });
    const status = await url(handle, "/status");
    expect(status.status).toBe(404);
    expect((await status.json()) as { error: string }).toEqual({ error: "not found" });
    expect((await url(handle, "/")).status).toBe(404);
    expect((await url(handle, "/healthz")).status).toBe(200);
    const unavailable = await url(handle, "/explorer");
    expect(unavailable.status).toBe(503);
    expect(await unavailable.json()).toEqual({ error: "data unavailable" });
    expect((await url(handle, "/balance?address=bad")).status).toBe(404);
    expect((await url(handle, "/explorer", { method: "POST" })).status).toBe(405);
  });

  it("requires a token when private status is explicitly exposed publicly", async () => {
    await expect(startStatusServer(provider, {
      port: 0, host: "0.0.0.0", allowPrivateStatusOnPublicBind: true,
    })).rejects.toThrow(/requires statusToken/);

    const handle = await serve({
      host: "0.0.0.0", statusToken: "operator-only-secret",
      allowPrivateStatusOnPublicBind: true,
      localBalance: () => ({ balanceJGTC: "12" }) as never,
    });
    expect((await url(handle, "/status")).status).toBe(401);
    const authorized = await url(handle, "/status", {
      headers: { Authorization: "Bearer operator-only-secret" },
    });
    expect(authorized.status).toBe(200);
    expect((await authorized.json() as NodeStatus).balanceJGC).toBe("123");
    expect((await url(handle, "/balance", { headers: { Authorization: "Bearer operator-only-secret" } })).status).toBe(404);
  });

  it("never returns private data on a public-API-only listener", async () => {
    const handle = await serve({ publicApiOnly: true, localBalance: () => ({ balanceJGTC: "12" }) as never });
    expect((await url(handle, "/status")).status).toBe(404);
    expect((await url(handle, "/")).status).toBe(404);
    expect((await url(handle, "/balance")).status).toBe(404);
  });

  it("resolves a strict default allowlist", () => {
    expect(allowedStatusOrigins("127.0.0.1")).toEqual([]);
    expect(allowedStatusOrigins("0.0.0.0", ["*", "null", "http://bad.example", "https://good.example"]))
      .toEqual(["https://good.example"]);
  });
});
