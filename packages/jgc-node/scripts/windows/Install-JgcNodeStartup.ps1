[CmdletBinding()]
param(
  [string]$NodePath,
  [switch]$NoStart,
  [switch]$AtStartup,
  [string[]]$Seeds = @()
)

$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "JgcNode.Common.ps1")

if (!$Seeds.Count -and $env:JGC_SEEDS) {
  $Seeds = @($env:JGC_SEEDS.Split(",") | ForEach-Object { $_.Trim() } | Where-Object { $_ })
}
if (!$Seeds.Count -or $Seeds.Count -gt 32) {
  throw "Supply 1 to 32 operator seed URLs with -Seeds or the comma-separated JGC_SEEDS environment variable."
}
$seen = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
$seedArguments = foreach ($seed in $Seeds) {
  $uri = $null
  if ($seed -match '[\s"\\]' -or ![Uri]::TryCreate($seed, [UriKind]::Absolute, [ref]$uri) -or
      $uri.Scheme -ne "wss" -or !$uri.Host -or $uri.UserInfo -or $uri.Query -or $uri.Fragment -or !$seen.Add($seed)) {
    throw "Supply distinct wss:// seed URLs without credentials, whitespace, query strings or fragments."
  }
  "--seed"
  $seed
}

$packageRoot = Get-JgcNodePackageRoot
$node = Get-JgcNodeExecutable -NodePath $NodePath
$powershellPath = Get-JgcNodePowerShell
$npmPath = Join-Path (Split-Path -Parent $node.Path) "npm.cmd"
if (-not (Test-Path -LiteralPath $npmPath)) {
  throw "npm.cmd was not found next to $($node.Path)"
}

Write-Output "Building JGC Node with Node.js $($node.Version)..."
Push-Location $packageRoot
try {
  & $npmPath run build
  if ($LASTEXITCODE -ne 0) {
    throw "JGC Node build failed with exit code $LASTEXITCODE"
  }
} finally {
  Pop-Location
}

$existingTask = Get-ScheduledTask -TaskName $script:JgcNodeTaskName -ErrorAction SilentlyContinue
$existingActivityTask = Get-ScheduledTask -TaskName $script:JgcNodeActivityTaskName -ErrorAction SilentlyContinue
if ($existingTask -and $existingTask.State -eq "Running") {
  Stop-ScheduledTask -TaskName $script:JgcNodeTaskName
  foreach ($attempt in 1..20) {
    Start-Sleep -Milliseconds 500
    if (-not (Get-JgcNodeStatus)) { break }
  }
}
if ($existingActivityTask -and $existingActivityTask.State -eq "Running") {
  Stop-ScheduledTask -TaskName $script:JgcNodeActivityTaskName
  Start-Sleep -Milliseconds 500
}

$existingStatus = Get-JgcNodeStatus
if ($existingStatus -and $existingStatus.running) {
  throw "A JGC Node is already using port 7777. Stop it before installing automatic startup."
}

$account = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$arguments = (@("dist/scripts/testnet-node.js", "--participate") + $seedArguments) -join " "

$action = New-ScheduledTaskAction -Execute $node.Path -Argument $arguments -WorkingDirectory $packageRoot
$activityScript = Join-Path $PSScriptRoot "Show-JgcNodeActivity.ps1"
if (-not (Test-Path -LiteralPath $activityScript)) {
  throw "The JGC Node activity script was not found at $activityScript"
}
$activityArguments = "-NoProfile -ExecutionPolicy Bypass -File `"$activityScript`""
$activityAction = New-ScheduledTaskAction -Execute $powershellPath -Argument $activityArguments -WorkingDirectory $packageRoot
$trigger = if ($AtStartup) { New-ScheduledTaskTrigger -AtStartup } else { New-ScheduledTaskTrigger -AtLogOn -User $account }
$principal = New-ScheduledTaskPrincipal -UserId $account -LogonType $(if ($AtStartup) { 'S4U' } else { 'Interactive' }) -RunLevel Limited
# Activity is intentionally interactive: an AtStartup task can run before a
# desktop session exists, so the visible activity window starts at sign-in.
$activityTrigger = New-ScheduledTaskTrigger -AtLogOn -User $account
$activityPrincipal = New-ScheduledTaskPrincipal -UserId $account -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -StartWhenAvailable `
  -RestartCount 3 `
  -RestartInterval (New-TimeSpan -Minutes 1) `
  -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -MultipleInstances IgnoreNew

$task = New-ScheduledTask -Action $action -Trigger $trigger -Principal $principal -Settings $settings `
  -Description $(if ($AtStartup) { "Runs the outbound-only JGTC participant node when Windows starts." } else { "Runs the outbound-only JGTC participant node after Windows sign-in." })
$activityTask = New-ScheduledTask -Action $activityAction -Trigger $activityTrigger -Principal $activityPrincipal -Settings $settings `
  -Description "Shows live local JGTC participant activity after Windows sign-in."

if ($existingTask) {
  Unregister-ScheduledTask -TaskName $script:JgcNodeTaskName -Confirm:$false
}
if ($existingActivityTask) {
  Unregister-ScheduledTask -TaskName $script:JgcNodeActivityTaskName -Confirm:$false
}
Register-ScheduledTask -TaskName $script:JgcNodeTaskName -InputObject $task | Out-Null
Grant-JgcNodeTaskControl -TaskName $script:JgcNodeTaskName -Account $account
Register-ScheduledTask -TaskName $script:JgcNodeActivityTaskName -InputObject $activityTask | Out-Null
Grant-JgcNodeTaskControl -TaskName $script:JgcNodeActivityTaskName -Account $account

$localAppData = [Environment]::GetFolderPath("LocalApplicationData")
$controlDirectory = Join-Path $localAppData "JunctionGenerator"
$iconPath = Join-Path $controlDirectory "jgc-node.ico"
New-JgcNodeIcon -Path $iconPath

$desktop = [Environment]::GetFolderPath("Desktop")
$shortcutPath = Join-Path $desktop $script:JgcNodeShortcutName
$shortcutTarget = $powershellPath
$toggleScript = Join-Path $PSScriptRoot "Toggle-JgcNode.ps1"
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($shortcutPath)
$shortcut.TargetPath = $shortcutTarget
$shortcut.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$toggleScript`""
$shortcut.WorkingDirectory = $packageRoot
$shortcut.IconLocation = "$iconPath,0"
$shortcut.Description = "Turn the JGTC validator node on or off"
$shortcut.Save()

if (-not $NoStart) {
  Start-ScheduledTask -TaskName $script:JgcNodeTaskName
  $status = $null
  foreach ($attempt in 1..30) {
    Start-Sleep -Seconds 1
    $status = Get-JgcNodeStatus
    if ($status -and $status.running) { break }
  }
  if (-not $status -or -not $status.running) {
    throw "The scheduled task was installed, but the JGC Node status endpoint did not become ready."
  }
  Start-ScheduledTask -TaskName $script:JgcNodeActivityTaskName
  Write-Output "JGC Node is running on $($status.network) at height $($status.height)."
}

Write-Output "Automatic startup task installed: $($script:JgcNodeTaskName)"
Write-Output "Activity window task installed: $($script:JgcNodeActivityTaskName)"
Write-Output "Desktop switch installed: $shortcutPath"
Write-Output "Runtime: $($node.Path) ($($node.Version))"
