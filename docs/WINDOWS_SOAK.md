# Join the Windows testnet soak

Help check whether a Windows PC can catch up, restart offline and stay connected to the Junction Generator test network. Anyone with a Windows x64 PC can try the offline check. Live sessions are scheduled privately.

**No installation, wallet, payment or remote access.** This observer checks public test history. It does not run AI jobs, earn rewards, submit work or produce blocks. Test units have no monetary value.

## 1. Download and verify

1. [Download JGTC-Soak-Windows-x64.zip](https://github.com/topnodrog/junctiongenerator/releases/download/jgtc-soak-2026-12-26/JGTC-Soak-Windows-x64.zip) (about 35 MB). On the [release page](https://github.com/topnodrog/junctiongenerator/releases/tag/jgtc-soak-2026-12-26), choose this exact asset. Skip the source archives and older wallet packages.
2. Open the download folder in File Explorer. Click its address bar, type `powershell` and press Enter. Run this read-only check.

```powershell
Get-FileHash -LiteralPath '.\JGTC-Soak-Windows-x64.zip' -Algorithm SHA256 | Select-Object -ExpandProperty Hash
```

Compare all 64 characters with the [published checksum](https://github.com/topnodrog/junctiongenerator/releases/download/jgtc-soak-2026-12-26/SHA256SUMS.txt) below. Uppercase and lowercase match.

```text
91bbc426b55ab2368ed30ddf37724f08deb356b2dc817c8db18c3949718c9d63
```

**Stop** if the hash differs, the check fails or Windows or your security software shows a warning. Leave protections on. The checksum identifies the file. It is not a publisher signature.

## 2. Check this PC

Right-click the ZIP, select **Extract All**, then open **JGTC Soak → Start Soak.cmd** in the extracted folder. Choose **1**. All answers are hidden. Press **Enter** after each one.

Look for **Offline check passed**. This connects only to a temporary test peer on your own computer. It does not establish a live connection.

## 3. Get a private invitation

Use **[contact James](https://junctiongenerator.net/community#hire)** to ask for a Windows soak slot. Suggest a time in UTC and a duration. Email reveals your email address to the maintainer. Keep signups and connection details out of public issues.

Use a computer and connection you have permission to use. The check uses data, temporary disk space, CPU and electricity. The connection service can see your IP address. The seed sees connection timing, protocol version and chain status. The kit does not upload a result report.

## 4. Run at your agreed time

1. Open **Start Soak.cmd** again. Choose **2**. Start with **10** minutes. Longer slots are **60** minutes, **1440** (one day) or **4320** (three days).
2. Type **YES** to consent. At the hidden address prompt, paste only the private `wss` address supplied by the maintainer. Never enter passwords, keys or recovery words.
3. Allow extra time for initial sync. The kit checks the known block at height 4,368, restarts from disk with no peer and reconnects. The timer starts at **Watching from block**. Keep the PC awake and online.
4. Look for **Watch complete** after the final offline check. A result with **0 new** means no chain growth was observed during the watch. It can still be a completed connection check.

**Stop at any time with Ctrl+C.** Wait for the check to exit before shutting down or moving the PC. A new run starts from scratch. Closing the window abruptly may leave temporary test history. An interruption, timing gap, missing reply or failed check leaves the run incomplete.

If you choose to report back, send only the **JGTC observer** summary line privately to the maintainer. For a failure, send just the stage and short error message. Never post the invitation, screenshots, logs, computer names, addresses or exact session times. A volunteer report alone does not establish independent operation, useful computation or launch readiness.

[Review the observer source and build instructions](../packages/jgc-node/scripts/soak/)
