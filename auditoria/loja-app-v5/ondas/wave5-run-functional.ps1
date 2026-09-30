param([Parameter(Mandatory=$true)][string]$CandidateDirectory, [Parameter(Mandatory=$true)][string]$ExpectedCommit)
$ErrorActionPreference = 'Stop'
$repoDirectory = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../../../restaurant-os')).Path
$auditDirectory = $PSScriptRoot
$nodeExecutable = 'C:/Users/Luiz/.mawall-toolchain/node-v22.23.3-win-x64/node.exe'
$env:PATH = 'C:/Users/Luiz/.mawall-toolchain/node-v22.23.3-win-x64;' + $env:PATH
$env:CHROME_BIN = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
$env:MENU_PROBE_DIST_ROOT = Join-Path $CandidateDirectory 'dist'
$env:MENU_PROBE_RECEIPT_PATH = Join-Path $CandidateDirectory 'menu.json'
$env:S3A_PROBE_DIRECT_FOCUS = '1'
$env:S3A_PROBE_MOTION = 'normal'
$env:CAP_POLICY_ISOLATED = '1'
foreach ($name in @('MENU_PROBE_SOURCE_ROOT','MENU_PROBE_SOURCE_URL','S2_PROBE_SCENARIO','S3A_PROBE_SCENARIO','S5_PROBE_SCENARIO','S3A_CHECKOUT_REFLOW_MATRIX','S3A_REFLOW_MATRIX','S3A_PROBE_REPORT','S3A_FRAME_DIAGNOSTIC','S3A_BUTTON_PRESENTATION')) { Remove-Item -LiteralPath "Env:$name" -ErrorAction SilentlyContinue }
$identityScript = Join-Path $PSScriptRoot 'wave5-artifact-identity.mjs'
& $nodeExecutable $identityScript $repoDirectory (Join-Path $auditDirectory 'wave5-functional-artifact-before.json') $ExpectedCommit $env:MENU_PROBE_DIST_ROOT $env:MENU_PROBE_RECEIPT_PATH
if ($LASTEXITCODE -ne 0) { throw 'Functional snapshot verification failed before browser' }
$rows = @()
foreach ($scriptName in @('wave2-S2-probe','wave2-S3a-probe','wave2-S5-probe','wave2-captcha-App-browser-probe','wave2-S3a-3ds-probe')) {
  $logFile = Join-Path $auditDirectory "$scriptName-final.log"
  Write-Output "Starting $scriptName on immutable $ExpectedCommit"
  & $nodeExecutable (Join-Path $auditDirectory "$scriptName.mjs") *> $logFile
  $resultCode = $LASTEXITCODE
  $rows += @{ probe=$scriptName; exitCode=$resultCode; log="$scriptName-final.log" }
  Write-Output "Finished $scriptName exit=$resultCode"
  if ($resultCode -ne 0) { Get-Content -LiteralPath $logFile -Tail 35; break }
}
& $nodeExecutable $identityScript $repoDirectory (Join-Path $auditDirectory 'wave5-functional-artifact-after.json') $ExpectedCommit $env:MENU_PROBE_DIST_ROOT $env:MENU_PROBE_RECEIPT_PATH
if ($LASTEXITCODE -ne 0) { throw 'Functional source/snapshot changed during browser' }
@{ sourceSha=$ExpectedCommit; snapshot=$CandidateDirectory; probes=$rows; fixtureWritesOnly=$true } | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $auditDirectory 'wave5-functional-run.json') -Encoding utf8
if ($rows.Count -ne 5 -or @($rows | Where-Object { $_.exitCode -ne 0 }).Count -gt 0) { exit 1 }
