param([Parameter(Mandatory=$true)][string]$Script, [string]$CandidateDirectory = 'C:\Users\Luiz\AppData\Local\Temp\claude\C--Users-Luiz-Documents-GitHub-MaWall\3af1ba94-91c0-454b-8072-d8dffe519426\scratchpad\galeria-candidate-c5dbbc63')
# Roda UMA sonda da galeria contra o artefato imutavel (dist + recibo copiados
# logo depois do build hermetico). Mesmo ambiente de `ondas/wave5-run-functional.ps1`.
$ErrorActionPreference = 'Stop'
$env:Path = 'C:\Users\Luiz\.mawall-toolchain\node-v22.23.3-win-x64;' + $env:Path
$env:CHROME_BIN = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
$env:MENU_PROBE_DIST_ROOT = Join-Path $CandidateDirectory 'dist'
$env:MENU_PROBE_RECEIPT_PATH = Join-Path $CandidateDirectory 'menu.json'
$env:CAP_POLICY_ISOLATED = '1'
$env:S1_CAPTURE_ONLY = '1'
foreach ($name in @('MENU_PROBE_SOURCE_ROOT','MENU_PROBE_SOURCE_URL','S2_PROBE_SCENARIO','S3A_PROBE_SCENARIO','S5_PROBE_SCENARIO','S3A_CHECKOUT_REFLOW_MATRIX','S3A_REFLOW_MATRIX','S3A_PROBE_REPORT','S3A_FRAME_DIAGNOSTIC','S3A_BUTTON_PRESENTATION','S3A_PROBE_DIRECT_FOCUS')) { Remove-Item -LiteralPath "Env:$name" -ErrorAction SilentlyContinue }
Set-Location -LiteralPath $PSScriptRoot
$log = [IO.Path]::ChangeExtension($Script, '.log')
$ErrorActionPreference = 'Continue'
& node $Script *> $log
$code = $LASTEXITCODE
"exit=$code"
Get-Content -LiteralPath $log -Tail 30
exit $code
