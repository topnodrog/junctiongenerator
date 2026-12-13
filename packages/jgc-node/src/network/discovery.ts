import { lookup } from "node:dns";
import { BlockList, isIP, type LookupFunction } from "node:net";

// Only public seed origins belong in gossip. Operator-supplied bootstrap
// addresses are separate and may be private. Local demos use loopback.
export function discoveryAddress(value: unknown, localDemo = false): value is string {
  if (typeof value !== "string" || value.length > 300) return false;
  try {
    const url = new URL(value);
    if (value !== url.origin && value !== url.origin + "/") return false;
    if (localDemo && url.protocol === "ws:" && url.hostname === "127.0.0.1") return true;
    return url.protocol === "wss:" && !isIP(url.hostname) && /^[a-z0-9.-]+\.[a-z][a-z0-9-]*$/.test(url.hostname)
      && !/\.(localhost|local|internal|lan|home|arpa)$/.test(url.hostname);
  } catch { return false; }
}

const privateV4 = new BlockList();
for (const [address, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3],
] as const) privateV4.addSubnet(address, bits);
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");

// Filter the addresses actually used by the socket. A separate DNS preflight
// would allow a different answer during the connection.
export const lookupDiscoveredPeer: LookupFunction = (host, options, done) => {
  lookup(host, { all: true }, (err, entries) => {
    const addresses = entries?.filter(({ address, family }) => family === 4
      ? !privateV4.check(address) : globalV6.check(address, "ipv6"));
    if (err || !addresses?.length) return done(new Error("No public peer address"), "");
    if (options.all) return done(null, addresses);
    done(null, addresses[0].address, addresses[0].family);
  });
};
