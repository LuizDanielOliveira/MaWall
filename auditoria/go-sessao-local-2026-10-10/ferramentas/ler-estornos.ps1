# Fase B: leitura dos estornos mortos e do Pix real (SO LEITURA).
#
# Roda as etapas estornos-leitura e estornos-pix-real do roteiro. A ferramenta
# so faz GET no Mercado Pago e, sem --apply, nao grava no banco. Como segunda
# trava, a sessao do Postgres sai somente leitura imposta pelo servidor.
# Os valores da Railway ficam so na memoria deste processo: nada e impresso.
#
# Uso: powershell -ExecutionPolicy Bypass -File artifacts\sessao-local\ler-estornos.ps1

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
if (-not $api.SECRETS_MASTER_KEY) { throw "SECRETS_MASTER_KEY ausente no servico da API." }
$env:SECRETS_MASTER_KEY = [string]$api.SECRETS_MASTER_KEY
# A producao nao define SECRETS_MASTER_KEY_VERSION: vale o padrao da API (1).
# Precisa ir explicito, senao o dotenv carrega a versao do .env local de
# desenvolvimento e a ferramenta procuraria a chave errada.
if ($api.SECRETS_MASTER_KEY_VERSION) {
  $env:SECRETS_MASTER_KEY_VERSION = [string]$api.SECRETS_MASTER_KEY_VERSION
} else {
  $env:SECRETS_MASTER_KEY_VERSION = "1"
}
foreach ($nome in "SECRETS_MASTER_KEY_PREVIOUS", "SECRETS_MASTER_KEY_PREVIOUS_VERSION") {
  if ($api.$nome) { Set-Item -Path "env:$nome" -Value ([string]$api.$nome) }
}

$banco = Ler-Variaveis "Postgres"
if (-not $banco.DATABASE_PUBLIC_URL) { throw "DATABASE_PUBLIC_URL ausente no servico Postgres." }
# O PrismaService aplica statement_timeout de 10 s por `options`; a URL vence a
# configuracao do pool, entao o teto vai junto com a trava de somente leitura.
$opcoes = [uri]::EscapeDataString("-c default_transaction_read_only=on -c statement_timeout=10000")
$separador = "?"
if (([string]$banco.DATABASE_PUBLIC_URL).Contains("?")) { $separador = "&" }
$env:DATABASE_URL = "$($banco.DATABASE_PUBLIC_URL)${separador}options=$opcoes"

Remove-Variable api, banco

node scripts/sessao-local-go.mjs --etapa=estornos-leitura
node scripts/sessao-local-go.mjs --etapa=estornos-pix-real

Write-Host ""
Write-Host "Pronto. Relatorios em artifacts\sessao-local\ (ids crus do provedor: nao versionar)."
