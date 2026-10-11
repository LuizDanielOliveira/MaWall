# Depois de publicar: frota coerente e smoke de identidade (SO LEITURA).
# O token fica so na memoria deste processo; nada e impresso nem gravado.
#
# Uso: powershell -ExecutionPolicy Bypass -File artifacts\sessao-local\verificar-publicacao.ps1 -Sha <40 hex>
param([Parameter(Mandatory = $true)][string]$Sha)

$ErrorActionPreference = "Continue"
$raiz = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
Set-Location $raiz
$env:PATH = "C:\Users\Luiz\.mawall-toolchain\node-v22.23.3-win-x64;$env:PATH"

$projeto = "e479532f-934b-48c4-a03b-e4fb52b685e2"
$texto = (railway variable list --service intelligent-charm --environment production --project $projeto --json | Out-String)
if (-not $texto.Trim()) { throw "A Railway nao devolveu variaveis da API." }
$api = $texto | ConvertFrom-Json
if (-not $api.METRICS_TOKEN) { throw "METRICS_TOKEN ausente." }
$env:METRICS_TOKEN = $api.METRICS_TOKEN
Remove-Variable texto, api

node scripts/sessao-local-go.mjs --etapa=frota

node scripts/release-smoke.mjs --env production --expected-sha $Sha `
  --base-url https://storefront-production-aa20.up.railway.app `
  --admin-url https://restaurant-os.up.railway.app `
  --api-url https://intelligent-charm-production-277c.up.railway.app
Write-Host "smoke saiu $LASTEXITCODE"
