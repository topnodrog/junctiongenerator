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
if ((Get-FileHash -LiteralPath $Zip -Algorithm SHA256).Hash -ne $Sha256) { throw 'Archive digest mismatch' }
$testRoot = Join-Path ([IO.Path]::GetTempPath()) ('JGTC observer test ' + [guid]::NewGuid().ToString('N'))
$previousAppData = $env:LOCALAPPDATA
$null = New-Item -ItemType Directory -Path $testRoot
function Test-Launch([string]$Phase, [string]$Url, [int]$ExpectedPeers, [int]$TimeoutSeconds) {
    $inputFile = Join-Path $testRoot 'input.txt'
    $outputFile = Join-Path $testRoot 'observer.log'
    Set-Content -LiteralPath $inputFile -Value $Url -Encoding ascii
    $process = Start-Process -FilePath $env:ComSpec -ArgumentList '/d /s /c ""Check JGTC Connection.cmd""' -WorkingDirectory $app -PassThru -WindowStyle Hidden -RedirectStandardInput $inputFile -RedirectStandardOutput $outputFile -RedirectStandardError (Join-Path $testRoot 'observer-errors.log')
    try {
        $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
        $statusUrl = $null
        $lastBucket = -1
        while ([DateTime]::UtcNow -lt $deadline) {
            if ($process.HasExited) { throw "Observer exited during $Phase" }
            if (-not $statusUrl) {
                $line = Select-String -LiteralPath $outputFile -Pattern '^\[testnet\] status:\s+(http://127\.0\.0\.1:\d+/status)$' | Select-Object -First 1
                if ($line) { $statusUrl = $line.Matches[0].Groups[1].Value }
            }
            if ($statusUrl) {
                $status = Invoke-RestMethod -Uri $statusUrl -TimeoutSec 10
                if ($status.role -ne 'back-checker' -or $status.participating -ne $false -or $status.producer.enabled -ne $false -or $null -ne $status.address) { throw 'Unexpected observer role' }
                $bucket = [Math]::Floor($status.height / 500)
                if ($bucket -ne $lastBucket) {
                    Write-Output "$Phase reached height $($status.height)"
                    $lastBucket = $bucket
                }
                if ($status.height -ge $Height -and $status.peerCount -eq $ExpectedPeers) {
                    $explorer = Invoke-RestMethod -Uri ($statusUrl -replace '/status$', '/explorer') -TimeoutSec 15
                    if (-not ($explorer.recentBlocks | Where-Object { $_.height -eq $Height -and $_.hash -eq $BlockHash })) { throw 'Checkpoint mismatch' }
                    if (Select-String -Quiet -LiteralPath (Join-Path $testRoot 'observer-errors.log') -Pattern 'Peer guard rejected') { throw 'Peer guard rejected the coordinated seed' }
                    Write-Output "$Phase confirmed checkpoint $Height $BlockHash with $ExpectedPeers peer(s)."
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
    Expand-Archive -LiteralPath $Zip -DestinationPath $testRoot
    $app = Join-Path $testRoot 'JGTC Wallet'
    $env:LOCALAPPDATA = Join-Path $testRoot 'Local AppData'
    Test-Launch 'Fresh sync' $env:JGTC_TEST_SEED 1 2100
    Test-Launch 'Offline restart' 'wss://127.0.0.1:1' 0 180
    Test-Launch 'Reconnect' $env:JGTC_TEST_SEED 1 180
} finally {
    $env:LOCALAPPDATA = $previousAppData
    $expectedParent = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
    $target = Get-Item -LiteralPath $testRoot -Force
    if ($target.Parent.FullName -eq $expectedParent -and $target.Name -match '^JGTC observer test [0-9a-f]{32}$' -and -not $target.Attributes.HasFlag([IO.FileAttributes]::ReparsePoint)) {
        Remove-Item -Recurse -Force -LiteralPath $target.FullName
    }
}
