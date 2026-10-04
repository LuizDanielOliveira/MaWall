param([string]$ReceiptPrefix = 'verify-account-postgres', [string[]]$SpecPaths = @('src/public-store/customer/store-customer.integration.spec.ts'), [switch]$AllSpecs, [switch]$FreshAccount, [int]$Port = 55439, [string]$PgBin = 'C:\Users\Luiz\.codex\worktrees\checkout-publico-20260922\MaWall\.tmp\restore-drill-20260922\postgresql-18.6\runtime\pgsql\bin')
$ErrorActionPreference = 'Stop'
$taskPgBin = $PgBin
$taskNode = 'C:\Users\Luiz\.mawall-toolchain\node-v22.23.3-win-x64\node.exe'
$taskRoot = Join-Path $PSScriptRoot ('verify-pg-' + [Guid]::NewGuid().ToString('N'))
$taskData = Join-Path $taskRoot 'data'
$taskServerLog = Join-Path $taskRoot 'postgres.log'
$taskRunLog = Join-Path $PSScriptRoot ($ReceiptPrefix + '.log')
$taskReceipt = Join-Path $PSScriptRoot ($ReceiptPrefix + '.json')
$taskPort = $Port
if (Get-NetTCPConnection -LocalPort $taskPort -State Listen -ErrorAction SilentlyContinue) { throw 'Test port occupied' }
New-Item -ItemType Directory -Path $taskRoot | Out-Null
$taskStarted = $false
$taskSuiteExit = 1
try {
  & (Join-Path $taskPgBin 'initdb.exe') -D $taskData -U verify_test -A trust --encoding=UTF8 --locale=C *> (Join-Path $taskRoot 'initdb.log')
  if ($LASTEXITCODE -ne 0) { throw 'initdb failed' }
  $taskStarter = Start-Process -FilePath (Join-Path $taskPgBin 'pg_ctl.exe') -ArgumentList @('-D', ('"' + $taskData + '"'), '-l', ('"' + $taskServerLog + '"'), '-o', ('"-h 127.0.0.1 -p ' + $taskPort + '"'), '-w', 'start') -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $taskRoot 'start.log') -RedirectStandardError (Join-Path $taskRoot 'start.err.log')
  $taskStarter.WaitForExit()
  if ($taskStarter.ExitCode -ne 0) { throw 'pg_ctl start failed' }
  $taskStarted = $true
  $env:PATH = (Split-Path -Parent $taskNode) + ';' + $env:PATH
  $env:TEST_DATABASE_URL = "postgresql://verify_test@127.0.0.1:$taskPort/postgres"
  $env:DATABASE_URL = $env:TEST_DATABASE_URL
  $env:REDIS_URL = if ($FreshAccount) { 'redis://127.0.0.1:56441' } else { '' }
  Set-Location -LiteralPath 'C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os\services\api'
  $ErrorActionPreference = 'Continue'
  if ($FreshAccount) {
    Set-Location -LiteralPath 'C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os'
    & 'C:\Users\Luiz\AppData\Local\pnpm\bin\pnpm.ps1' test:fresh-account:gate *> $taskRunLog
  } elseif ($AllSpecs) {
    & 'C:\Users\Luiz\AppData\Local\pnpm\bin\pnpm.ps1' run test:integration *> $taskRunLog
  } else {
    & 'C:\Users\Luiz\AppData\Local\pnpm\bin\pnpm.ps1' run test:integration --runInBand --runTestsByPath @SpecPaths *> $taskRunLog
  }
  $taskSuiteExit = $LASTEXITCODE
  $ErrorActionPreference = 'Stop'
} finally {
  $taskStopExit = $null
  if ($taskStarted) {
    & (Join-Path $taskPgBin 'pg_ctl.exe') -D $taskData -m fast -w stop *> (Join-Path $taskRoot 'stop.log')
    $taskStopExit = $LASTEXITCODE
  }
  [pscustomobject]@{ suiteExit = $taskSuiteExit; stopExit = $taskStopExit; cluster = $taskRoot; port = $taskPort; database = 'disposable local runner'; smsProvider = 'test double'; updatedAt = [DateTime]::UtcNow.ToString('o') } | ConvertTo-Json | Set-Content -LiteralPath $taskReceipt -Encoding utf8
}
Get-Content -LiteralPath $taskRunLog -Tail 65
Get-Content -LiteralPath $taskReceipt
exit $taskSuiteExit
