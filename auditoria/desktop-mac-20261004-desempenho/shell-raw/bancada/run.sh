#!/usr/bin/env bash
# uso: run.sh <label> <before|after> <win32|darwin> [scenario] [idle_ms]
# O Electron roda com prioridade abaixo do normal: outro agente mede o painel no mesmo computador.
S=/c/Users/Luiz/AppData/Local/Temp/claude/C--Users-Luiz-Documents-GitHub-MaWall/3af1ba94-91c0-454b-8072-d8dffe519426/scratchpad/desktop-perf
E=/c/Users/Luiz/Documents/GitHub/MaWall/restaurant-os/apps/desktop/node_modules/electron/dist/electron.exe
LABEL=$1; WHICH=$2; PLAT=$3; SCEN=${4:-full}; IDLE=${5:-60000}; UD=${6:-$LABEL-$(date +%s)}
case "$WHICH" in before) MAIN="$S/before/src/main.cjs";; after) MAIN="$S/after/src/main.cjs";; *) MAIN="$S/$WHICH/src/main.cjs";; esac
export MAWALL_PERF_MAIN=$(cygpath -w "$MAIN") MAWALL_PERF_PLATFORM=$PLAT MAWALL_PERF_SCENARIO=$SCEN MAWALL_PERF_IDLE_MS=$IDLE MAWALL_PERF_LABEL=$LABEL
export MAWALL_PERF_OUT=$(cygpath -w "$S/out/$LABEL.json") MAWALL_PERF_USERDATA=$(cygpath -w "$S/userdata/$UD")
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$(cygpath -w $S/launch.ps1)" -Exe "$(cygpath -w $E)" -AppDir "$(cygpath -w $S/harness)"
echo "exit=$?"
