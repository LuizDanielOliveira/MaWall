import { readFileSync, writeFileSync } from "node:fs";
const edits = [
  ["docs/runbooks/observability-watchdog.md",
`O Worker usa o \`tag\` de \`CF_VERSION_METADATA\` como SHA esperado do candidato.
O deploy deve passar \`--tag <git-sha-completo>\`; tag ausente ou fora do formato
impede a ativacao. Todo sinal que carrega identidade (fleet/version da API,
health/version de admin e menu, manifest de backup e heartbeat synthetic) deve
publicar exatamente esse SHA. Divergencia nunca vira verde: gera
\`RELEASE_IDENTITY_DIVERGED\` imediatamente, com gravidade SEV2 porque a venda
segue enquanto a mistura e resolvida.
`,
`O Worker usa o \`tag\` de \`CF_VERSION_METADATA\` como SHA esperado do candidato.
O deploy deve passar \`--tag <git-sha-completo>\`; tag ausente ou fora do formato
impede a ativacao. Todo sinal que carrega identidade (fleet/version da API,
health/version de admin e menu) deve publicar o SHA esperado — o da entrada do
servico no roster, ou a tag na falta dele. Divergencia nunca vira verde: gera
\`RELEASE_IDENTITY_DIVERGED\` imediatamente, com gravidade SEV2 porque a venda
segue enquanto a mistura e resolvida.

O manifest de backup e o heartbeat synthetic **nao** entram nessa cobranca, por
contrato: \`deploy/railway/RELEASE_TRIGGER.md\` exclui \`db-backup\` e
\`synthetic-monitor\` do rollout (cada um so e reconstruido quando o proprio
codigo muda), entao a versao deles fica atras da frota por desenho e nenhuma
janela alcanca isso. A deriva vira log — \`WATCHDOG_BACKUP_RELEASE_DRIFT\` e
\`WATCHDOG_HEARTBEAT_RELEASE_DRIFT\` — sem acordar ninguem. O synthetic saiu em
24/08/2026; o backup em 02/09/2026, depois de um SEV2 \`backup-r2\` com
\`versão=c1ccaabd\` (ultimo build do job) contra \`versão esperada=ea370077\` (a
frota) enquanto \`git diff c1ccaabd..main -- services/db-backup/src\` era vazio.
O que o \`gitSha\` do manifest continua obrigado a ser e um SHA-40 valido, senao
\`BACKUP_CORRUPT\`.
`],
  ["services/external-watchdog/README.md",
`4. **Um verde pertence a um release — e o release chega por servico.** O tag
   SHA-40 da version metadata continua sendo a identidade do deploy, mas a
   expectativa de cada superficie vem de \`WATCHDOG_RELEASE_ROSTER\` (ver abaixo).
   Superficie servindo algo que nao e a entrada dela falha como
   \`RELEASE_IDENTITY_DIVERGED\` na primeira observacao.
`,
`4. **Um verde pertence a um release — e o release chega por servico.** O tag
   SHA-40 da version metadata continua sendo a identidade do deploy, mas a
   expectativa de cada superficie vem de \`WATCHDOG_RELEASE_ROSTER\` (ver abaixo).
   Superficie servindo algo que nao e a entrada dela falha como
   \`RELEASE_IDENTITY_DIVERGED\` na primeira observacao. Quem o contrato de
   deploy EXCLUI do rollout (\`synthetic-monitor\` desde 24/08, \`db-backup\`
   desde 02/09) nao e cobrado por versao: a deriva vira log
   (\`WATCHDOG_*_RELEASE_DRIFT\`), porque um SEV2 sem acao possivel ensina a
   ignorar o proximo.
`],
];
for (const [path, from, to] of edits) {
  let src = readFileSync(path, "utf8");
  const idx = src.indexOf(from);
  if (idx < 0 || src.indexOf(from, idx + 1) >= 0) throw new Error(path + ": bloco nao unico");
  src = src.slice(0, idx) + to + src.slice(idx + from.length);
  writeFileSync(path, src);
  console.log(path + " editado");
}
