param([Parameter(Mandatory=$true)][string]$CandidateDirectory, [Parameter(Mandatory=$true)][string]$ExpectedCommit)
# A galeria DoD20 inteira contra UM artefato imutavel (dist + recibo copiados logo
# depois do build hermetico). Mesmo desenho de `ondas/wave5-run-functional.ps1`:
# identidade do artefato e das fontes conferida ANTES e DEPOIS, sondas em serie,
# Edge isolado por sonda, e nenhuma escrita fora desta pasta.
$ErrorActionPreference = 'Stop'
$repoDirectory = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../../../restaurant-os')).Path
$nodeExecutable = 'C:/Users/Luiz/.mawall-toolchain/node-v22.23.3-win-x64/node.exe'
$env:PATH = 'C:/Users/Luiz/.mawall-toolchain/node-v22.23.3-win-x64;' + $env:PATH
$env:CHROME_BIN = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
$env:MENU_PROBE_DIST_ROOT = Join-Path $CandidateDirectory 'dist'
$env:MENU_PROBE_RECEIPT_PATH = Join-Path $CandidateDirectory 'menu.json'
$env:CAP_POLICY_ISOLATED = '1'
$env:S1_CAPTURE_ONLY = '1'
foreach ($name in @('MENU_PROBE_SOURCE_ROOT','MENU_PROBE_SOURCE_URL','S1_PROBE_SCENARIO','S1_WELCOME_VARIANT','S1_WELCOME_NARROW','S2_PROBE_SCENARIO','S3A_PROBE_SCENARIO','S5_PROBE_SCENARIO','S3A_CHECKOUT_REFLOW_MATRIX','S3A_REFLOW_MATRIX','S3A_PROBE_REPORT','S3A_FRAME_DIAGNOSTIC','S3A_BUTTON_PRESENTATION','S3A_PROBE_DIRECT_FOCUS','S3A_PROBE_MOTION','ORDER_PROBE_NO_ITEMS')) { Remove-Item -LiteralPath "Env:$name" -ErrorAction SilentlyContinue }
$identityScript = Join-Path $PSScriptRoot '../ondas/wave5-artifact-identity.mjs'
& $nodeExecutable $identityScript $repoDirectory (Join-Path $PSScriptRoot 'galeria-artefato-antes.json') $ExpectedCommit $env:MENU_PROBE_DIST_ROOT $env:MENU_PROBE_RECEIPT_PATH
if ($LASTEXITCODE -ne 0) { throw 'Artefato nao confere antes do navegador' }
$rows = @()
foreach ($scriptName in @('galeria-S1','galeria-S2','galeria-S3a','galeria-pix','galeria-3ds','galeria-pedido','galeria-mesa','galeria-conta','galeria-mensagens')) {
  $logFile = Join-Path $PSScriptRoot "$scriptName.log"
  Write-Output "Comecando $scriptName em $ExpectedCommit"
  $ErrorActionPreference = 'Continue'
  & $nodeExecutable (Join-Path $PSScriptRoot "$scriptName.mjs") *> $logFile
  $resultCode = $LASTEXITCODE
  $ErrorActionPreference = 'Stop'
  $rows += @{ probe=$scriptName; exitCode=$resultCode; log="$scriptName.log" }
  Write-Output "Terminou $scriptName exit=$resultCode"
  if ($resultCode -ne 0) { Get-Content -LiteralPath $logFile -Tail 35; break }
}
& $nodeExecutable $identityScript $repoDirectory (Join-Path $PSScriptRoot 'galeria-artefato-depois.json') $ExpectedCommit $env:MENU_PROBE_DIST_ROOT $env:MENU_PROBE_RECEIPT_PATH
if ($LASTEXITCODE -ne 0) { throw 'Fontes ou artefato mudaram durante o navegador' }
$summary = (@{ sourceSha=$ExpectedCommit; snapshot=$CandidateDirectory; probes=$rows; fixtureWritesOnly=$true; finishedAt=(Get-Date).ToString('o') } | ConvertTo-Json -Depth 6) -replace "`r`n", "`n"
[IO.File]::WriteAllText((Join-Path $PSScriptRoot 'galeria-execucao.json'), $summary + "`n", (New-Object Text.UTF8Encoding $false))
if ($rows.Count -ne 9 -or @($rows | Where-Object { $_.exitCode -ne 0 }).Count -gt 0) { exit 1 }
