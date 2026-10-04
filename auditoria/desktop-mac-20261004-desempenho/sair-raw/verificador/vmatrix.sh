#!/usr/bin/env bash
# Verificador: todos os caminhos de saída, na versão dada, N repetições.
# uso: vmatrix.sh <atual|b4|b3> <prefixo> <repeticoes> [win32|darwin|ambos] [expectativa=limpo]
V=/c/Users/Luiz/Documents/GitHub/MaWall/auditoria/desktop-mac-20261004-desempenho/sair-raw/verificador
W=$1; P=$2; N=$3; WHICH=${4:-ambos}; X=${5:-limpo}
run() { bash "$V/vrun.sh" "$@"; }
for i in $(seq 1 "$N"); do
  if [ "$WHICH" != darwin ]; then
    run "$P-win-bandeja-$i" "$W" win32 tray ok "$X"
    run "$P-win-menu-barra-$i" "$W" win32 menu ok "$X"
    run "$P-win-ctrl-q-$i" "$W" win32 ctrlq ok "$X"
    run "$P-win-instalador-$i" "$W" win32 installer ok "$X"
    run "$P-win-instalador-sozinho-$i" "$W" win32 installer-alone ok limpo -- --mawall-quit=installer
    run "$P-win-fim-de-sessao-$i" "$W" win32 session-end ok limpo
    run "$P-win-restart-manager-$i" "$W" win32 restart-manager ok limpo
    run "$P-win-dispositivos-arg-$i" "$W" win32 devices ok "$X" -- --mawall-open=devices
    run "$P-win-dispositivos-menu-$i" "$W" win32 devices-menu ok "$X"
    run "$P-win-impressao-sair-$i" "$W" win32 print ok "$X" 'V_PRINT=[1]'
    run "$P-win-impressao-aguardar-$i" "$W" win32 print-wait ok "$X" 'V_PRINT=[0]'
    run "$P-win-incerta-$i" "$W" win32 uncertain ok "$X"
    run "$P-win-beforeunload-sair-$i" "$W" win32 beforeunload ok "$X" 'V_UNLOAD=[1]'
    run "$P-win-beforeunload-fica-$i" "$W" win32 beforeunload ok "$X" 'V_UNLOAD=[0,1]'
    run "$P-win-carregando-$i" "$W" win32 loading hold "$X"
    run "$P-win-offline-$i" "$W" win32 offline offline "$X"
    run "$P-win-bandeja-depois-$i" "$W" win32 hidden ok "$X"
    run "$P-win-duplo-$i" "$W" win32 double ok "$X"
    run "$P-win-cedo-$i" "$W" win32 early ok "$X"
    run "$P-win-producao-$i" "$W" win32 prod prod "$X"
    run "$P-win-janela-auxiliar-$i" "$W" win32 aux ok "$X"
  fi
  if [ "$WHICH" != win32 ]; then
    run "$P-mac-barra-de-menus-$i" "$W" darwin tray ok "$X"
    run "$P-mac-menu-barra-$i" "$W" darwin menu ok "$X"
    run "$P-mac-cmd-q-$i" "$W" darwin cmdq ok "$X"
    run "$P-mac-desligar-$i" "$W" darwin mac-shutdown ok limpo
    run "$P-mac-dispositivos-arg-$i" "$W" darwin devices ok "$X" -- --mawall-open=devices
    run "$P-mac-dispositivos-menu-$i" "$W" darwin devices-menu ok "$X"
    run "$P-mac-impressao-sair-$i" "$W" darwin print ok "$X" 'V_PRINT=[1]'
    run "$P-mac-impressao-aguardar-$i" "$W" darwin print-wait ok "$X" 'V_PRINT=[0]'
    run "$P-mac-incerta-$i" "$W" darwin uncertain ok "$X"
    run "$P-mac-beforeunload-sair-$i" "$W" darwin beforeunload ok "$X" 'V_UNLOAD=[1]'
    run "$P-mac-beforeunload-fica-$i" "$W" darwin beforeunload ok "$X" 'V_UNLOAD=[0,1]'
    run "$P-mac-carregando-$i" "$W" darwin loading hold "$X"
    run "$P-mac-offline-$i" "$W" darwin offline offline "$X"
    run "$P-mac-dock-depois-$i" "$W" darwin hidden ok "$X"
    run "$P-mac-duplo-$i" "$W" darwin double ok "$X"
    run "$P-mac-cedo-$i" "$W" darwin early ok "$X"
    run "$P-mac-producao-$i" "$W" darwin prod prod "$X"
    run "$P-mac-janela-auxiliar-$i" "$W" darwin aux ok "$X"
  fi
done
echo "FIM vmatrix $P"
