#!/usr/bin/env bash
# uso: run.sh <rotulo> <head|passe1|depois|copia:<pasta>> <darwin|win32> <abertura|redimensionar|memoria> <userdata> [affinity]
# Perfil em %TEMP%\mwl (caminho curto: no caminho longo da pasta de rascunho o CacheStorage do
# Chromium passa de 260 caracteres no Windows e falha, e o service worker do painel nunca instala).
# Variaveis LISURA_* extras (SOURCE, THROTTLE, DSF, TICK, TRACE, SCREEN, SW_WAIT_MS...) passam direto.
SP=/c/Users/Luiz/AppData/Local/Temp/claude/C--Users-Luiz-Documents-GitHub-MaWall/3af1ba94-91c0-454b-8072-d8dffe519426/scratchpad
D=/c/Users/Luiz/Documents/GitHub/MaWall/auditoria/desktop-mac-20261004-desempenho/lisura-raw
E=/c/Users/Luiz/Documents/GitHub/MaWall/restaurant-os/apps/desktop/node_modules/electron/dist/electron.exe
LABEL=$1; WHICH=$2; PLAT=$3; SCEN=$4; UD=$5; AFF=${6:-0}
case "$WHICH" in
  head) MAIN="$SP/prova/desktop-before/src/main.cjs";;
  passe1) MAIN="$SP/lisura/desktop-pass1/src/main.cjs";;
  depois) MAIN="/c/Users/Luiz/Documents/GitHub/MaWall/restaurant-os/apps/desktop/src/main.cjs";;
  copia:*) MAIN="$SP/lisura/${WHICH#copia:}/src/main.cjs";;
esac
export LISURA_MAIN=$(cygpath -w "$MAIN") LISURA_PLATFORM=$PLAT LISURA_SCENARIO=$SCEN
export LISURA_OUT=$(cygpath -w "$D/out/$LABEL.json") LISURA_USERDATA=$(cygpath -w "/c/Users/Luiz/AppData/Local/Temp/mwl/$UD")
export LISURA_DIST=${LISURA_DIST:-$(cygpath -w "$SP/prova/dist-after")} LISURA_FIXTURE=${LISURA_FIXTURE:-$(cygpath -w "$SP/prova/fixture.js")}
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$(cygpath -w $D/launch.ps1)" -Exe "$(cygpath -w $E)" -AppDir "$(cygpath -w $D/app)" -Affinity $AFF
echo "$LABEL exit=$?"
