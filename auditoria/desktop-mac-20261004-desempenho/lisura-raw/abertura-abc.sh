#!/usr/bin/env bash
# Abertura no perfil real (service worker instalado), 2 nucleos, Mac emulado, producao (so GET),
# alternando as variantes passadas (rotulo=variante) para que a carga da maquina pese igual em todas.
# uso: abertura-abc.sh <prefixo> <perfil-existente> <repeticoes> <rotulo=variante>...
P=$1; U=$2; N=$3; shift 3; AFF=5
kill_left() { powershell.exe -NoProfile -Command "Get-Process electron -EA SilentlyContinue | Stop-Process -Force" >/dev/null 2>&1; }
for i in $(seq 1 $N); do
  for pair in "$@"; do
    L=${pair%%=*}; V=${pair#*=}
    case "$V" in *+pps) VV=${V%+pps}; SW=process-per-site;; *) VV=$V; SW=;; esac
    LISURA_SWITCHES=$SW LISURA_PROBE=0 LISURA_SETTLE_MS=3000 timeout 150 ./run.sh $P-$L-$i $VV ${PLAT:-darwin} abertura $U $AFF >/dev/null 2>&1 || kill_left
  done
done
echo "fim $P"
