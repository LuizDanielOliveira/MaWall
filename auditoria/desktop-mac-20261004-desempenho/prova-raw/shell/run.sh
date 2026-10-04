#!/usr/bin/env bash
# uso: run.sh <rotulo> <before|after> <win32|darwin> [full|startup] [janela_ms] [tela]
# before = HEAD ff3bbbf9 (git archive na pasta de rascunho); after = arvore de trabalho.
SP=/c/Users/Luiz/AppData/Local/Temp/claude/C--Users-Luiz-Documents-GitHub-MaWall/3af1ba94-91c0-454b-8072-d8dffe519426/scratchpad
D=/c/Users/Luiz/Documents/GitHub/MaWall/auditoria/desktop-mac-20261004-desempenho/prova-raw/shell
E=/c/Users/Luiz/Documents/GitHub/MaWall/restaurant-os/apps/desktop/node_modules/electron/dist/electron.exe
LABEL=$1; WHICH=$2; PLAT=$3; MODE=${4:-full}; WIN=${5:-20000}; SCREEN=${6:-app/floor}
case "$WHICH" in
  before) MAIN="$SP/prova/desktop-before/src/main.cjs";;
  after) MAIN="/c/Users/Luiz/Documents/GitHub/MaWall/restaurant-os/apps/desktop/src/main.cjs";;
  aftercopy) MAIN="$SP/prova/desktop-after/src/main.cjs";;
esac
export PROVA_MAIN=$(cygpath -w "$MAIN") PROVA_PLATFORM=$PLAT PROVA_MODE=$MODE PROVA_WINDOW_MS=$WIN PROVA_SCREEN=$SCREEN
export PROVA_DIST=$(cygpath -w "$SP/prova/dist-after") PROVA_FIXTURE=$(cygpath -w "$SP/prova/fixture.js")
export PROVA_OUT=$(cygpath -w "$D/out/$LABEL.json") PROVA_USERDATA=$(cygpath -w "$SP/prova/userdata/$LABEL-$(date +%s)")
"$E" "$(cygpath -w $D/app)"
echo "$LABEL exit=$?"
