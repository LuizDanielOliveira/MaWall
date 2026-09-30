param([Parameter(Mandatory=$true)][string]$ExpectedCommit, [Parameter(Mandatory=$true)][string]$CandidateDirectory)
$ErrorActionPreference = 'Stop'
$repoDirectory = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../../../restaurant-os')).Path
$auditDirectory = $PSScriptRoot
$nodeExecutable = 'C:/Users/Luiz/.mawall-toolchain/node-v22.23.3-win-x64/node.exe'
$env:PATH = 'C:/Users/Luiz/.mawall-toolchain/node-v22.23.3-win-x64;' + $env:PATH
$env:CHROME_BIN = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
$identityScript = Join-Path $PSScriptRoot 'wave5-artifact-identity.mjs'
$candidateDist = Join-Path $CandidateDirectory 'dist'
$candidateReceipt = Join-Path $CandidateDirectory 'menu.json'
& $nodeExecutable $identityScript $repoDirectory (Join-Path $auditDirectory 'wave5-recovery-artifact-before.json') $ExpectedCommit $candidateDist $candidateReceipt
if ($LASTEXITCODE -ne 0) { throw 'Recovery artifact verification failed before browser' }
$liveDist = Join-Path $repoDirectory 'apps/menu/dist'
$liveReceipt = Join-Path $repoDirectory '.tmp/frontend-contracts/menu.json'
# The canonical runner itself copies this live distribution before opening Chromium.
# Require its exact hash/source to equal the immutable candidate before and after.
& $nodeExecutable $identityScript $repoDirectory (Join-Path $auditDirectory 'wave5-recovery-live-before.json') $ExpectedCommit $liveDist $liveReceipt
if ($LASTEXITCODE -ne 0) { throw 'Canonical live input verification failed' }
$candidateIdentity = Get-Content -LiteralPath (Join-Path $auditDirectory 'wave5-recovery-artifact-before.json') -Raw | ConvertFrom-Json
$liveIdentity = Get-Content -LiteralPath (Join-Path $auditDirectory 'wave5-recovery-live-before.json') -Raw | ConvertFrom-Json
if ($candidateIdentity.measuredArtifactHash -ne $liveIdentity.measuredArtifactHash -or $candidateIdentity.htmlSha256 -ne $liveIdentity.htmlSha256) { throw 'Canonical live input differs from immutable snapshot' }
Push-Location -LiteralPath $repoDirectory
try {
  & $nodeExecutable 'scripts/check-menu-payment-recovery.mjs' "--report=$(Join-Path $auditDirectory 'wave5-menu-payment-recovery-windows.json')" *> (Join-Path $auditDirectory 'wave5-menu-payment-recovery-windows.log')
  $resultCode = $LASTEXITCODE
} finally { Pop-Location }
& $nodeExecutable $identityScript $repoDirectory (Join-Path $auditDirectory 'wave5-recovery-live-after.json') $ExpectedCommit $liveDist $liveReceipt
if ($LASTEXITCODE -ne 0) { throw 'Canonical live input changed during browser' }
$liveAfter = Get-Content -LiteralPath (Join-Path $auditDirectory 'wave5-recovery-live-after.json') -Raw | ConvertFrom-Json
if ($candidateIdentity.measuredArtifactHash -ne $liveAfter.measuredArtifactHash -or $candidateIdentity.htmlSha256 -ne $liveAfter.htmlSha256) { throw 'Canonical live input drifted from immutable snapshot' }
& $nodeExecutable $identityScript $repoDirectory (Join-Path $auditDirectory 'wave5-recovery-artifact-after.json') $ExpectedCommit $candidateDist $candidateReceipt
if ($LASTEXITCODE -ne 0) { throw 'Recovery artifact changed during browser' }
@{ platform='Windows'; browser='Microsoft Edge'; node='22.23.3'; git='Real git rev-parse HEAD'; canonical='scripts/check-menu-payment-recovery.mjs'; input='Canonical runner copied live dist with before/after hashes equal to immutable candidate'; linuxAttempt='Not executed: fixed Linux image had no git; aborted before opening browser, no shim used'; exitCode=$resultCode } | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $auditDirectory 'wave5-recovery-environment.json') -Encoding utf8
exit $resultCode
