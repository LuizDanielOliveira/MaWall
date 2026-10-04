#!/usr/bin/env bash
# Rodada 4: a regra de pausa do Mac passa a valer só depois da primeira carga do painel. Abertura
# (fria) e recarga, 4x por variante, e uma execução completa do Mac emulado com o painel de teste.
# A trava do navegador estava com o agente do painel (gate no contêiner); Electron abaixo do normal.
S=/c/Users/Luiz/AppData/Local/Temp/claude/C--Users-Luiz-Documents-GitHub-MaWall/3af1ba94-91c0-454b-8072-d8dffe519426/scratchpad/desktop-perf
echo "lock holder during run: $(cat $S/../r3-browser.lock 2>/dev/null || echo none)"
cd $S
for i in 1 2 3 4; do
  for run in "startup-before-darwin-$i before darwin" "startup-after-darwin-$i after darwin" "startup-before-win32-$i before win32" "startup-after-win32-$i after win32"; do
    set -- $run
    echo "== $1 $(date +%T)"; timeout 120 ./run.sh "$1" "$2" "$3" startup 0
  done
done
export MAWALL_PERF_FIXTURE=1
echo "== after-darwin $(date +%T)"; timeout 600 ./run.sh after-darwin after darwin full 60000
echo "done $(date +%T)"
