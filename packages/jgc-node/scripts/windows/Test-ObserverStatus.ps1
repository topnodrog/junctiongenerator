# Exercise the check used by the ZIP test without launching anything or loading a seed.
$ErrorActionPreference = 'Stop'
$source = Join-Path $PSScriptRoot 'Test-JgtcObserverCandidate.ps1'
$tokens = $errors = $null
$ast = [Management.Automation.Language.Parser]::ParseFile($source, [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw 'Invalid observer script' }
foreach ($name in 'Test-ObserverStatus', 'Test-ObserverSeed') {
    $check = $ast.Find({ param($n)
        $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name
    }, $true)
    if (!$check) { throw 'Missing observer check' }
    . ([scriptblock]::Create($check.Extent.Text))
}
$seed = 'wss://example.invalid/one'
$key = [byte[]](0..31)
Push-Location (Join-Path $PSScriptRoot '../..')
try {
    $reported = node --input-type=module -e "import {seedSummary} from './dist/config/testnet-options.js'; console.log(seedSummary([process.argv[1]], process.argv[2]))" $seed ([Convert]::ToBase64String($key))
    if ($LASTEXITCODE -or $reported -cnotmatch '^check [a-f0-9]{64}$' -or !(Test-ObserverSeed $reported $seed $key)) {
        throw 'Seed check did not match the built node'
    }
} finally { Pop-Location }
if (!(Test-ObserverSeed $seed $seed $key) -or !(Test-ObserverSeed '(none; standalone node)' '' $null)) {
    throw 'Legacy or offline seed check failed'
}
if ((Test-ObserverSeed $reported "$seed/other" $key) -or (Test-ObserverSeed $reported $seed ([byte[]](1..32))) -or
    (Test-ObserverSeed $reported '' $key) -or (Test-ObserverSeed '1 configured' $seed $key) -or
    (Test-ObserverSeed '(none; standalone node)' $seed $key)) { throw 'Unexpected seed passed' }
$height = 4368
$hash = 'a' * 64
$state = [pscustomobject]@{
    checkpoint = @{ height = $height; hash = $hash; supplyConserved = $true }
    network = 'jgtc-testnet-v2'; role = 'back-checker'; address = $null
    running = $true; participating = $false; producer = @{ enabled = $false }
    height = $height; uptimeSec = 10; peerCount = 1; verifiedOutboundPeerCount = 0
}
function Assert-Rejected($Value, [int]$Peers) {
    try { $null = Test-ObserverStatus $Value $Peers $height $hash } catch { return }
    throw 'Invalid evidence accepted'
}
if (Test-ObserverStatus $state 1 $height $hash) { throw 'Open socket passed without a handshake' }
Assert-Rejected $state 0
$state.verifiedOutboundPeerCount = 1
if (!(Test-ObserverStatus $state 1 $height $hash)) { throw 'Verified reconnect did not pass' }
$state.checkpoint.hash = 'b' * 64
Assert-Rejected $state 1
$state.checkpoint.hash = $hash
$state.checkpoint.supplyConserved = $false
Assert-Rejected $state 1
$state.checkpoint.supplyConserved = $true
$state.verifiedOutboundPeerCount = 0
if (Test-ObserverStatus $state 1 $height $hash) { throw 'Replacement socket reused prior verification' }
$state.verifiedOutboundPeerCount = 1
$state.peerCount = 0
Assert-Rejected $state 1
$state.verifiedOutboundPeerCount = 0
if (!(Test-ObserverStatus $state 0 $height $hash)) { throw 'Offline restart did not pass' }
if (Test-ObserverStatus $state 1 $height $hash) { throw 'Offline checkpoint passed as an online phase' }
foreach ($invalid in @(-1, '0', $false, 0.5, $null)) {
    $state.verifiedOutboundPeerCount = $invalid
    Assert-Rejected $state 0
}
$state.PSObject.Properties.Remove('verifiedOutboundPeerCount')
Assert-Rejected $state 0
Assert-Rejected $state 1
Write-Output 'Observer handshake and offline status checks passed.'
