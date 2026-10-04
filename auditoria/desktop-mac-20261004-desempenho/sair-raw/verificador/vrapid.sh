#!/usr/bin/env bash
# Verificador: N aberturas seguidas de saída rápida (atraso de 0 a ~1,6 s depois da bandeja existir).
# uso: vrapid.sh <atual|b4> <prefixo> <N> <win32|darwin>
V=/c/Users/Luiz/Documents/GitHub/MaWall/auditoria/desktop-mac-20261004-desempenho/sair-raw/verificador
W=$1; P=$2; N=$3; PLAT=$4
for i in $(seq 1 "$N"); do
  D=$(( (i * 97) % 1650 ))
  bash "$V/vrun.sh" "$P-$i-${D}ms" "$W" "$PLAT" rapid ok limpo "V_DELAY=$D"
done
echo "FIM vrapid $P"
