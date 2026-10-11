# Repete a etapa `frota` do roteiro ate ela passar ou o prazo acabar (SO LEITURA).
# O token fica so na memoria deste processo.
param([int]$Tentativas = 24, [int]$IntervaloSegundos = 30)

$ErrorActionPreference = "Continue"
$raiz = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
Set-Location $raiz
$env:PATH = "C:\Users\Luiz\.mawall-toolchain\node-v22.23.3-win-x64;$env:PATH"

$projeto = "e479532f-934b-48c4-a03b-e4fb52b685e2"
$texto = (railway variable list --service intelligent-charm --environment production --project $projeto --json | Out-String)
$api = $texto | ConvertFrom-Json
if (-not $api.METRICS_TOKEN) { throw "METRICS_TOKEN ausente." }
$env:METRICS_TOKEN = $api.METRICS_TOKEN
Remove-Variable texto, api

for ($i = 1; $i -le $Tentativas; $i++) {
  $saida = (node scripts/sessao-local-go.mjs --etapa=frota 2>&1 | Out-String)
  $codigo = $LASTEXITCODE
  $hora = (Get-Date).ToUniversalTime().ToString("HH:mm:ss")
  if ($codigo -eq 0) {
    Write-Host "$hora UTC tentativa ${i}: frota PASS"
    ($saida -split "`n" | Where-Object { $_ -match "^--- |^    " }) | ForEach-Object { Write-Host $_ }
    exit 0
  }
  $motivo = ($saida -split "`n" | Where-Object { $_ -match "^    " } | Select-Object -First 1)
  if ($motivo.Length -gt 260) { $motivo = $motivo.Substring(0, 260) }
  Write-Host "$hora UTC tentativa ${i}: ainda nao ->$motivo"
  Start-Sleep -Seconds $IntervaloSegundos
}
exit 1
