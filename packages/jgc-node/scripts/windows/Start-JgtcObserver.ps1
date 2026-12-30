[CmdletBinding()]
param([Parameter(Mandatory = $true)][string]$AppRoot)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath $AppRoot).Path
$entrypoint = Join-Path $root 'dist\scripts\testnet-node.js'
if (-not (Test-Path -LiteralPath $entrypoint -PathType Leaf)) {
    throw 'Extract the entire portable ZIP, or run npm.cmd ci and npm.cmd run build in the source checkout.'
}

$node = Join-Path $root 'node.exe'
if (-not (Test-Path -LiteralPath $node -PathType Leaf)) {
    $node = (Get-Command node.exe -CommandType Application).Source
}

Write-Host 'Check your JGTC connection without creating a wallet or sharing compute.'
$seed = if ([Console]::IsInputRedirected) {
    [Console]::ReadLine()
} else {
    $hidden = Read-Host 'Paste one testnet connection URL (wss://)' -AsSecureString
    [Net.NetworkCredential]::new('', $hidden).Password
}
if (!$seed -or $seed.Trim() -notmatch '^wss://[^,\s]+$') { throw 'Enter one secure testnet connection URL.' }

# Ignore settings inherited from a participant or seed setup.
Get-ChildItem Env:JGC_* | ForEach-Object { Remove-Item -LiteralPath "Env:$($_.Name)" }
$dataDir = Join-Path $env:LOCALAPPDATA 'JunctionGenerator\observer'
Write-Host 'Open the local status link below to check peer count and block height. Press Ctrl+C to stop.'
try {
    $env:JGC_SEEDS = $seed.Trim()
    & $node $entrypoint --seed-only --datadir $dataDir --host '127.0.0.1' --port 0 --status-host '127.0.0.1' --status-port 0
} finally { Remove-Item Env:JGC_SEEDS }
exit $LASTEXITCODE
