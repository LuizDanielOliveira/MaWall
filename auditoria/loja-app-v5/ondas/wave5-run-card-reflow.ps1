param([Parameter(Mandatory=$true)][string]$ExpectedCommit, [Parameter(Mandatory=$true)][string]$CandidateDirectory)
$ErrorActionPreference = 'Stop'
$repoDirectory = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../../../restaurant-os')).Path
$nodeExecutable = 'C:/Users/Luiz/.mawall-toolchain/node-v22.23.3-win-x64/node.exe'
$env:PATH = 'C:/Users/Luiz/.mawall-toolchain/node-v22.23.3-win-x64;' + $env:PATH
$env:CHROME_BIN = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
$env:MENU_PROBE_DIST_ROOT = Join-Path $CandidateDirectory 'dist'
$env:MENU_PROBE_RECEIPT_PATH = Join-Path $CandidateDirectory 'menu.json'
$env:S3A_REFLOW_MATRIX = '1'
$env:S3A_PROBE_DIRECT_FOCUS = '1'
$env:S3A_PROBE_MOTION = 'normal'
$env:S3A_PROBE_REPORT = './wave5-card-reflow-built-final.json'
foreach ($name in @('MENU_PROBE_SOURCE_ROOT','MENU_PROBE_SOURCE_URL','S3A_PROBE_SCENARIO','S3A_CHECKOUT_REFLOW_MATRIX','S3A_FRAME_DIAGNOSTIC','S3A_BUTTON_PRESENTATION')) { Remove-Item -LiteralPath "Env:$name" -ErrorAction SilentlyContinue }
$identityScript = Join-Path $PSScriptRoot 'wave5-artifact-identity.mjs'
& $nodeExecutable $identityScript $repoDirectory (Join-Path $PSScriptRoot 'wave5-card-artifact-before.json') $ExpectedCommit $env:MENU_PROBE_DIST_ROOT $env:MENU_PROBE_RECEIPT_PATH
if ($LASTEXITCODE -ne 0) { throw 'Card artifact verification failed before browser' }
Push-Location -LiteralPath $repoDirectory
try {
  & $nodeExecutable (Join-Path $PSScriptRoot 'wave2-S3a-probe.mjs') *> (Join-Path $PSScriptRoot 'wave5-card-reflow-built-final.log')
  $resultCode = $LASTEXITCODE
} finally { Pop-Location }
& $nodeExecutable $identityScript $repoDirectory (Join-Path $PSScriptRoot 'wave5-card-artifact-after.json') $ExpectedCommit $env:MENU_PROBE_DIST_ROOT $env:MENU_PROBE_RECEIPT_PATH
if ($LASTEXITCODE -ne 0) { throw 'Card source/artifact changed during browser' }
exit $resultCode
