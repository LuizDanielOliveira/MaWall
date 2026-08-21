# Drill de restore local do backup diario — um comando na estacao do dono.
#
# Pre-requisitos: Docker vivo, `railway` CLI logado, e a IDENTIDADE AGE
# (do gerenciador de senhas) salva num arquivo temporario. Nada e impresso:
# credenciais do R2 saem da Railway direto para um env-file 0600 apagado no
# final; a identidade so e montada somente-leitura no container.
#
# Uso:
#   powershell -File scripts/drill-restore-local.ps1 -IdentityFile C:\caminho\identity.age
#
# O relatorio sai em docs/releases/rel-00-restore-drill-<data>.json para ser
# commitado como evidencia.
param(
  [Parameter(Mandatory = $true)][string]$IdentityFile,
  [string]$Image = "restaurant-os-db-backup:release-d495e0ece81cc0ec2cb735946beb0caa1501a88f"
)

$ErrorActionPreference = "Stop"
if (-not (Test-Path $IdentityFile)) { throw "Identidade age nao encontrada em $IdentityFile" }

$repo = Split-Path -Parent $PSScriptRoot
$stamp = (Get-Date).ToUniversalTime().ToString("yyyyMMdd")
$reportHost = Join-Path $repo "docs/releases/rel-00-restore-drill-$stamp.json"

# 1. Postgres 18 descartavel (nome com marcador de descarte exigido pela
#    guarda). Sem senha de proposito: auth trust num container SEM porta
#    publicada, alcancavel so pelo namespace de rede compartilhado — e assim
#    nenhuma URL com senha precisa existir neste arquivo versionado.
# PS 5.1: redirecionar stderr de exe nativo com ErrorActionPreference=Stop
# transforma avisos inofensivos em erro fatal — por isso a checagem explicita.
$existing = docker ps -aq --filter "name=mawall-drill-pg"
if ($existing) { docker rm -f mawall-drill-pg | Out-Null }
docker run -d --name mawall-drill-pg -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB=mawall_bkp_test_drill postgres:18-bookworm | Out-Null
Start-Sleep -Seconds 6

# 2. Credenciais R2 da Railway -> env-file efemero (nunca no terminal).
$envFile = Join-Path $env:TEMP "mawall-drill-env-$([guid]::NewGuid().ToString('N')).txt"
$vars = railway variable list --service mawall-backup --environment production --project zoological-energy --json | ConvertFrom-Json
$keep = @("R2_ENDPOINT","R2_BUCKET","R2_REGION","R2_ACCESS_KEY_ID","R2_SECRET_ACCESS_KEY","BACKUP_PREFIX","BACKUP_ENVIRONMENT","BACKUP_MANIFEST_SCHEMA_VERSION","BACKUP_MAX_AGE_HOURS","BACKUP_AGE_RECIPIENT","BACKUP_ALERT_WEBHOOK_URL","BACKUP_ALERT_WEBHOOK_TOKEN")
$lines = @()
foreach ($k in $keep) { $v = $vars.$k; if ($v) { $lines += "$k=$v" } }
$lines += "BACKUP_EXECUTION_MODE=drill"
# O arquivo montado do Windows chega com modo 0777 e o motor exige 0600 do
# proprio dono — por isso a chave e INSTALADA para /tmp dentro do container
# antes do restore (receita do drill de 15/08).
$lines += "BACKUP_AGE_IDENTITY_FILE=/run/agekey/identity.age"
$lines += "RESTORE_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/mawall_bkp_test_drill"
$lines += "RESTORE_CONFIRM_DATABASE=mawall_bkp_test_drill"
Set-Content -Path $envFile -Value ($lines -join "`n") -Encoding ascii

try {
  # 3. Manifesto mais novo do dia (o verify raso imprime a chave).
  $verify = docker run --rm --env-file $envFile $Image verify --latest daily 2>&1 | Select-String -Pattern '"manifestKey"' | Select-Object -First 1
  if (-not $verify) { throw "verify nao encontrou manifesto diario" }
  $manifestKey = ([regex]::Match($verify.Line, '"manifestKey":"([^"]+)"')).Groups[1].Value
  Write-Host "Manifesto: $manifestKey"

  # 4. Restore completo dentro da imagem, rede compartilhada com o Postgres
  #    descartavel, identidade montada :ro; relatorio salvo no host.
  docker run --rm --env-file $envFile `
    --network "container:mawall-drill-pg" `
    -u 0 --entrypoint /bin/bash `
    -v "${IdentityFile}:/keys/identity-src.age:ro" `
    -v "${repo}\docs\releases:/report" `
    $Image -c "mkdir -m 0700 -p /run/agekey && install -m 0600 /keys/identity-src.age /run/agekey/identity.age && exec /usr/local/bin/node /opt/mawall-backup/src/cli.mjs restore --manifest '$manifestKey' --report /report/rel-00-restore-drill-$stamp.json"
  if ($LASTEXITCODE -ne 0) { throw "restore falhou com exit $LASTEXITCODE" }
  Write-Host "Relatorio: $reportHost"
} finally {
  Remove-Item -Force $envFile -ErrorAction SilentlyContinue
  $leftover = docker ps -aq --filter "name=mawall-drill-pg"
  if ($leftover) { docker rm -f mawall-drill-pg | Out-Null }
}
