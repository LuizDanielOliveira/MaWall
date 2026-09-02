#!/usr/bin/env bash
# Para cada markdown, lista os arquivos (fora node_modules/.git/.pnpm-store) que citam o basename.
cd /home/user/MaWall-wt/e0-arquivo-markdown
while read -r f; do
  b=$(basename "$f")
  # grep fixo pelo basename em todo o repositório rastreado
  refs=$(git grep -l -F -- "$b" -- ':!**/node_modules/**' ':!*.lock' 2>/dev/null | grep -v -F -x "$f" | tr '\n' ' ')
  echo "$f => ${refs:-<nenhum>}"
done < /tmp/claude-0/-home-user-MaWall/9204ac41-3662-5b8d-9308-c270589a85aa/scratchpad/md-inventory.txt
