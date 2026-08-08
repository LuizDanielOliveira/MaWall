#!/usr/bin/env bash
# Regrava as baselines da auditoria visual NO AMBIENTE DO CI.
#
# Por que isto existe: a baseline guarda geometria com tolerancia de 8px em
# largura, e fonte renderiza diferente entre sistemas operacionais. Uma baseline
# gravada no Windows reprova no ubuntu do CI em rotas que ninguem alterou —
# aconteceu em 03/08/2026, em `mobile:/app/floor`: um elemento 20px mais largo
# empurrava os de baixo 28px, e o CI ficou vermelho por dois dias sem que a
# aplicacao tivesse mudado.
#
# O CI e a autoridade. Depois de rodar isto, `pnpm check:web:browser` FALHA no
# Windows e PASSA no Linux — e e assim que tem de ser.
#
# Uso, a partir de restaurant-os/:
#   pnpm --filter @restaurant-os/web build   # o gate le apps/web/dist
#   bash scripts/record-browser-baseline.sh
#
# Requer Docker. O gate so usa modulos nativos do Node, entao o container nao
# precisa instalar o monorepo — basta Node e o mesmo Chrome do CI.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
IMAGE="mawall-gate:latest"

if [ ! -f "$REPO_ROOT/apps/web/dist/index.html" ]; then
  echo "apps/web/dist ausente — rode 'pnpm --filter @restaurant-os/web build' antes." >&2
  exit 1
fi

echo "==> construindo a imagem do ambiente do CI"
docker build -t "$IMAGE" -f - "$REPO_ROOT" <<'DOCKERFILE'
# Mesma versao EXATA de package.json#engines e dos workflows. A tag flutuante
# da major deixava a imagem que grava a baseline andar sozinha: a baseline
# compara geometria com tolerancia de 8px, entao trocar a minor do runtime por
# baixo dos panos vira vermelho de CI que nao aponta para nenhuma mudanca de
# codigo. `pnpm check:deploy-contract` reprova a divergencia — inclusive a tag
# escrita em comentario, como este bloco descobriu ao ser escrito.
FROM node:22.23.1-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl gnupg fonts-liberation libasound2 libatk-bridge2.0-0 \
      libatk1.0-0 libcups2 libdbus-1-3 libdrm2 libgbm1 libgtk-3-0 libnspr4 \
      libnss3 libxcomposite1 libxdamage1 libxfixes3 libxkbcommon0 libxrandr2 \
      xdg-utils \
 && curl -fsSL https://dl.google.com/linux/linux_signing_key.pub | gpg --dearmor -o /usr/share/keyrings/google-chrome.gpg \
 && echo "deb [arch=amd64 signed-by=/usr/share/keyrings/google-chrome.gpg] https://dl.google.com/linux/chrome/deb/ stable main" > /etc/apt/sources.list.d/google-chrome.list \
 && apt-get update && apt-get install -y --no-install-recommends google-chrome-stable \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /repo
DOCKERFILE

echo "==> gravando baseline clara e escura"
MSYS_NO_PATHCONV=1 docker run --rm -v "$REPO_ROOT:/repo" -w /repo "$IMAGE" sh -c '
  node scripts/check-web-browser-quality.mjs --update-baseline &&
  node scripts/check-web-browser-quality.mjs --theme=dark --update-baseline'

echo "==> verificando (duas passadas, para provar determinismo)"
MSYS_NO_PATHCONV=1 docker run --rm -v "$REPO_ROOT:/repo" -w /repo "$IMAGE" sh -c '
  node scripts/check-web-browser-quality.mjs &&
  node scripts/check-web-browser-quality.mjs --theme=dark'

echo "OK — baselines gravadas e verificadas no ambiente do CI."
