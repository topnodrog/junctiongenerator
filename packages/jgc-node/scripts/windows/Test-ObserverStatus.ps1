# Exercise the check used by the ZIP test without launching anything or loading a seed.
$ErrorActionPreference = 'Stop'
$source = Join-Path $PSScriptRoot 'Test-JgtcObserverCandidate.ps1'
$tokens = $errors = $null
$ast = [Management.Automation.Language.Parser]::ParseFile($source, [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw 'Invalid observer script' }
$check = $ast.Find({ param($n)
    $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Test-ObserverStatus'
}, $true)
if (!$check) { throw 'Missing observer check' }
. ([scriptblock]::Create($check.Extent.Text))
$state = [pscustomobject]@{
    network = 'jgtc-testnet-v2'; role = 'back-checker'; address = $null
    running = $true; participating = $false; producer = @{ enabled = $false }
    height = 4368; uptimeSec = 10; peerCount = 1; verifiedOutboundPeerCount = 0
}
function Assert-Rejected($Value, [int]$Peers) {
    try { $null = Test-ObserverStatus $Value $Peers } catch { return }
    throw 'Invalid evidence accepted'
}
if (Test-ObserverStatus $state 1) { throw 'Open socket passed without a handshake' }
Assert-Rejected $state 0
$state.verifiedOutboundPeerCount = 1
if (!(Test-ObserverStatus $state 1)) { throw 'Verified reconnect did not pass' }
$state.peerCount = 0
Assert-Rejected $state 1
$state.verifiedOutboundPeerCount = 0
if (!(Test-ObserverStatus $state 0)) { throw 'Offline restart did not pass' }
if (Test-ObserverStatus $state 1) { throw 'Offline checkpoint passed as an online phase' }
foreach ($invalid in @(-1, '0', $false, 0.5, $null)) {
    $state.verifiedOutboundPeerCount = $invalid
    Assert-Rejected $state 0
}
$state.PSObject.Properties.Remove('verifiedOutboundPeerCount')
Assert-Rejected $state 0
Assert-Rejected $state 1
Write-Output 'Observer handshake and offline status checks passed.'
