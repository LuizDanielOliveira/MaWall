$ErrorActionPreference = 'Stop'
$sp = 'C:\Users\Luiz\AppData\Local\Temp\claude\C--Users-Luiz-Documents-GitHub-MaWall\3af1ba94-91c0-454b-8072-d8dffe519426\scratchpad'
$lock = Join-Path $sp 'r3-browser.lock'
$out = Join-Path $sp 'fechamento-0310\gate-local-c5dbbc63.txt'
$err = Join-Path $sp 'fechamento-0310\gate-local-c5dbbc63.err.txt'
$repo = 'C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os'
if (Test-Path -LiteralPath $lock) { $age = ((Get-Date) - (Get-Item -LiteralPath $lock).LastWriteTime).TotalMinutes; if ($age -lt 25) { Write-Output "LOCK BUSY ($([int]$age) min)"; Get-Content -LiteralPath $lock; exit 3 } }
function Renew { Set-Content -LiteralPath $lock -Value "label=fechamento-verificador gate:local c5dbbc63`ntime=$((Get-Date).ToUniversalTime().ToString('o'))" -Encoding ascii }
Renew
$env:Path = 'C:\Users\Luiz\.mawall-toolchain\node-v22.23.3-win-x64;' + $env:Path
$env:DATABASE_URL = 'postgresql://restaurant:restaurant@127.0.0.1:5432/restaurant_os'
$env:TEST_DATABASE_URL = 'postgresql://restaurant:restaurant@127.0.0.1:5432/restaurant_os'
$env:REDIS_URL = 'redis://127.0.0.1:6379'
$env:WORKFLOW_LINT_DOCKER = '1'
# Nunca instalar: desliga a verificacao automatica de dependencias do pnpm antes de cada `pnpm run`.
$env:npm_config_verify_deps_before_run = 'false'
$env:pnpm_config_verify_deps_before_run = 'false'
$head = (& git -C $repo rev-parse HEAD).Trim()
$start = (Get-Date).ToUniversalTime().ToString('o')
"gate-local verificador final: HEAD=$head start=$start" | Out-File -LiteralPath $out -Encoding utf8
$p = Start-Process -FilePath 'C:\Users\Luiz\.mawall-toolchain\node-v22.23.3-win-x64\node.exe' -ArgumentList './scripts/gate-local.mjs', '--required' -WorkingDirectory $repo -RedirectStandardOutput "$out.stdout" -RedirectStandardError $err -PassThru -NoNewWindow
while (-not $p.HasExited) { Start-Sleep -Seconds 120; Renew }
$p.WaitForExit()
$end = (Get-Date).ToUniversalTime().ToString('o')
Get-Content -LiteralPath "$out.stdout" -Raw | Out-File -LiteralPath $out -Append -Encoding utf8
"gate-local exit=$($p.ExitCode) start=$start end=$end HEAD=$head" | Out-File -LiteralPath $out -Append -Encoding utf8
Remove-Item -LiteralPath $lock -ErrorAction SilentlyContinue
Write-Output "gate-local exit=$($p.ExitCode) start=$start end=$end"
