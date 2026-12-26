# Windows testnet observer

[Join the soak](../../../../docs/WINDOWS_SOAK.md) for the volunteer instructions and checksum.

## Build on Windows x64

From `packages/jgc-node`, use the repository's Node.js version, Python 3.11+ and the [official Node.js v24.22.3 Windows x64 ZIP](https://nodejs.org/dist/v24.22.3/node-v24.22.3-win-x64.zip). Keep that archive intact. The packer checks its pinned SHA-256 before reading the executable and license.

```powershell
npm ci --ignore-scripts
npm run build
node --test scripts/soak/observer.test.mjs
python scripts/soak/pack.py .\node-v24.22.3-win-x64.zip .tmp\observer-release
```

Choose a new output folder. The packer compiles a small dependency graph and includes the launcher, runtime and dependency notices. It extracts and runs the offline option outside the checkout before emitting the ZIP and checksum. The offline test opens a short-lived loopback listener. CI never needs a live address.

## What a completed watch means

A fresh observer checks the testnet identity, handshake acknowledgement, advertised tip, trusted checkpoint and supply. A new node reopens the temporary block store without a peer and verifies the same tip before reconnecting. The watch starts after catch-up and a matching protocol reply. It probes every 30 seconds and again at the end. A missed 15-second reply deadline, disconnect or detected timing gap fails the run. The final tip must still extend the starting block and survive another offline reopen.

The single connection does not establish global consensus or uninterrupted availability between probes. Only a summary is printed. The test fixture uses synthetic blocks on loopback. Neither the fixture nor a block producer ships in the ZIP.
