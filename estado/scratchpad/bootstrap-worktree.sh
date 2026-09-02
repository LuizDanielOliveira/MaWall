#!/usr/bin/env bash
# Prepara um worktree do MaWall para rodar typecheck, lint e testes.
# Uso: bash bootstrap-worktree.sh <caminho-do-worktree>
set -euo pipefail
WT="$1"
cd "$WT/restaurant-os"
pnpm install --frozen-lockfile --offline --ignore-scripts > /tmp/bootstrap-install.log 2>&1 || { tail -20 /tmp/bootstrap-install.log; exit 1; }
DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:5432/mawall_bootstrap_placeholder?schema=public" pnpm --filter api db:generate > /tmp/bootstrap-prisma.log 2>&1 || { tail -20 /tmp/bootstrap-prisma.log; exit 1; }
for p in help-catalog contracts money-core offline-sync api-client; do
  pnpm --filter "@restaurant-os/$p" build > "/tmp/bootstrap-build-$p.log" 2>&1 || { echo "build falhou: $p"; tail -20 "/tmp/bootstrap-build-$p.log"; exit 1; }
done
echo "bootstrap ok: $WT"
