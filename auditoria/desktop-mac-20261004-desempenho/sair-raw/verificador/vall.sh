#!/usr/bin/env bash
# Verificador: tudo em sequência (nunca em paralelo: a máquina é a do dono).
V=/c/Users/Luiz/Documents/GitHub/MaWall/auditoria/desktop-mac-20261004-desempenho/sair-raw/verificador
H() { echo "hash-arvore $(date +%T) $(cat /c/Users/Luiz/Documents/GitHub/MaWall/restaurant-os/apps/desktop/src/*.cjs | sha256sum | cut -c1-12)"; }
H
bash "$V/vmatrix.sh" atual r23 2 ambos > "$V/out/matrix-r23.txt" 2>&1; H
bash "$V/vrapid.sh" atual rapido-win 20 win32 > "$V/out/rapido-win.txt" 2>&1; H
bash "$V/vrapid.sh" atual rapido-mac 20 darwin > "$V/out/rapido-mac.txt" 2>&1; H
bash "$V/vguard.sh" g > "$V/out/guarda.txt" 2>&1; H
bash "$V/vmatrix.sh" b4 c4 1 ambos defeito > "$V/out/controle-b4.txt" 2>&1; H
bash "$V/vmatrix.sh" b3 c3 1 win32 defeito > "$V/out/controle-b3.txt" 2>&1; H
echo FIM-TUDO
