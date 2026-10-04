#!/usr/bin/env bash
# uso: matrix.sh <versao: beta3|beta4|atual|copia:<pasta>> <prefixo> [win32|darwin|ambos]
# Roda cada caminho de saída na versão dada; resultados em out/<prefixo>-<plat>-<caminho>.log.
R=/c/Users/Luiz/Documents/GitHub/MaWall/auditoria/desktop-mac-20261004-desempenho/sair-raw
V=$1; P=$2; WHICH=${3:-ambos}
run() { bash "$R/run.sh" "$@" | grep -v '^morto' ; }
if [ "$WHICH" != darwin ]; then
  run "$P-win-tray" "$V" win32 tray ok
  run "$P-win-menu" "$V" win32 menu ok
  run "$P-win-installer" "$V" win32 installer ok
  run "$P-win-installer-sozinho" "$V" win32 installer-alone ok SAIR_ROLE=second -- --mawall-quit=installer
  run "$P-win-session-end" "$V" win32 session-end ok
  run "$P-win-restart-manager" "$V" win32 restart-manager ok
  run "$P-win-dispositivos" "$V" win32 devices ok SAIR_DEVICES=1 -- --mawall-open=devices
  run "$P-win-impressao" "$V" win32 print ok
  run "$P-win-beforeunload" "$V" win32 beforeunload ok 'SAIR_UNLOAD_ANSWERS=[1]'
  run "$P-win-beforeunload-fica" "$V" win32 beforeunload ok 'SAIR_UNLOAD_ANSWERS=[0,1]'
  run "$P-win-carregando" "$V" win32 loading hold
  run "$P-win-offline" "$V" win32 offline offline
  run "$P-win-bandeja-depois" "$V" win32 tray-hidden ok
  run "$P-win-duplo" "$V" win32 double ok
  run "$P-win-producao" "$V" win32 tray prod
  run "$P-win-cedo" "$V" win32 early prod
fi
if [ "$WHICH" != win32 ] && [ "$V" != beta3 ]; then
  run "$P-mac-barra-de-menus" "$V" darwin tray ok
  run "$P-mac-menu" "$V" darwin menu ok
  run "$P-mac-cmd-q" "$V" darwin cmd-q ok
  run "$P-mac-desligar" "$V" darwin mac-shutdown ok
  run "$P-mac-dispositivos" "$V" darwin devices ok SAIR_DEVICES=1 -- --mawall-open=devices
  run "$P-mac-impressao" "$V" darwin print ok
  run "$P-mac-beforeunload" "$V" darwin beforeunload ok 'SAIR_UNLOAD_ANSWERS=[1]'
  run "$P-mac-beforeunload-fica" "$V" darwin beforeunload ok 'SAIR_UNLOAD_ANSWERS=[0,1]'
  run "$P-mac-carregando" "$V" darwin loading hold
  run "$P-mac-offline" "$V" darwin offline offline
  run "$P-mac-dock-depois" "$V" darwin tray-hidden ok SAIR_QUIT_VIA=cmd-q
  run "$P-mac-duplo" "$V" darwin double ok
  run "$P-mac-producao" "$V" darwin tray prod
  run "$P-mac-cedo" "$V" darwin early prod
fi
