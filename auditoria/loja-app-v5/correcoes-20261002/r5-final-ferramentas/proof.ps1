param([string[]]$Only = @(), [string]$Prefix = 'r5-final')
# Prova final do fixer da R5 (04/10/2026), depois das correcoes das revisoes de
# pagamento e de UX. Mesmo desenho da prova do integrador
# (`r5-gate-ferramentas/proof.ps1`): cada passo grava o recibo em
# auditoria/loja-app-v5/correcoes-20261002/<Prefix>-<id>.txt pelo `cmd /c`
# (saida crua do processo: sem BOM, sem o embrulho NativeCommandError do
# PowerShell 5.1). O renovador (`lock-refresher.sh`) reescreve a hora do
# semaforo (r3-browser.lock) a cada 2 min com o passo atual.
# A mais que a do integrador: a sonda de UX da revisao (`sonda-ux.mjs`, a
# mesma, com outra pasta de saida) no build que o gate:local deixa.
# A menos: a aba Loja publica no conteiner (o fixer nao mexeu em apps/web
# fora do pino de um teste; o painel inteiro claro e escuro continua aqui).
$ErrorActionPreference = 'Continue'
$env:Path = 'C:\Users\Luiz\.mawall-toolchain\node-v22.23.3-win-x64;' + $env:Path
$env:DATABASE_URL = 'postgresql://restaurant:restaurant@127.0.0.1:5432/restaurant_os'
$env:TEST_DATABASE_URL = 'postgresql://restaurant:restaurant@127.0.0.1:5432/restaurant_os'
$env:REDIS_URL = 'redis://127.0.0.1:6379'
$env:WORKFLOW_LINT_DOCKER = '1'
$S = 'C:\Users\Luiz\AppData\Local\Temp\claude\C--Users-Luiz-Documents-GitHub-MaWall\3af1ba94-91c0-454b-8072-d8dffe519426\scratchpad'
$out = 'C:\Users\Luiz\Documents\GitHub\MaWall\auditoria\loja-app-v5\correcoes-20261002'
$tools = "$out\r5-final-ferramentas"
Set-Location 'C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os'
$runs = @(
  @{ id = 'gate-local'; cmd = 'pnpm gate:local -- --required' },
  @{ id = 'menu-browser-beta'; cmd = "node scripts/check-menu-browser-quality.mjs --report=$out\$Prefix-menu-browser-beta.json" },
  @{ id = 'menu-browser-online'; cmd = "node scripts/check-menu-browser-quality.mjs --include-conditional-online-payment --report=$out\$Prefix-menu-browser-online.json" },
  @{ id = 'menu-browser-public-link'; cmd = "node scripts/check-menu-browser-quality.mjs --include-conditional-public-link --report=$out\$Prefix-menu-browser-public-link.json" },
  @{ id = 'menu-message-states'; cmd = "node scripts/check-menu-browser-quality.mjs --only-message-states --message-shots=$out\$Prefix-shots\mensagens --report=$out\$Prefix-menu-message-states.json" },
  @{ id = 'menu-payment-recovery'; cmd = "node scripts/check-menu-payment-recovery.mjs --report=$out\$Prefix-menu-payment-recovery.json" },
  @{ id = 'menu-coupon-journey'; cmd = "node scripts/check-menu-coupon-journey.mjs --report=$out\$Prefix-menu-coupon-journey.json" },
  @{ id = 'menu-deploy-recovery'; cmd = "node scripts/check-menu-deploy-recovery.mjs --report=$out\$Prefix-menu-deploy-recovery.json" },
  @{ id = 'payment-rail-freeze'; cmd = 'node --test apps/menu/payment-rail-freeze.test.mjs' },
  @{ id = 'synthetic-monitor'; cmd = 'node --test services/synthetic-monitor/test/synthetic-monitor.test.mjs' },
  @{ id = 'ux-probe'; cmd = "node $tools\sonda-ux.mjs --out=$out\$Prefix-ux" },
  @{ id = 'web-browser-light'; cmd = "node $tools\run-container.mjs $out\$Prefix-web-browser-light.txt" ; selfReceipt = $true },
  @{ id = 'web-browser-dark'; cmd = "node $tools\run-container.mjs $out\$Prefix-web-browser-dark.txt --theme=dark" ; selfReceipt = $true }
)
New-Item -ItemType Directory -Force "$S\r5-final" | Out-Null
foreach ($run in $runs) {
  if ($Only.Count -gt 0 -and -not ($Only -contains $run.id)) { continue }
  "$($run.id)" | Out-File -FilePath "$S\r5-final\current-step.txt" -Encoding ascii
  "r5-final (fixer R5) $(Get-Date -Format s) $($run.id)" | Out-File -FilePath "$S\r3-browser.lock" -Encoding ascii
  $receipt = Join-Path $out ("$Prefix-" + $run.id + ".txt")
  $start = Get-Date -Format 's'
  "== $($run.id) start $start" | Out-File -FilePath "$S\r5-final\progress.log" -Encoding ascii -Append
  if ($run.selfReceipt) {
    cmd /c "$($run.cmd) > $S\r5-final\$($run.id).console.txt 2>&1"
  } else {
    cmd /c "$($run.cmd) > $receipt 2>&1"
  }
  $code = $LASTEXITCODE
  $end = Get-Date -Format 's'
  if (-not $run.selfReceipt) { [IO.File]::AppendAllText($receipt, "`n$($run.id) exit=$code start=$start end=$end`n") }
  "== $($run.id) exit=$code end $end" | Out-File -FilePath "$S\r5-final\progress.log" -Encoding ascii -Append
}
"done" | Out-File -FilePath "$S\r5-final\current-step.txt" -Encoding ascii
