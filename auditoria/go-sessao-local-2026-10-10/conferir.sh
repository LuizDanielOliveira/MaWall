#!/usr/bin/env bash
# Conferencia independente do que a sessao local de 10/10/2026 afirma sobre o GO.
#
# Nao toca a producao e nao precisa de credencial: tudo sai do Git e dos
# arquivos versionados. Roda em Linux, macOS ou Git Bash, de qualquer pasta do
# repositorio, com a `main` atualizada (`git fetch origin`).
#
#   bash auditoria/go-sessao-local-2026-10-10/conferir.sh
#
# As checagens de JSON usam `node` (qualquer versao recente). As marcadas
# [22.23.3] pedem o Node exato do projeto; a marcada [rede] pede `pnpm install`
# e o registry. Sem o requisito, a checagem sai PULADA, nunca OK.
# Saida 0 = nenhuma FALHA.

set -u
cd "$(git rev-parse --show-toplevel)" || exit 2

GO=d6a68ddfbc7e60f550044540ec30e327522be0c3      # squash da PR #422 na main
DEPS=00403de6645bbcc22200baa092daf44e15596030    # squash da PR #427 (so dependencias)
ANTES=51edf937fc3ef7bb50b05825ec472b9d32baf768   # main antes das duas
ATESTADO=15e0a1062f7921cfd9ed51fe0a4f7f0c572bc6c7
EVID=restaurant-os/docs/releases/evidence
ATESTACAO=$EVID/gate/20261010T212852Z-$ATESTADO.json
RECIBO=$EVID/migration-convergence-00403de6-2026-10-10.json
RECIBO_SHA=4f5cbad7b71e2e054d285ee1b516570da5703142953e7ee9913dd1209e1b6d17
PRISMA=restaurant-os/services/api/prisma

ok=0; falha=0; pulada=0
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

passo() {
  local nome="$1"; shift
  if "$@" >"$tmp/saida" 2>&1; then
    echo "OK      $nome"; ok=$((ok + 1))
  else
    echo "FALHA   $nome"; sed 's/^/          /' "$tmp/saida" | tail -n 10; falha=$((falha + 1))
  fi
}
pular() { echo "PULADA  $1 ($2)"; pulada=$((pulada + 1)); }
sha256() { if command -v sha256sum >/dev/null; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi; }
node_exato() { command -v node >/dev/null && [ "$(node -v)" = "v22.23.3" ]; }

# Checagens de JSON, num arquivo so para nao brigar com aspas do shell.
cat >"$tmp/json.cjs" <<'JS'
const fs = require("fs");
const [, , qual, ...args] = process.argv;
const ler = (caminho) => JSON.parse(fs.readFileSync(caminho, "utf8"));
const checks = {
  atestacao([arquivo, commit]) {
    const a = ler(arquivo);
    const faixas = ["programTruth", "semgrep", "dependencyAudit", "secretScan"];
    console.log(a.result, a.gate.steps.length, JSON.stringify(a.problems));
    return (
      a.result === "PASS" && a.problems.length === 0 && a.commit === commit &&
      a.gate.steps.length === 53 && a.gate.steps.every((s) => s.status === "OK") &&
      faixas.every((f) => a.lanes[f].status === "PASS")
    );
  },
  recibo([arquivo, alvo]) {
    const p = ler(arquivo);
    console.log(p.status, p.checks.length, p.migrationLedger.count);
    return (
      p.status === "PASS" && p.targetSha === alvo && p.migrationLedger.count === 298 &&
      p.checks.length === 7 && p.checks.every((c) => c.status === "PASS") &&
      p.serverStopped === true && p.clusterRemoved === true
    );
  },
  manifesto([arquivo, alvo]) {
    const m = ler(arquivo);
    console.log(JSON.stringify(m.migrationPolicy), m.schemaActual.migrationCount);
    return (
      m.migrationPolicy.baseSha === alvo && m.migrationPolicy.rollbackTargetSha === alvo &&
      m.schemaActual.migrationCount === 298
    );
  },
  inventario([arquivo, alvo]) {
    const i = ler(arquivo);
    const apps = ["api", "kafka-consumer", "worker", "worker-analytics", "worker-outbound", "web", "menu"];
    console.log(i.capturedAt, i.state, i.findings.length);
    return (
      i.expectedDeploymentSha === alvo &&
      apps.every((k) => i.services[k].currentDeployment.gitSha === alvo &&
        i.services[k].currentDeployment.status === "SUCCESS")
    );
  },
  baseline([antes, depois]) {
    const a = ler(antes).entries, b = ler(depois).entries;
    const mudaram = Object.keys(b).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
    console.log(mudaram.join(", "));
    return (
      mudaram.length === 7 && mudaram.every((k) => k.endsWith(":/login")) &&
      Object.keys(a).length === Object.keys(b).length
    );
  },
};
process.exit(checks[qual](args) ? 0 : 1);
JS
json() { node "$tmp/json.cjs" "$@"; }
extrair() { git show "$1:$2" >"$3"; }

echo "== 1. Historico da main =="
passo "o commit do GO existe" git cat-file -e "$GO^{commit}"
passo "o GO esta na origin/main" git merge-base --is-ancestor "$GO" origin/main
passo "o pai do GO e o commit das dependencias (#427)" test "$(git rev-parse "$GO^")" = "$DEPS"
passo "o pai das dependencias e a main de antes" test "$(git rev-parse "$DEPS^")" = "$ANTES"

echo "== 2. Atestacao do gate =="
extrair "$GO" "$ATESTACAO" "$tmp/atestacao.json"
passo "a atestacao diz PASS, 53/53 e as quatro faixas exigidas" json atestacao "$tmp/atestacao.json" "$ATESTADO"
if node_exato; then
  passo "[22.23.3] gate:verify-attestation aceita o commit do GO" bash -c "cd restaurant-os && node scripts/gate-verify-attestation.mjs $GO"
  passo "[22.23.3] gate:audit-main: nada sem atestacao" bash -c "cd restaurant-os && node scripts/gate-audit-main.mjs"
else
  pular "gate:verify-attestation e gate:audit-main" "precisa do Node 22.23.3"
fi

echo "== 3. Convergencia do rollback =="
passo "schema, migrations e lockfile iguais entre as dependencias e o GO" \
  test -z "$(git diff --name-only "$DEPS" "$GO" -- "$PRISMA/schema.prisma" "$PRISMA/migrations" restaurant-os/pnpm-lock.yaml)"
passo "298 migrations na arvore do GO" \
  test "$(git ls-tree -d --name-only "$GO" "$PRISMA/migrations/" | wc -l | tr -d ' ')" = 298
extrair "$GO" "$RECIBO" "$tmp/recibo.json"
passo "o sha256 do recibo e o fixado" test "$(sha256 "$tmp/recibo.json")" = "$RECIBO_SHA"
passo "o gate fixa esse mesmo sha256" bash -c "git show '$GO:restaurant-os/scripts/lib/migration-convergence.mjs' | grep -q '$RECIBO_SHA'"
passo "o recibo diz PASS, alvo 00403de6, 298 migrations e os 7 grupos" json recibo "$tmp/recibo.json" "$DEPS"
extrair "$GO" restaurant-os/docs/releases/rel-00-beta-candidate.json "$tmp/manifesto.json"
passo "manifesto: base e alvo de rollback em 00403de6, schema 298" json manifesto "$tmp/manifesto.json" "$DEPS"
extrair "$GO" restaurant-os/docs/releases/rel-00-railway-inventory-2026-08-20.json "$tmp/inventario.json"
passo "inventario: os 7 servicos de aplicacao em 00403de6 e SUCCESS" json inventario "$tmp/inventario.json" "$DEPS"

echo "== 4. Semgrep: so comentarios =="
passo "o motion do login mudou so em linhas de comentario" \
  test -z "$(git diff -U0 "$ANTES" "$GO" -- restaurant-os/apps/web/src/auth/brand-motion/player.ts | grep -E '^[+-][^+-]' | grep -vE '^[+-][[:space:]]*(//|\*)')"
passo "14 anotacoes com id das regras do projeto" \
  test "$(git grep -hE 'nosemgrep: mawall\.' "$GO" -- restaurant-os | wc -l | tr -d ' ')" = 14

echo "== 5. Linha de base do navegador: so /login =="
for tema in web-browser-quality.json web-browser-quality.dark.json; do
  extrair "$DEPS" "restaurant-os/scripts/baselines/$tema" "$tmp/antes-$tema"
  extrair "$GO" "restaurant-os/scripts/baselines/$tema" "$tmp/depois-$tema"
  passo "$tema: mudaram exatamente as 7 entradas de /login" json baseline "$tmp/antes-$tema" "$tmp/depois-$tema"
done

echo "== 6. Dependencias e ferramentas =="
passo "a guarda do brace-expansion e o teste dela existem no GO" bash -c "
  git cat-file -e '$GO:restaurant-os/scripts/check-brace-expansion-safety.mjs' &&
  git cat-file -e '$GO:restaurant-os/scripts/tests/brace-expansion-safety.test.mjs'"
if node_exato; then
  passo "[22.23.3] a guarda passa na arvore atual" bash -c "cd restaurant-os && node scripts/check-brace-expansion-safety.mjs"
  extrair "$ANTES" restaurant-os/pnpm-lock.yaml "$tmp/pnpm-lock.yaml"
  extrair "$ANTES" restaurant-os/pnpm-workspace.yaml "$tmp/pnpm-workspace.yaml"
  passo "[22.23.3] a guarda REPROVA contra os arquivos da main de antes" bash -c "
    cd restaurant-os && ! node scripts/check-brace-expansion-safety.mjs --lockfile='$tmp/pnpm-lock.yaml' --workspace='$tmp/pnpm-workspace.yaml'"
  passo "[22.23.3] testes do roteiro, da guarda e do manifesto" bash -c "
    cd restaurant-os && node --test scripts/tests/sessao-local-go.test.mjs scripts/tests/brace-expansion-safety.test.mjs scripts/tests/release-candidate.test.mjs scripts/tests/release-rehearsal.test.mjs"
  passo "[22.23.3] Program Truth ancorado e coerente" bash -c "cd restaurant-os && node scripts/check-program-truth.mjs"
  passo "[22.23.3] schemaActual do manifesto confere com a arvore" bash -c "cd restaurant-os && node scripts/release-manifest.mjs schema-actual"
else
  pular "guarda, testes, Program Truth e schemaActual" "precisa do Node 22.23.3"
fi
if node_exato && [ -d restaurant-os/node_modules ] && command -v pnpm >/dev/null; then
  passo "[rede] pnpm audit sem alerta moderado ou maior" bash -c "cd restaurant-os && pnpm audit --audit-level=moderate"
else
  pular "pnpm audit" "precisa de pnpm install e do registry"
fi

echo "== 7. Recibos de producao versionados =="
for arquivo in \
  producao-identidade-ledger-2026-10-10.md \
  refund-deadletter-leitura-producao-2026-10-10.md \
  capacidades-publicas-alinhadas-2026-10-10.md \
  migration-convergence-00403de6-2026-10-10.md \
  railway-inventory-00403de6-2026-10-10.json \
  recovery-backups-readonly-2026-10-10T18-49-44-502Z.json; do
  passo "existe $arquivo" git cat-file -e "$GO:$EVID/$arquivo"
done
passo "nenhuma URL de banco com senha nos recibos de 10/10" bash -c "
  ! git grep -nE 'postgres(ql)?://[^/[:space:]\"]+:[^@[:space:]\"]+@' $GO -- '$EVID/*2026-10-10*'"

echo
echo "resultado: $ok OK, $falha FALHA, $pulada PULADA"
[ "$falha" -eq 0 ]
