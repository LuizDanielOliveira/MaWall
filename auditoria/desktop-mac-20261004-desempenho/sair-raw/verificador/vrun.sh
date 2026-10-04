#!/usr/bin/env bash
# Verificador: uma execução de saída do MaWall no Electron 44.4.4 real.
# uso: vrun.sh <rotulo> <atual|b4|b3> <win32|darwin> <cenario> <ok|hold|offline|prod> <expectativa> [VAR=valor ...] [-- args extras]
# expectativa: limpo | caixa-na-operacao | guarda:<n> | defeito
V=/c/Users/Luiz/Documents/GitHub/MaWall/auditoria/desktop-mac-20261004-desempenho/sair-raw/verificador
R=$(dirname "$V")
DESK=/c/Users/Luiz/Documents/GitHub/MaWall/restaurant-os/apps/desktop
E=$DESK/node_modules/electron/dist/electron.exe
LABEL=$1; WHICH=$2; PLAT=$3; SCEN=$4; PANEL=$5; EXPECT=$6; shift 6
case "$WHICH" in
  atual) APP=$DESK;;
  b4) APP=$V/ctrl-b4;;
  b3) APP=$V/ctrl-b3;;
  *) echo "versao? $WHICH"; exit 2;;
esac
EXTRA=()
unset V_NOHOOK V_UNLOAD V_PRINT V_DELAY
while [ $# -gt 0 ]; do
  if [ "$1" = "--" ]; then shift; EXTRA=("$@"); break; fi
  export "$1"; shift
done
PROFILE=$R/profile-v-$LABEL
rm -rf "$PROFILE"; rm -f "$V/out/$LABEL.log" "$V/out/$LABEL.second.log" "$V/out/$LABEL.saida.log"
HASH=$(cat "$APP"/src/*.cjs | sha256sum | cut -c1-12)
export V_LABEL=$LABEL V_APP=$(cygpath -w "$APP") V_PLATFORM=$PLAT V_SCEN=$SCEN V_PANEL=$PANEL
export V_USERDATA=$(cygpath -w "$PROFILE") V_LOG=$(cygpath -w "$V/out/$LABEL.log") V_LOG2=$(cygpath -w "$V/out/$LABEL.second.log")
export NODE_OPTIONS="--require=$(cygpath -w "$V/vhook.cjs")"
START=$(date +%s%3N)
timeout 60 "$E" "$(cygpath -w "$APP")" "--v-run=$LABEL" "${EXTRA[@]}" >/dev/null 2>"$V/out/$LABEL.stderr.txt"
CODE=$?
END=$(date +%s%3N)
unset NODE_OPTIONS
# Nada fica rodando: o processo principal (marcado com --v-run) e qualquer filho dele.
LEFT=$(powershell.exe -NoProfile -NonInteractive -Command "\$all = Get-CimInstance Win32_Process -Filter \"Name='electron.exe'\"; \$main = @(\$all | Where-Object { \$_.CommandLine -like '*--v-run=*' }); \$ids = @(\$main | ForEach-Object { \$_.ProcessId }); \$kids = @(\$all | Where-Object { \$ids -contains \$_.ParentProcessId }); foreach (\$p in \$main + \$kids) { Stop-Process -Id \$p.ProcessId -Force -ErrorAction SilentlyContinue }; '' + \$main.Count + '/' + \$kids.Count" | tr -d '\r')
SAIDA=$(find "$PROFILE" -name 'mawall-saida.log' 2>/dev/null | head -1)
[ -n "$SAIDA" ] && cp "$SAIDA" "$V/out/$LABEL.saida.log"
rm -rf "$PROFILE"
"/c/Users/Luiz/.mawall-toolchain/node-v22.23.3-win-x64/node.exe" "$(cygpath -w "$V/vsum.mjs")" "$LABEL" "$WHICH" "$PLAT" "$SCEN" "$PANEL" "$EXPECT" "$CODE" "$((END-START))" "$HASH" "${LEFT:-0}"
