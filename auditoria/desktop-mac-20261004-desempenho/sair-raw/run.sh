#!/usr/bin/env bash
# uso: run.sh <rotulo> <beta3|beta4|atual|copia:<pasta>> <win32|darwin> <cenario> <ok|hold|offline|prod> [VAR=valor ...] [-- args extras]
# Electron 44.4.4 real (apps/desktop/node_modules/electron/dist). Perfil novo por execução em
# sair-raw/profile-<rotulo>. Saída: out/<rotulo>.log (JSON por linha) e o código de saída.
R=/c/Users/Luiz/Documents/GitHub/MaWall/auditoria/desktop-mac-20261004-desempenho/sair-raw
E=/c/Users/Luiz/Documents/GitHub/MaWall/restaurant-os/apps/desktop/node_modules/electron/dist/electron.exe
LABEL=$1; WHICH=$2; PLAT=$3; SCEN=$4; PANEL=$5; shift 5
case "$WHICH" in
  beta3) MAIN="$R/src-beta3/src/main.cjs";;
  beta4) MAIN="$R/src-beta4/src/main.cjs";;
  atual) MAIN="/c/Users/Luiz/Documents/GitHub/MaWall/restaurant-os/apps/desktop/src/main.cjs";;
  copia:*) MAIN="$R/${WHICH#copia:}/src/main.cjs";;
esac
EXTRA=()
while [ $# -gt 0 ]; do
  if [ "$1" = "--" ]; then shift; EXTRA=("$@"); break; fi
  export "$1"; shift
done
mkdir -p "$R/out"
rm -rf "$R/profile-$LABEL"; rm -f "$R/out/$LABEL.log" "$R/out/$LABEL.second.log"
export SAIR_MAIN=$(cygpath -w "$MAIN") SAIR_PLATFORM=$PLAT SAIR_PATH=$SCEN SAIR_PANEL=$PANEL
export SAIR_USERDATA=$(cygpath -w "$R/profile-$LABEL") SAIR_LOG=$(cygpath -w "$R/out/$LABEL.log") SAIR_LOG2=$(cygpath -w "$R/out/$LABEL.second.log")
export NODE_OPTIONS="--require=$(cygpath -w "$R/app/hook.cjs")"
START=$(date +%s%3N)
timeout 90 "$E" "$(cygpath -w "$R/app")" "${EXTRA[@]}"
CODE=$?
END=$(date +%s%3N)
# Nada desta bancada fica rodando: qualquer processo com sair-raw na linha de comando sai.
powershell.exe -NoProfile -NonInteractive -Command "Get-CimInstance Win32_Process -Filter \"Name='electron.exe'\" | Where-Object { \$_.CommandLine -like '*sair-raw*' } | ForEach-Object { Stop-Process -Id \$_.ProcessId -Force -ErrorAction SilentlyContinue; 'morto ' + \$_.ProcessId }"
echo "$LABEL exit=$CODE ms=$((END-START))"
# Log de último recurso do MaWall (src/quit-guard.cjs): existir = uma exceção foi engolida na saída.
for f in $(find "$R/profile-$LABEL" -name 'mawall-saida.log' 2>/dev/null); do echo "$LABEL mawall-saida.log: $f"; sed 's/^/    /' "$f"; done
