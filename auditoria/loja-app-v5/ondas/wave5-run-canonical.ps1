param([Parameter(Mandatory=$true)][string]$ExpectedCommit, [Parameter(Mandatory=$true)][string]$CandidateDirectory)
$ErrorActionPreference = 'Stop'
$repoDirectory = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../../../restaurant-os')).Path
$evidenceDirectory = $PSScriptRoot
$nodeExecutable = 'C:/Users/Luiz/.mawall-toolchain/node-v22.23.3-win-x64/node.exe'
$imageIdentifier = 'sha256:696139d57f5973820368050a004997a872050d743a1ebc864c39a5abc3c253a1'
$identityScript = Join-Path $PSScriptRoot 'wave5-artifact-identity.mjs'
$candidateDist = Join-Path $CandidateDirectory 'dist'
$candidateReceipt = Join-Path $CandidateDirectory 'menu.json'
& $nodeExecutable $identityScript $repoDirectory (Join-Path $evidenceDirectory 'wave5-linux-browser-artifact-before.json') $ExpectedCommit $candidateDist $candidateReceipt
if ($LASTEXITCODE -ne 0) { throw 'Canonical artifact verification failed before browser' }
$profileResults = @()
foreach ($profileName in @('default', 'conditional')) {
  $arguments = @('run', '--rm', '--shm-size=1g', '--mount', "type=bind,source=$repoDirectory,target=/repo,readonly", '--mount', "type=bind,source=$candidateDist,target=/repo/apps/menu/dist,readonly", '--mount', "type=bind,source=$candidateReceipt,target=/repo/.tmp/frontend-contracts/menu.json,readonly", '--mount', "type=bind,source=$evidenceDirectory,target=/evidence", '--workdir', '/repo', '--env', 'CHROME_BIN=/usr/bin/google-chrome', '--env', "BROWSER_QUALITY_SOURCE_SHA=$ExpectedCommit", $imageIdentifier, 'node', 'scripts/check-menu-browser-quality.mjs')
  if ($profileName -eq 'conditional') { $arguments += @('--include-conditional-online-payment', '--include-conditional-public-link') }
  $arguments += "--report=/evidence/wave5-menu-browser-linux-$profileName.json"
  try {
    $ErrorActionPreference = 'Continue'
    & docker @arguments 2>&1 | Tee-Object -FilePath (Join-Path $evidenceDirectory "wave5-menu-browser-linux-$profileName.log")
    $resultCode = $LASTEXITCODE
  } finally { $ErrorActionPreference = 'Stop' }
  $profileResults += @{ profile=$profileName; exitCode=$resultCode; report="wave5-menu-browser-linux-$profileName.json" }
}
& $nodeExecutable $identityScript $repoDirectory (Join-Path $evidenceDirectory 'wave5-linux-browser-artifact-after.json') $ExpectedCommit $candidateDist $candidateReceipt
if ($LASTEXITCODE -ne 0) { throw 'Canonical source/artifact changed during browser' }
@{ imageId=$imageIdentifier; sourceSha=$ExpectedCommit; profiles=$profileResults; baselineMutation=$false; repositoryMount='readonly'; distRebuild=$false } | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $evidenceDirectory 'wave5-menu-browser-linux-run.json') -Encoding utf8
if (@($profileResults | Where-Object { $_.exitCode -ne 0 }).Count -gt 0) { exit 1 }
