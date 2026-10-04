#!/usr/bin/env bash
# uso: run.sh <prefixo> <sessoes por variante>: instala o service worker num perfil novo e alterna
# sessoes com streaming ligado (A) e desligado (B), cada uma em 2 nucleos (affinity 0x5).
SP=/c/Users/Luiz/AppData/Local/Temp/claude/C--Users-Luiz-Documents-GitHub-MaWall/3af1ba94-91c0-454b-8072-d8dffe519426/scratchpad
E=/c/Users/Luiz/Documents/GitHub/MaWall/restaurant-os/apps/desktop/node_modules/electron/dist/electron.exe
D=$(cd "$(dirname "$0")" && pwd); P=$1; N=${2:-3}
export ROTAS_DIST=$(cygpath -w "$SP/prova/dist-after") ROTAS_FIXTURE=$(cygpath -w "$SP/prova/fixture.js")
export ROTAS_USERDATA=$(cygpath -w "/c/Users/Luiz/AppData/Local/Temp/mwl/rotas-$P-$(date +%s)")
mkdir -p "$D/out"
launch() { powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$(cygpath -w "$D/launch.ps1")" -Exe "$(cygpath -w "$E")" -AppDir "$(cygpath -w "$D")"; }
ROTAS_MODE=install ROTAS_OUT=$(cygpath -w "$D/out/$P-install.json") launch
for i in $(seq 1 "$N"); do
  ROTAS_MODE=rotas ROTAS_STREAMING=on ROTAS_OUT=$(cygpath -w "$D/out/$P-A-$i.json") launch
  ROTAS_MODE=rotas ROTAS_STREAMING=off ROTAS_OUT=$(cygpath -w "$D/out/$P-B-$i.json") launch
done
echo "fim $P"
