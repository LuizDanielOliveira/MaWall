# Captura do pacote de revisao das 25 regressoes (R4, agente do painel).
# Roda a COPIA de scratch do portao (nao grava baseline), claro e escuro,
# so nas rotas e tamanhos das regressoes, guardando capturas e contratos.
$ErrorActionPreference = 'Continue'
$env:Path = 'C:\Users\Luiz\.mawall-toolchain\node-v22.23.3-win-x64;' + $env:Path
$s = 'C:\Users\Luiz\AppData\Local\Temp\claude\C--Users-Luiz-Documents-GitHub-MaWall\3af1ba94-91c0-454b-8072-d8dffe519426\scratchpad\r4-admin'
$lock = "$s\..\r3-browser.lock"
if (Test-Path $lock) { Get-Content $lock; 'BUSY'; exit 3 }
Set-Content -Path $lock -Value ("r4-admin (agente do painel): capturas das 25 regressoes (claro e escuro)`n" + (Get-Date -Format o)) -Encoding ascii
Set-Location 'C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os'
$env:R4_STATE_SHOTS = 'aviso-celular-passa,aviso-celular-cabe,banner-celular,clube-banner,aviso-celular-inicio,cupons-desligados,pix,story-celular'
$runs = @(
  @{ name = 'light-a'; args = @('--route=/app/settings', '--route=/app/settings/subscription', '--route=/app/delivery') },
  @{ name = 'light-b'; args = @('--route=/app/alerts', '--route=/app/bar', '--route=/app/floor', '--route=/app/kitchen', '--route=/app/overview', '--viewport=short') },
  @{ name = 'dark-a'; args = @('--theme=dark', '--route=/app/settings', '--route=/app/settings/subscription', '--route=/app/delivery') },
  @{ name = 'dark-b'; args = @('--theme=dark', '--route=/app/alerts', '--route=/app/bar', '--route=/app/floor', '--route=/app/kitchen', '--route=/app/overview', '--viewport=short') }
)
try {
  foreach ($run in $runs) {
    Set-Content -Path $lock -Value ("r4-admin (agente do painel): capturas das 25 regressoes, " + $run.name + "`n" + (Get-Date -Format o)) -Encoding ascii
    $env:R4_DUMP = "$s\review\dump-$($run.name).json"
    $env:R4_SHOTS = "$s\review\shots-$($run.name)"
    New-Item -ItemType Directory -Force -Path "$s\review" | Out-Null
    $start = Get-Date
    & node "$s\r4-gate-copy.mjs" @($run.args) *>&1 | Out-File -FilePath "$s\review\run-$($run.name).txt" -Encoding utf8
    "$($run.name) exit=$LASTEXITCODE $([int]((Get-Date) - $start).TotalSeconds)s"
  }
} finally {
  Remove-Item $lock -ErrorAction SilentlyContinue
}
