#!/usr/bin/env bash
# Impressao da arvore do produto (restaurant-os): diff rastreado contra HEAD +
# caminho e sha256 de cada arquivo nao rastreado e nao ignorado. Igual antes e
# depois = a prova rodou numa arvore so.
cd /c/Users/Luiz/Documents/GitHub/MaWall
{
  git rev-parse HEAD
  git diff HEAD --binary -- restaurant-os
  git ls-files --others --exclude-standard -- restaurant-os | sort | while read -r f; do printf '%s %s\n' "$(sha256sum "$f" | cut -d' ' -f1)" "$f"; done
} | sha256sum | cut -d' ' -f1
