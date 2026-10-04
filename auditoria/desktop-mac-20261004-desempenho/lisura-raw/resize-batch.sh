#!/usr/bin/env bash
# Redimensionamento 1440 -> 1100 -> 1440 (3 rodadas), painel local com fixtures, CPU do painel 4x
# mais lenta (CDP), Mac emulado e Windows, variantes alternadas.
kill_left() { powershell.exe -NoProfile -Command "Get-Process electron -EA SilentlyContinue | Stop-Process -Force" >/dev/null 2>&1; }
for screen in app/orders app/floor; do
  s=${screen#app/}
  for v in head passe1 depois; do
    LISURA_SOURCE=local LISURA_THROTTLE=4 LISURA_SCREEN=$screen LISURA_REPEATS=3 LISURA_SETTLE_MS=3000 timeout 240 ./run.sh rz-$s-$v-darwin $v darwin redimensionar rz-$s-$v-$(date +%s) >/dev/null 2>&1 || kill_left
  done
  for v in head depois; do
    LISURA_SOURCE=local LISURA_THROTTLE=4 LISURA_SCREEN=$screen LISURA_REPEATS=3 LISURA_SETTLE_MS=3000 timeout 240 ./run.sh rz-$s-$v-win32 $v win32 redimensionar rz-$s-$v-w-$(date +%s) >/dev/null 2>&1 || kill_left
  done
done
echo fim
