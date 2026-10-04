# Prova do shell (integrador, 04/10/2026): roda a bancada do integrador (prova-raw/shell/app/harness.cjs)
# no Electron 44 real, com o main.cjs da main (ff3bbbf9) e o da arvore final, Mac emulado e Windows,
# cada um com o painel construido da propria arvore. Saida em prova-final/shell/*.json.
$ErrorActionPreference = 'Continue'
# Abaixo do normal: o Electron e os filhos herdam a prioridade e nao disputam com outra medida em curso.
try { (Get-Process -Id $PID).PriorityClass = 'BelowNormal' } catch {}
$env:Path = 'C:\Users\Luiz\.mawall-toolchain\node-v22.23.3-win-x64;' + $env:Path
$PV = 'C:\Users\Luiz\AppData\Local\Temp\claude\C--Users-Luiz-Documents-GitHub-MaWall\3af1ba94-91c0-454b-8072-d8dffe519426\scratchpad\pv'
$OUT = 'C:\Users\Luiz\Documents\GitHub\MaWall\auditoria\desktop-mac-20261004-desempenho\prova-final\shell'
$E = 'C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os\apps\desktop\node_modules\electron\dist\electron.exe'
New-Item -ItemType Directory -Force $OUT | Out-Null
$arms = @(
  @{ label = 'main';  main = "$PV\desk-main\restaurant-os\apps\desktop\src\main.cjs"; dist = "$PV\dist-main" },
  @{ label = 'final'; main = 'C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os\apps\desktop\src\main.cjs'; dist = "$PV\dist-final" }
)
$plats = if ($env:PROVA_PLATS) { $env:PROVA_PLATS.Split(',') } else { @('darwin', 'win32') }
foreach ($plat in $plats) {
  foreach ($arm in $arms) {
    $name = "full-$($arm.label)-$plat"
    # Perfil curto em %TEMP% (o caminho longo do scratchpad quebra o CacheStorage no Windows).
    $ud = Join-Path $env:TEMP ("mwl-prova-" + $name)
    if (Test-Path $ud) { Remove-Item -Recurse -Force $ud }
    $env:PROVA_MAIN = $arm.main
    $env:PROVA_PLATFORM = $plat
    $env:PROVA_DIST = $arm.dist
    $env:PROVA_OUT = "$OUT\$name.json"
    $env:PROVA_USERDATA = $ud
    $env:PROVA_MODE = 'full'
    $env:PROVA_WINDOW_MS = '20000'
    $env:PROVA_SCREEN = 'app/floor'
    $env:PROVA_FIXTURE = "$PV\shell\fixture.js"
    $t = Get-Date
    $p = Start-Process -FilePath $E -ArgumentList "`"$PV\shell\app`"" -PassThru -Wait -WindowStyle Normal
    "$name exit=$($p.ExitCode) secs=$([int]((Get-Date) - $t).TotalSeconds)" | Tee-Object -FilePath "$OUT\runs.log" -Append
    Start-Sleep -Seconds 3
  }
}
