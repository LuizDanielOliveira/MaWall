#!/usr/bin/env bash
# A/B do streaming de scripts (o Chromium 152 nao usa o cache de codigo para modulo "streamed").
# Perfil real (service worker instalado), 2 nucleos (affinity 0x5), Mac emulado, producao (so GET).
# uso: streaming-ab.sh <prefixo> <variante-main> <repeticoes>
P=$1; V=${2:-passe1}; N=${3:-6}; U=$P-$(date +%s); AFF=5
kill_left() { powershell.exe -NoProfile -Command "Get-Process electron -EA SilentlyContinue | Stop-Process -Force" >/dev/null 2>&1; }
LISURA_PROBE=0 LISURA_SW_WAIT_MS=180000 LISURA_SETTLE_MS=2000 timeout 300 ./run.sh $P-frio $V darwin abertura $U $AFF || kill_left
for i in $(seq 1 $N); do
  LISURA_PROBE=0 LISURA_SETTLE_MS=3000 timeout 150 ./run.sh $P-A-$i $V darwin abertura $U $AFF || kill_left
  LISURA_PROBE=0 LISURA_SETTLE_MS=3000 LISURA_DISABLE_FEATURES=ScriptStreaming timeout 150 ./run.sh $P-B-$i $V darwin abertura $U $AFF || kill_left
done
LISURA_PROBE=0 LISURA_TRACE=1 LISURA_TRACE_CATS=devtools.timeline,v8,disabled-by-default-v8.compile LISURA_SETTLE_MS=3000 timeout 150 ./run.sh $P-A-rastro $V darwin abertura $U $AFF || kill_left
LISURA_PROBE=0 LISURA_TRACE=1 LISURA_TRACE_CATS=devtools.timeline,v8,disabled-by-default-v8.compile LISURA_SETTLE_MS=3000 LISURA_DISABLE_FEATURES=ScriptStreaming timeout 150 ./run.sh $P-B-rastro $V darwin abertura $U $AFF || kill_left
echo "fim $P"
