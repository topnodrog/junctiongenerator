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
function Test-Launch([string]$Phase, [bool]$Online, [int]$TimeoutSeconds) {
    $expectedPeers = [int]$Online
    $outputFile = Join-Path $testRoot 'observer.log'
    $launch = @{
        WorkingDirectory = $app; PassThru = $true; WindowStyle = 'Hidden'
        RedirectStandardOutput = $outputFile; RedirectStandardError = Join-Path $testRoot 'observer-errors.log'
    }
    if ($Online) {
        $inputFile = Join-Path $testRoot 'input.txt'
        Set-Content -LiteralPath $inputFile -Value $seed -Encoding ascii
        $process = Start-Process @launch -FilePath $env:ComSpec -ArgumentList '/d /s /c ""Check JGTC Connection.cmd""' -RedirectStandardInput $inputFile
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
        while ([DateTime]::UtcNow -lt $deadline) {
            if ($process.HasExited) { throw "Observer exited during $Phase" }
            if (-not $statusUrl) {
                $line = Select-String -LiteralPath $outputFile -Pattern '^\[testnet\] status:\s+(http://127\.0\.0\.1:\d+/status)$' | Select-Object -First 1
                if ($line) {
                    $configured = Select-String -LiteralPath $outputFile -Pattern '^\[testnet\] seeds:\s+(.+)$' | Select-Object -First 1
                    if (-not $configured) { Start-Sleep -Milliseconds 200; continue }
                    $expected = if ($Online) { $seed } else { '(none; standalone node)' }
                    if ($configured.Matches[0].Groups[1].Value -cne $expected) { throw 'Unexpected seed configuration' }
                    $statusUrl = $line.Matches[0].Groups[1].Value
                }
            }
            if ($statusUrl) {
                $status = Invoke-RestMethod -Uri $statusUrl -TimeoutSec 10 -MaximumRedirection 0
                if ($status.network -ne 'jgtc-testnet-v2' -or $status.peerCount -gt $expectedPeers) { throw 'Unexpected network or peer count' }
                if ($status.role -ne 'back-checker' -or $status.participating -ne $false -or $status.producer.enabled -ne $false -or $null -ne $status.address) { throw 'Unexpected observer role' }
                $bucket = [Math]::Floor($status.height / 500)
                if ($bucket -ne $lastBucket) {
                    Write-Output "$Phase reached height $($status.height)"
                    $lastBucket = $bucket
                }
                if ($status.height -ge $Height -and $status.peerCount -eq $expectedPeers) {
                    $explorer = Invoke-RestMethod -Uri ($statusUrl -replace '/status$', '/explorer') -TimeoutSec 15 -MaximumRedirection 0
                    if ($explorer.peerCount -ne $expectedPeers -or $explorer.issuance.supplyConserved -ne $true) { throw 'Peer or supply check failed' }
                    if (-not ($explorer.recentBlocks | Where-Object { $_.height -eq $Height -and $_.hash -eq $BlockHash })) { throw 'Checkpoint mismatch' }
                    if (Select-String -Quiet -LiteralPath (Join-Path $testRoot 'observer-errors.log') -Pattern 'Peer guard rejected') { throw 'Peer guard rejected the coordinated seed' }
                    Write-Output "$Phase confirmed checkpoint $Height $BlockHash with $expectedPeers configured seed(s) and $expectedPeers peer(s)."
                    return
                }
            }
            Start-Sleep -Seconds 2
        }
        throw "Timed out during $Phase"
    } finally {
        if (-not $process.HasExited) {
            & taskkill.exe /PID $process.Id /T /F | Out-Null
            if ($LASTEXITCODE -ne 0) { throw "Could not stop isolated observer process $($process.Id)" }
            $process.WaitForExit()
        }
        $process.Dispose()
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
