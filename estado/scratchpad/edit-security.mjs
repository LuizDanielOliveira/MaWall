import { readFileSync, writeFileSync } from "node:fs";
const path = ".github/workflows/security.yml";
let src = readFileSync(path, "utf8");
const replaceOnce = (from, to) => {
  const idx = src.indexOf(from);
  if (idx < 0 || src.indexOf(from, idx + 1) >= 0) throw new Error("bloco nao unico: " + from.slice(0, 60));
  src = src.slice(0, idx) + to + src.slice(idx + from.length);
};
replaceOnce(`  # min/mes dos 2.000 do plano privado (7,5%). \`dast-baseline\` fica FORA da ronda
  # de proposito — ele bate em PRODUCAO e usa somente o alvo canonico fixo.
  schedule:
`, `  # min/mes dos 2.000 do plano privado (7,5%). \`dast-baseline\` fica FORA da ronda
  # de proposito — ele bate em PRODUCAO e usa somente o alvo canonico fixo.
  #
  # A RONDA NAO TEM DIFF. \`schedule\`, como \`workflow_dispatch\`, nao traz
  # \`github.event.before\`; o planner (\`scripts/gate-local.mjs\`) roteia os dois
  # como "sem intervalo": Semgrep inteiro no job obrigatorio e \`secret_scan\`
  # false — a varredura do commit fica com o job \`secret-scan\` abaixo. A
  # primeira ronda (02/09/2026, run 547) caiu exatamente nessa lacuna: Semgrep
  # verde e o passo por intervalo morto em \`git cat-file -e ^{commit}\` com
  # \`BASE_SHA\` vazio. O passo agora tambem recusa base vazia com motivo dito.
  schedule:
`);
replaceOnce(`          readonly TRUFFLEHOG_IMAGE="ghcr.io/trufflesecurity/trufflehog:3.95.2@sha256:49d1c4fbbc580aac487ac7cb0517bb085826bd352d7578d62bb4c0c6b7205075"

          for revision in "$BASE_SHA" "$HEAD_SHA"; do
`, `          readonly TRUFFLEHOG_IMAGE="ghcr.io/trufflesecurity/trufflehog:3.95.2@sha256:49d1c4fbbc580aac487ac7cb0517bb085826bd352d7578d62bb4c0c6b7205075"

          # Sem base nao ha intervalo, e \`git cat-file -e ^{commit}\` morre com
          # uma mensagem que nao explica nada (run 547, 02/09/2026). O planner
          # e quem desliga este passo para ronda e dispatch; se ele ligou sem
          # base, a falha e dele e precisa ser dita com esse nome.
          if [ -z "\${BASE_SHA:-}" ]; then
            echo "::error title=Varredura por intervalo sem base::BASE_SHA vazio no evento \${GITHUB_EVENT_NAME}. Este passo so existe para pull_request, merge_group e push; ronda e dispatch usam o job 'secret-scan'. O planner (gate-local.mjs) deveria ter deixado secret_scan=false aqui."
            exit 1
          fi

          for revision in "$BASE_SHA" "$HEAD_SHA"; do
`);
writeFileSync(path, src);
console.log("security.yml editado");
