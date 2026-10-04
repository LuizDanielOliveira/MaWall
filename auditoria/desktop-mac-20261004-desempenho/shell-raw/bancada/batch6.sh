#!/usr/bin/env bash
# Rodada 3 (com a trava): painel de teste local, janela na frente e restaurada se algo de fora a
# minimizar, oclusão nativa desligada na bancada, Electron abaixo do normal.
S=/c/Users/Luiz/AppData/Local/Temp/claude/C--Users-Luiz-Documents-GitHub-MaWall/3af1ba94-91c0-454b-8072-d8dffe519426/scratchpad/desktop-perf
L=$S/../r3-browser.lock
E=/c/Users/Luiz/Documents/GitHub/MaWall/restaurant-os/apps/desktop/node_modules/electron/dist/electron.exe
echo "desktop-shell agent: medicao Electron antes/depois (rodada 3) $(date -Iseconds)" > "$L"
trap 'rm -f "$L"' EXIT
echo "lock: $(cat $L)"
cd $S
for start in false true; do
  for nudge in 0 1; do
    echo "== throttle-probe start=$start nudge=$nudge $(date +%T)"
    PROBE_START=$start PROBE_NUDGE=$nudge PROBE_USERDATA=$(cygpath -w $S/userdata/probe-$start-$nudge-$(date +%s)) \
      PROBE_OUT=$(cygpath -w $S/out/throttle-probe-start-$start-nudge-$nudge.json) timeout 180 "$E" "$(cygpath -w $S/throttle-probe)" 2>/dev/null
  done
done
export MAWALL_PERF_FIXTURE=1
for run in "before-win32 before win32" "after-win32 after win32" "before-darwin before darwin" "after-darwin after darwin"; do
  set -- $run
  echo "== $1 $(date +%T)"; timeout 600 ./run.sh "$1" "$2" "$3" full 60000
done
unset MAWALL_PERF_FIXTURE
for run in "offline-before-darwin before darwin" "offline-after-darwin after darwin"; do
  set -- $run
  echo "== $1 $(date +%T)"; timeout 300 ./run.sh "$1" "$2" "$3" offline 30000
done
for i in 1 2 3; do
  for run in "startup-before-darwin-$i before darwin" "startup-after-darwin-$i after darwin" "startup-before-win32-$i before win32" "startup-after-win32-$i after win32"; do
    set -- $run
    echo "== $1 $(date +%T)"; timeout 120 ./run.sh "$1" "$2" "$3" startup 0
  done
done
echo "done $(date +%T)"
