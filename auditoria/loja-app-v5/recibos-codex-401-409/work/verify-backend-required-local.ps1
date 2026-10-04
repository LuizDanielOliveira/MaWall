$ErrorActionPreference = 'Stop'
$taskWorkspace = $PSScriptRoot
$taskRepository = 'C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os'
$taskPgBin = 'C:\Users\Luiz\.codex\worktrees\checkout-publico-20260922\MaWall\.tmp\restore-drill-20260922\postgresql-18.6\runtime\pgsql\bin'
$taskNode = 'C:\Users\Luiz\.mawall-toolchain\node-v22.23.3-win-x64\node.exe'
$taskPnpm = 'C:\Users\Luiz\AppData\Local\pnpm\bin\pnpm.ps1'
$taskRoot = Join-Path $taskWorkspace ('verify-required-local-' + [Guid]::NewGuid().ToString('N'))
$taskData = Join-Path $taskRoot 'postgres-data'
$taskServerLog = Join-Path $taskRoot 'postgres.log'
$taskPgPort = 55439
$taskRedisPort = 56441
$taskPgStarted = $false
$taskRedisStarted = $false
$taskIntegrationExit = $null
$taskFreshAccountExit = $null
$taskPgStopExit = $null
$taskRedisStopExit = $null
$taskFailure = $null
$taskReceipt = Join-Path $taskWorkspace 'verify-backend-required-local.json'
$taskIntegrationLog = Join-Path $taskWorkspace 'verify-api-integration-full.log'
$taskFreshLog = Join-Path $taskWorkspace 'verify-fresh-account.log'
$taskStartedAt = [DateTime]::UtcNow.ToString('o')
if (Get-NetTCPConnection -LocalPort $taskPgPort,$taskRedisPort -State Listen -ErrorAction SilentlyContinue) { throw 'Disposable test port is occupied' }
New-Item -ItemType Directory -Path $taskRoot | Out-Null
$taskRootWsl = '/mnt/c' + $taskRoot.Substring(2).Replace('\', '/')
$taskRedisScript = Join-Path $taskRoot 'redis-local.sh'
$taskRedisScriptWsl = $taskRootWsl + '/redis-local.sh'
$taskRedisScriptText = @'
#!/bin/sh
set -eu
operation="$1"
task_data="$2"
task_port="$3"
task_runtime='/mnt/c/Users/Luiz/Documents/GitHub/MaWall/.tmp/comprovacao-operacional-20260915/redis-portable/runtime'
export LD_LIBRARY_PATH="$task_runtime/usr/lib/x86_64-linux-gnu"
if [ "$operation" = 'start' ]; then
  if [ -n "$(ss -H -ltn "sport = :$task_port")" ]; then
    echo 'Disposable Redis port is occupied' >&2
    exit 1
  fi
  mkdir -p "$task_data/redis-data"
  "$task_runtime/usr/bin/redis-server" --bind 127.0.0.1 --port "$task_port" --protected-mode yes --daemonize yes --save '' --appendonly no --dir "$task_data/redis-data" --pidfile "$task_data/redis.pid" --logfile "$task_data/redis.log"
  "$task_runtime/usr/bin/redis-cli" -h 127.0.0.1 -p "$task_port" PING
else
  test -f "$task_data/redis.pid"
  "$task_runtime/usr/bin/redis-cli" -h 127.0.0.1 -p "$task_port" SHUTDOWN NOSAVE
fi
'@
[IO.File]::WriteAllText($taskRedisScript, $taskRedisScriptText.Replace("`r`n", "`n"), [Text.UTF8Encoding]::new($false))
try {
  & (Join-Path $taskPgBin 'initdb.exe') -D $taskData -U verify_test -A trust --encoding=UTF8 --locale=C *> (Join-Path $taskRoot 'initdb.log')
  if ($LASTEXITCODE -ne 0) { throw 'initdb failed' }
  $taskStarter = Start-Process -FilePath (Join-Path $taskPgBin 'pg_ctl.exe') -ArgumentList @('-D', ('"' + $taskData + '"'), '-l', ('"' + $taskServerLog + '"'), '-o', ('"-h 127.0.0.1 -p ' + $taskPgPort + '"'), '-w', 'start') -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $taskRoot 'start.log') -RedirectStandardError (Join-Path $taskRoot 'start.err.log')
  $taskStarter.WaitForExit()
  if ($taskStarter.ExitCode -ne 0) { throw 'pg_ctl start failed' }
  $taskPgStarted = $true
  & wsl -d Ubuntu --exec sh $taskRedisScriptWsl start $taskRootWsl $taskRedisPort *> (Join-Path $taskRoot 'redis-start.log')
  if ($LASTEXITCODE -ne 0) { throw 'Local Redis start failed' }
  $taskRedisStarted = $true
  $env:PATH = (Split-Path -Parent $taskNode) + ';' + $env:PATH
  $env:TEST_DATABASE_URL = "postgresql://verify_test@127.0.0.1:$taskPgPort/postgres"
  $env:DATABASE_URL = $env:TEST_DATABASE_URL
  $env:REDIS_URL = "redis://127.0.0.1:$taskRedisPort"
  Set-Location -LiteralPath (Join-Path $taskRepository 'services\api')
  & $taskNode -e 'const Redis=require("ioredis"); const r=new Redis(process.env.REDIS_URL,{connectTimeout:3000,maxRetriesPerRequest:1,retryStrategy:()=>null}); r.ping().then(x=>{if(x!=="PONG")throw Error("Unexpected reply");console.log("Disposable Redis loopback PONG");return r.quit()}).catch(()=>{r.disconnect();process.exitCode=1})' *> (Join-Path $taskRoot 'redis-windows-check.log')
  if ($LASTEXITCODE -ne 0) { throw 'Windows cannot reach isolated Redis on loopback' }
  Set-Location -LiteralPath $taskRepository
  $ErrorActionPreference = 'Continue'
  & $taskPnpm --filter api --fail-if-no-match test:integration *> $taskIntegrationLog
  $taskIntegrationExit = $LASTEXITCODE
  & $taskPnpm test:fresh-account:gate *> $taskFreshLog
  $taskFreshAccountExit = $LASTEXITCODE
  $ErrorActionPreference = 'Stop'
} catch {
  $taskFailure = $_.Exception.Message
} finally {
  $ErrorActionPreference = 'Continue'
  if ($taskRedisStarted) {
    & wsl -d Ubuntu --exec sh $taskRedisScriptWsl stop $taskRootWsl $taskRedisPort *> (Join-Path $taskRoot 'redis-stop.log')
    $taskRedisStopExit = $LASTEXITCODE
  }
  if ($taskPgStarted) {
    & (Join-Path $taskPgBin 'pg_ctl.exe') -D $taskData -m fast -w stop *> (Join-Path $taskRoot 'postgres-stop.log')
    $taskPgStopExit = $LASTEXITCODE
  }
  [pscustomobject]@{
    integrationExit = $taskIntegrationExit
    freshAccountExit = $taskFreshAccountExit
    postgresStopExit = $taskPgStopExit
    redisStopExit = $taskRedisStopExit
    startedAt = $taskStartedAt
    finishedAt = [DateTime]::UtcNow.ToString('o')
    postgresPort = $taskPgPort
    redisPort = $taskRedisPort
    runtime = 'Node 22.23.3, PostgreSQL 18.6, Redis 8.0.5 on loopback only'
    cluster = $taskRoot
    integrationLog = $taskIntegrationLog
    freshAccountLog = $taskFreshLog
    failure = $taskFailure
    excluded = 'No UI/browser automation, no production, no SMS. These are individual canonical stages, not a complete gate:local run.'
  } | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $taskReceipt -Encoding utf8
}
Get-Content -LiteralPath $taskReceipt
if ($taskFailure -or $taskIntegrationExit -ne 0 -or $taskFreshAccountExit -ne 0 -or $taskPgStopExit -ne 0 -or $taskRedisStopExit -ne 0) { exit 1 }
exit 0
