# Fase B, primeiro passo: o que a producao serve (SO LEITURA).
#
# Roda as etapas producao-identidade e producao-migrations do roteiro.
# Os valores da Railway ficam so na memoria deste processo: nada e impresso,
# nada e gravado. Quem roda e o dono, no terminal dele.
#
# Uso:  powershell -ExecutionPolicy Bypass -File artifacts\sessao-local\ler-producao.ps1

$ErrorActionPreference = "Continue"
$raiz = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
Set-Location $raiz
$env:PATH = "C:\Users\Luiz\.mawall-toolchain\node-v22.23.3-win-x64;$env:PATH"

$projeto = "e479532f-934b-48c4-a03b-e4fb52b685e2"

function Ler-Variaveis([string]$servico) {
  $texto = (railway variable list --service $servico --environment production --project $projeto --json | Out-String)
  if (-not $texto.Trim()) {
    throw "A Railway nao devolveu variaveis para '$servico'. Confira 'railway whoami'."
  }
  return ($texto | ConvertFrom-Json)
}

$api = Ler-Variaveis "intelligent-charm"
if (-not $api.METRICS_TOKEN) { throw "METRICS_TOKEN ausente no servico da API." }
$env:METRICS_TOKEN = $api.METRICS_TOKEN

$banco = Ler-Variaveis "Postgres"
if ($banco.DATABASE_PUBLIC_URL) {
  $env:PROD_DATABASE_URL = $banco.DATABASE_PUBLIC_URL
} elseif ($banco.RAILWAY_TCP_PROXY_DOMAIN -and $banco.RAILWAY_TCP_PROXY_PORT -and $banco.PGPASSWORD) {
  # Sem a URL publica pronta: monta pelo proxy TCP (o host interno nao resolve daqui).
  $usuario = [uri]::EscapeDataString([string]$banco.PGUSER)
  $senha = [uri]::EscapeDataString([string]$banco.PGPASSWORD)
  $env:PROD_DATABASE_URL = "postgresql://${usuario}:${senha}@$($banco.RAILWAY_TCP_PROXY_DOMAIN):$($banco.RAILWAY_TCP_PROXY_PORT)/$($banco.PGDATABASE)"
} else {
  throw "O servico Postgres nao expoe DATABASE_PUBLIC_URL nem o proxy TCP."
}

Remove-Variable api, banco

node scripts/sessao-local-go.mjs --etapa=producao-identidade
node scripts/sessao-local-go.mjs --etapa=producao-migrations

Write-Host ""
Write-Host "Pronto. O resultado ficou em artifacts\sessao-local\ (sem segredo)."
Write-Host "Se as duas etapas reprovarem por SHA ou contagem diferente, e o esperado:"
Write-Host "o roteiro ainda compara com d7063263 / 296. O que importa e o valor lido."
