#!/usr/bin/env bash
# Verificador: casos além da lista (outra janela aberta na saída do sistema; janela auxiliar com
# alterações não salvas) e uma varredura fina do começo da abertura (0 a 380 ms).
V=/c/Users/Luiz/Documents/GitHub/MaWall/auditoria/desktop-mac-20261004-desempenho/sair-raw/verificador
run() { bash "$V/vrun.sh" "$@"; }
for i in 1 2 3; do
  run "x-win-restart-manager-com-dispositivos-$i" atual win32 restart-manager ok limpo V_OPEN=devices -- --mawall-open=devices
  run "x-win-restart-manager-com-auxiliar-$i" atual win32 restart-manager ok limpo V_OPEN=aux
  run "x-win-fim-de-sessao-com-dispositivos-$i" atual win32 session-end ok limpo V_OPEN=devices -- --mawall-open=devices
  run "x-mac-desligar-com-dispositivos-$i" atual darwin mac-shutdown ok limpo V_OPEN=devices -- --mawall-open=devices
done
run "x-win-auxiliar-beforeunload" atual win32 aux-unload ok limpo
run "x-mac-auxiliar-beforeunload" atual darwin aux-unload ok limpo
run "x-b4-win-auxiliar-beforeunload" b4 win32 aux-unload ok limpo
for i in $(seq 0 19); do
  D=$((i * 20))
  run "fino-win-$i-${D}ms" atual win32 rapid ok limpo "V_DELAY=$D"
  run "fino-mac-$i-${D}ms" atual darwin rapid ok limpo "V_DELAY=$D"
done
echo FIM-EXTRA
