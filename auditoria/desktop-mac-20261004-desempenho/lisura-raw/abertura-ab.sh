#!/usr/bin/env bash
# A/B da abertura no perfil real (service worker ja instalado), 2 nucleos, Mac emulado, producao (so GET).
# uso: abertura-ab.sh <prefixo> <perfil-existente> <repeticoes> <variante-A> <variante-B> [plataforma]
P=$1; U=$2; N=${3:-6}; VA=${4:-passe1}; VB=${5:-depois}; PLAT=${6:-darwin}; AFF=5
kill_left() { powershell.exe -NoProfile -Command "Get-Process electron -EA SilentlyContinue | Stop-Process -Force" >/dev/null 2>&1; }
for i in $(seq 1 $N); do
  LISURA_PROBE=0 LISURA_SETTLE_MS=3000 timeout 150 ./run.sh $P-A-$i $VA $PLAT abertura $U $AFF || kill_left
  LISURA_PROBE=0 LISURA_SETTLE_MS=3000 timeout 150 ./run.sh $P-B-$i $VB $PLAT abertura $U $AFF || kill_left
done
echo "fim $P"
