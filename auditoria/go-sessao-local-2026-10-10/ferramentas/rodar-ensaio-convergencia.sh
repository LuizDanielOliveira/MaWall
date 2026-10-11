#!/bin/bash
# Roda o ensaio de convergencia do candidato num clone Linux do repositorio.
set -euo pipefail
CANDIDATE="$1"
REPORT="$2"
git config --global --add safe.directory '*'
echo "[drill] clonando $CANDIDATE"
git clone --quiet --shared --no-checkout /repo /work/MaWall
cd /work/MaWall
git checkout --quiet "$CANDIDATE"
cd restaurant-os
echo "[drill] instalando dependencias (lockfile congelado)"
pnpm install --frozen-lockfile 2>&1 | tail -n 4
echo "[drill] build dos pacotes e client Prisma"
pnpm build:packages >/dev/null
# Prisma 7 carrega a configuracao antes de gerar; URL so sintatica, como no gate.
DATABASE_URL=postgresql://localhost:5432/mawall_gate pnpm --filter api db:generate >/dev/null
echo "[drill] ensaio"
node scripts/drill-migration-convergence-local.mjs --postgres-bin /usr/lib/postgresql/16/bin --report "/out/$REPORT"
echo "[drill] saida $?"
