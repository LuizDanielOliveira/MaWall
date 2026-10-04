#!/usr/bin/env bash
# Verificador: SEM o gancho (só o manipulador padrão do Electron; a caixa fica interceptada).
# Mostra o que o dono veria e se a guarda da saída esconde erro na operação normal.
V=/c/Users/Luiz/Documents/GitHub/MaWall/auditoria/desktop-mac-20261004-desempenho/sair-raw/verificador
P=$1
run() { bash "$V/vrun.sh" "$@"; }
for plat in win32 darwin; do
  t=$([ $plat = win32 ] && echo win || echo mac)
  # Saídas comuns, como o dono: nenhuma caixa.
  run "$P-$t-semgancho-bandeja" atual $plat tray ok limpo V_NOHOOK=1
  run "$P-$t-semgancho-beforeunload" atual $plat beforeunload ok limpo V_NOHOOK=1 'V_UNLOAD=[1]'
  run "$P-$t-semgancho-dispositivos" atual $plat devices ok limpo V_NOHOOK=1 -- --mawall-open=devices
  # Erro na operação normal: a caixa do Electron TEM de aparecer (guarda não ligada).
  run "$P-$t-injeta-normal" atual $plat inject-normal ok caixa-na-operacao V_NOHOOK=1
  run "$P-$t-injeta-depois-de-continuar" atual $plat inject-stay ok caixa-na-operacao V_NOHOOK=1 'V_UNLOAD=[0]'
  run "$P-$t-injeta-depois-de-esconder" atual $plat inject-hidden ok caixa-na-operacao V_NOHOOK=1
  run "$P-$t-injeta-depois-de-aguardar" atual $plat inject-print-wait ok caixa-na-operacao V_NOHOOK=1 'V_PRINT=[0]'
  # Erro DURANTE a saída: sem caixa, tudo no mawall-saida.log, código 0.
  run "$P-$t-injeta-saida" atual $plat inject-quit ok guarda:3 V_NOHOOK=1
done
run "$P-win-injeta-restart-manager" atual win32 inject-restart-manager ok guarda:1 V_NOHOOK=1
run "$P-mac-injeta-desligar" atual darwin inject-mac-shutdown ok guarda:1 V_NOHOOK=1
# Controles (versões publicadas): a mesma bancada TEM de ver o defeito.
run "$P-b3-win-semgancho-bandeja" b3 win32 tray ok defeito V_NOHOOK=1
run "$P-b4-win-semgancho-bandeja" b4 win32 tray ok defeito V_NOHOOK=1
run "$P-b4-mac-semgancho-cmd-q" b4 darwin cmdq ok defeito V_NOHOOK=1
run "$P-b4-win-injeta-saida" b4 win32 inject-quit ok defeito V_NOHOOK=1
echo "FIM vguard $P"
