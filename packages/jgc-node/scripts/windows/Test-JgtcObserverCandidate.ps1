#Requires -Version 7.1
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Zip,
    [Parameter(Mandatory)][string]$Sha256,
    [Parameter(Mandatory)][int]$Height,
    [Parameter(Mandatory)][string]$BlockHash
)
$ErrorActionPreference = 'Stop'
if ($env:JGTC_TEST_SEED -notmatch '^wss://' -or $Height -lt 1 -or $BlockHash -notmatch '^[a-f0-9]{64}$') {
    throw 'Supply a coordinated WSS address and a recent block checkpoint.'
}
$digest = (Get-FileHash -LiteralPath $Zip -Algorithm SHA256).Hash.ToLowerInvariant()
if ($digest -ne $Sha256) { throw 'Archive digest mismatch' }
Write-Output "Testing Windows ZIP SHA-256 $digest"
$testRoot = Join-Path ([IO.Path]::GetTempPath()) ('JGTC observer test ' + [guid]::NewGuid().ToString('N'))
$previousAppData = $env:LOCALAPPDATA
$seed = $env:JGTC_TEST_SEED
$settings = @(Get-ChildItem Env:JGC_*)
$null = New-Item -ItemType Directory -Path $testRoot
function Write-SeedDiagnostic {
    # The packaged reconnect loop suppresses dial errors. Probe only after a
    # failed online phase. Never echo the URL, peer data or error message.
    Push-Location -LiteralPath (Join-Path $app 'runtime')
    try {
        $env:JGTC_TEST_SEED = $seed
        @'
import WebSocket from "ws";
import { decodePeerMessage } from "./dist/network/wire.js";
import { TESTNET_NETWORK as net, TESTNET_GENESIS_HASH as genesis } from "./dist/config/networks.js";
const socket = new WebSocket(process.env.JGTC_TEST_SEED, { handshakeTimeout: 12000, maxPayload: 8388608 });
function finish(result) { console.log("Separate seed check: " + result); process.exit(0); }
setTimeout(() => finish("no greeting"), 15000);
socket.on("unexpected-response", (_, res) => finish("HTTP " + Number(res.statusCode)));
socket.on("error", e => finish(/^(E[A-Z0-9_]+|CERT_[A-Z_]+|UNABLE_TO_[A-Z_]+)$/.test(e.code) ? e.code : "connection failed"));
socket.on("close", code => finish("closed " + Number(code)));
socket.on("message", data => {
  const msg = decodePeerMessage(data, net.networkMagic), p = msg?.payload;
  if (msg?.type !== "VERSION" || p?.chainId !== net.chainId || p.genesisHash !== genesis
      || p.proofMode !== net.proofMode || p.consensusVersion !== net.consensusVersion
      || !Number.isSafeInteger(p.startHeight)) finish("unexpected network greeting");
  finish("testnet greeting at height " + p.startHeight);
});
'@ | .\node.exe --input-type=module 2>$null
    } finally {
        Remove-Item Env:JGTC_TEST_SEED
        Pop-Location
    }
}
# Only numeric, live, fully acknowledged outbound peers can satisfy an online phase.
function Test-ObserverStatus($Status, [int]$ExpectedPeers, [int]$Height, [string]$BlockHash) {
    if ($null -eq $Status.verifiedOutboundPeerCount) { throw 'This build cannot verify outbound handshakes' }
    foreach ($n in $Status.peerCount, $Status.verifiedOutboundPeerCount, $Status.height, $Status.uptimeSec) {
        if (($n -isnot [int] -and $n -isnot [long]) -or $n -lt 0) { throw 'Invalid observer counters' }
    }
    if ($Status.network -cne 'jgtc-testnet-v2' -or $Status.peerCount -gt $ExpectedPeers -or
        $Status.verifiedOutboundPeerCount -gt $Status.peerCount) { throw 'Unexpected network or peer count' }
    if ($Status.role -cne 'back-checker' -or !$true.Equals($Status.running) -or
        !$false.Equals($Status.participating) -or !$false.Equals($Status.producer.enabled) -or
        !$Status.PSObject.Properties['address'] -or $null -ne $Status.address) { throw 'Unexpected observer role' }
    if ($Status.verifiedOutboundPeerCount -ne $ExpectedPeers -or $Status.height -lt $Height) { return $false }
    $block = $Status.checkpoint
    if (($block.height -isnot [int] -and $block.height -isnot [long]) -or $block.height -ne $Height -or
        $block.hash -isnot [string] -or $block.hash -ne $BlockHash) { throw 'Checkpoint mismatch' }
    if (!$true.Equals($block.supplyConserved)) { throw 'Supply check failed' }
    return $true
}
function Test-ObserverSeed([string]$Reported, [string]$ExpectedSeed, [byte[]]$Key) {
    if (!$ExpectedSeed) { return $Reported -ceq '(none; standalone node)' }
    if ($Reported -ceq $ExpectedSeed) { return $true } # Earlier ZIPs printed the exact URL.
    $mac = [Security.Cryptography.HMACSHA256]::new($Key)
    try {
        $digest = $mac.ComputeHash([Text.Encoding]::UTF8.GetBytes($ExpectedSeed))
        return $Reported -ceq ('check ' + [Convert]::ToHexString($digest).ToLowerInvariant())
    } finally { $mac.Dispose() }
}
function Test-Launch([string]$Phase, [bool]$Online, [int]$TimeoutSeconds) {
    # A busy observer can miss a local poll. Retry only the read, within the original phase deadline.
    function Read-ObserverSnapshot([string]$Path, [int]$Limit) {
        $uri = $statusUrl -replace '/status$', "/$Path"
        foreach ($attempt in 1, 2) {
            $left = [int][Math]::Floor(($deadline - [DateTime]::UtcNow).TotalSeconds)
            if ($left -lt 1) { throw "Timed out during $Phase" }
            try {
                $snapshot = Invoke-RestMethod -Uri $uri -TimeoutSec ([Math]::Min($Limit, $left)) -MaximumRedirection 0 -NoProxy
            } catch {
                if ($_.CategoryInfo.Category -ne 'OperationTimeout') { throw "$Phase local $Path request failed" }
                if ($attempt -eq 2) { throw "$Phase local $Path timed out twice" }
                Write-Host "$Phase local $Path timed out. Retrying once."
                continue
            }
            if ([DateTime]::UtcNow -ge $deadline) { throw "Timed out during $Phase" }
            if ($process.HasExited) { throw "Observer exited during $Phase" }
            return $snapshot
        }
    }
    $expectedPeers = [int]$Online
    $outputFile = Join-Path $testRoot 'observer.log'
    $launch = @{
        WorkingDirectory = $app; PassThru = $true; WindowStyle = 'Hidden'
        RedirectStandardOutput = $outputFile; RedirectStandardError = Join-Path $testRoot 'observer-errors.log'
    }
    $key = $null
    if ($Online) {
        $inputFile = Join-Path $testRoot 'input.txt'
        Set-Content -LiteralPath $inputFile -Value $seed -Encoding ascii
        $key = [byte[]]::new(32)
        $random = [Security.Cryptography.RandomNumberGenerator]::Create()
        try { $random.GetBytes($key) } finally { $random.Dispose() }
        $previous = $env:JGTC_SEED_CHECK_KEY
        try {
            $env:JGTC_SEED_CHECK_KEY = [Convert]::ToBase64String($key)
            $process = Start-Process @launch -FilePath $env:ComSpec -ArgumentList '/d /s /c ""Check JGTC Connection.cmd""' -RedirectStandardInput $inputFile
        } finally { $env:JGTC_SEED_CHECK_KEY = $previous }
    } else {
        # The interactive launcher requires a URL. Reopen its data with the same packaged runtime and no seed.
        $arguments = @('runtime\dist\scripts\testnet-node.js', '--seed-only', '--datadir', ('"{0}"' -f $dataDir),
            '--host', '127.0.0.1', '--port', '0', '--status-host', '127.0.0.1', '--status-port', '0')
        $process = Start-Process @launch -FilePath (Join-Path $app 'runtime\node.exe') -ArgumentList $arguments
    }
    try {
        $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
        $statusUrl = $null
        $lastBucket = -1
        $lastPeers = -1
        $connected = $false
        $status = $null
        while ([DateTime]::UtcNow -lt $deadline) {
            if ($process.HasExited) { throw "Observer exited during $Phase" }
            if (-not $statusUrl) {
                $line = Select-String -LiteralPath $outputFile -Pattern '^\[testnet\] status:\s+(http://127\.0\.0\.1:\d+/status)$' | Select-Object -First 1
                if ($line) {
                    $configured = Select-String -LiteralPath $outputFile -Pattern '^\[testnet\] seeds:\s+(.+)$' | Select-Object -First 1
                    if (-not $configured) { Start-Sleep -Milliseconds 200; continue }
                    $expected = if ($Online) { $seed } else { '' }
                    if (!(Test-ObserverSeed $configured.Matches[0].Groups[1].Value $expected $key)) { throw 'Unexpected seed configuration' }
                    $statusUrl = $line.Matches[0].Groups[1].Value
                }
            }
            if ($statusUrl) {
                $status = Read-ObserverSnapshot "status?checkpoint=$Height" 10
                $ready = Test-ObserverStatus $status $expectedPeers $Height $BlockHash
                $bucket = [Math]::Floor($status.height / 500)
                if ($bucket -ne $lastBucket -or $lastPeers -ne $status.peerCount) {
                    Write-Output "$Phase reached height $($status.height) with $($status.peerCount) peer(s)"
                    $lastBucket = $bucket
                    $lastPeers = $status.peerCount
                }
                if ($Online -and $status.verifiedOutboundPeerCount -gt 0) { $connected = $true }
                if ($Online -and !$connected -and $status.uptimeSec -ge 120) { break }
                if ($ready) {
                    if (Select-String -Quiet -LiteralPath (Join-Path $testRoot 'observer-errors.log') -Pattern 'Peer guard rejected') { throw 'Peer guard rejected the coordinated seed' }
                    Write-Output "$Phase confirmed checkpoint $Height $BlockHash with $expectedPeers configured seed(s) and $expectedPeers peer(s). Verified outbound handshakes $($status.verifiedOutboundPeerCount)."
                    return
                }
            }
            Start-Sleep -Seconds 2
        }
        if ($status) {
            Write-Output "$Phase stopped at height $($status.height) after $($status.uptimeSec)s. Outbound handshake observed: $connected"
            foreach ($reason in 'Peer guard rejected','incompatible network identity','block sync timed out','REJECTED:') {
                if (Select-String -LiteralPath $launch.RedirectStandardError -Pattern $reason -SimpleMatch -Quiet) {
                    Write-Output "Observer warning matched $reason"
                }
            }
        }
        if ($Online) { Write-SeedDiagnostic }
        throw "Timed out during $Phase"
    } finally {
        try {
            if (-not $process.HasExited) {
                $process.Kill($true)
                if (!$process.WaitForExit(5000)) { throw 'Could not stop the isolated observer' }
            }
        } finally { $process.Dispose() }
    }
}
try {
    Remove-Item Env:JGTC_TEST_SEED
    foreach ($item in $settings) { Remove-Item -LiteralPath "Env:$($item.Name)" }
    Expand-Archive -LiteralPath $Zip -DestinationPath $testRoot
    $app = Join-Path $testRoot 'JGTC Wallet'
    $env:LOCALAPPDATA = Join-Path $testRoot 'Local AppData'
    $dataDir = Join-Path $env:LOCALAPPDATA 'JunctionGenerator\observer'
    if (Test-Path -LiteralPath $dataDir) { throw 'Observer directory must start empty' }
    Test-Launch 'Fresh sync' $true 2100
    Test-Launch 'Offline restart' $false 180
    Test-Launch 'Reconnect' $true 180
    if ((Get-FileHash -LiteralPath $Zip -Algorithm SHA256).Hash -ne $digest) { throw 'ZIP changed during the test' }
} finally {
    foreach ($item in $settings) { Set-Item -LiteralPath "Env:$($item.Name)" -Value $item.Value }
    $env:JGTC_TEST_SEED = $seed
    $env:LOCALAPPDATA = $previousAppData
    $expectedParent = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
    $target = Get-Item -LiteralPath $testRoot -Force
    if ($target.Parent.FullName -eq $expectedParent -and $target.Name -match '^JGTC observer test [0-9a-f]{32}$' -and -not $target.Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)) {
        Remove-Item -Recurse -Force -LiteralPath $target.FullName
    }
}
