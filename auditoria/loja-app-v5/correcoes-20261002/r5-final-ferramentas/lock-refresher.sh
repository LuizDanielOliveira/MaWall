#!/usr/bin/env bash
# Renova o semaforo do navegador (r3-browser.lock) a cada 2 min enquanto o fixer
# da R5 mede e roda a prova final. Para quando r5-final/stop-refresher aparece.
S=/c/Users/Luiz/AppData/Local/Temp/claude/C--Users-Luiz-Documents-GitHub-MaWall/3af1ba94-91c0-454b-8072-d8dffe519426/scratchpad
while true; do
  if [ -f "$S/r5-final/stop-refresher" ]; then
    echo "refresher stop $(date -Iseconds)"
    exit 0
  fi
  step=$(tr -d '\r\n' < "$S/r5-final/current-step.txt" 2>/dev/null)
  echo "r5-final (fixer R5) $(date -Iseconds) ${step:-preparando}" > "$S/r3-browser.lock"
  sleep 120
done
