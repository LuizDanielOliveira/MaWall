#!/usr/bin/env bash
# Renova o semaforo do navegador a cada 2 min enquanto o integrador da R5 roda a
# prova unica (gate:local + gates de navegador + galeria). Para quando o
# arquivo stop-refresher aparece em r5-gate/.
S=/c/Users/Luiz/AppData/Local/Temp/claude/C--Users-Luiz-Documents-GitHub-MaWall/3af1ba94-91c0-454b-8072-d8dffe519426/scratchpad
while true; do
  if [ -f "$S/r5-gate/stop-refresher" ]; then
    echo "refresher stop $(date -Iseconds)"
    exit 0
  fi
  step=$(tr -d '\r\n' < "$S/r5-gate/current-step.txt" 2>/dev/null)
  echo "r5-gate (integrador R5) $(date -Iseconds) ${step:-preparing}" > "$S/r3-browser.lock"
  sleep 120
done
