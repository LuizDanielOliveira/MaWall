# Consulta SOMENTE LEITURA no Postgres de producao (sessao read-only imposta
# pelo servidor). A URL fica so na memoria deste processo e vai ao psql pelas
# variaveis PG*, nunca pela linha de comando.
#
# Uso: powershell -ExecutionPolicy Bypass -File artifacts\sessao-local\consulta-producao.ps1 -Sql "SELECT 1"
param([string]$Sql, [string]$SqlFile)
if ($SqlFile) { $Sql = (Get-Content -Raw -Encoding UTF8 $SqlFile) }
if (-not $Sql) { throw "Passe -Sql ou -SqlFile." }

$ErrorActionPreference = "Continue"
$projeto = "e479532f-934b-48c4-a03b-e4fb52b685e2"
$texto = (railway variable list --service Postgres --environment production --project $projeto --json | Out-String)
if (-not $texto.Trim()) { throw "A Railway nao devolveu variaveis para Postgres." }
$banco = $texto | ConvertFrom-Json
$url = [uri]$banco.DATABASE_PUBLIC_URL
$par = $url.UserInfo.Split(":", 2)

$env:PGHOST = $url.Host
$env:PGPORT = [string]$url.Port
$env:PGUSER = [uri]::UnescapeDataString($par[0])
$env:PGPASSWORD = [uri]::UnescapeDataString($par[1])
$env:PGDATABASE = $url.AbsolutePath.TrimStart("/")
$env:PGOPTIONS = "-c default_transaction_read_only=on"
$env:PGCONNECT_TIMEOUT = "15"
Remove-Variable texto, banco, url, par

docker run --rm --env PGHOST --env PGPORT --env PGUSER --env PGPASSWORD --env PGDATABASE --env PGOPTIONS --env PGCONNECT_TIMEOUT postgres:16-alpine psql -X -A -F " | " -c ($Sql.Replace('"', '\"'))
