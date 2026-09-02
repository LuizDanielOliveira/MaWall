import { readFileSync, writeFileSync } from "node:fs";
const path = "services/external-watchdog/src/probes.mjs";
let src = readFileSync(path, "utf8");
const replaceOnce = (from, to) => {
  const idx = src.indexOf(from);
  if (idx < 0 || src.indexOf(from, idx + 1) >= 0) throw new Error("bloco nao unico: " + from.slice(0, 60));
  src = src.slice(0, idx) + to + src.slice(idx + from.length);
};

replaceOnce(`  Object.freeze({
    check: "backup-r2",
    intervalMs: HOUR,
    code: "BACKUP_UNAVAILABLE",
    identityBearing: true,
    definition: (config) =>
      fingerprint(
        config.backupPrefix,
        "manifest",
        \`expected=\${config.expectedReleaseSha}\`,
        \`\${HOUR}\`,
      ),
    run: runBackupProbe,
  }),
`, `  // O backup NAO porta identidade de release — ver \`runBackupProbe\`. Por isso
  // a tag do vigia saiu da impressao digital: ela deixou de ser parte da
  // pergunta que esta sonda faz.
  Object.freeze({
    check: "backup-r2",
    intervalMs: HOUR,
    code: "BACKUP_UNAVAILABLE",
    identityBearing: false,
    definition: (config) =>
      fingerprint(config.backupPrefix, "manifest", \`\${HOUR}\`),
    run: runBackupProbe,
  }),
`);

const tailStart = src.indexOf(`  // BACKUP DA VERSAO ANTERIOR NAO E "VERSOES MISTURADAS".`);
const tailEnd = src.indexOf(`\n}\n\nfunction httpProbe(`);
if (tailStart < 0 || tailEnd < 0 || tailEnd < tailStart) throw new Error("cauda de runBackupProbe nao encontrada");
src = src.slice(0, tailStart) + `  // O BACKUP NAO PORTA IDENTIDADE DE RELEASE — O CONTRATO DE DEPLOY MANDA.
  //
  // \`deploy/railway/RELEASE_TRIGGER.md\` EXCLUI \`db-backup\` do rollout, com
  // justificativa propria: e um cron de continuidade independente, reconstruido
  // so quando \`services/db-backup/src/**\` ou a imagem dele mudam, e "um release
  // comum nao deve iniciar um dump extraordinario nem reiniciar o job". Logo o
  // \`gitSha\` do manifest fica atras da frota POR DESENHO, e nenhuma janela
  // alcanca isso — o mesmo argumento que tirou o \`synthetic-monitor\` desta
  // cobranca em 24/08/2026 (\`noteHeartbeatReleaseDrift\` em \`ingest.mjs\`).
  //
  // Ate 02/09/2026 este check exigia do manifest o \`--tag\` do vigia, com uma
  // regua temporal ("backup concluido ANTES de a tag ser esperada e o ultimo da
  // versao anterior") que so fechava se o job fosse reconstruido a cada
  // release. Ele nao e. Medido em producao em 02/09, 04:01: \`backup-r2\` abriu
  // SEV2 RELEASE_IDENTITY_DIVERGED com \`versão=c1ccaabd\` (ultimo build do job,
  // de 24/08) contra \`versão esperada=ea370077\` (a frota), e
  // \`git diff c1ccaabd..main -- services/db-backup/src deploy/railway/db-backup\`
  // era VAZIO: o motor de backup no ar era byte a byte o do HEAD. Um SEV2 sem
  // acao possivel so ensina o dono a ignorar o proximo.
  //
  // O que CONTINUA vigiado, sem afrouxar nada: \`gitSha\` precisa ser um SHA-40
  // (\`validateBackupManifest\`, senao BACKUP_CORRUPT), o dump precisa ser
  // recente (BACKUP_STALE), integro e no prefixo canonico. A versao vira LOG,
  // para a deriva ficar visivel a quem procurar sem acordar ninguem.
  noteBackupReleaseDrift(manifest, config, release, now);
  return { deploymentId: manifest.deploymentId };
}

function noteBackupReleaseDrift(manifest, config, release, now) {
  if (manifest.releaseSha === config.expectedReleaseSha) return;
  console.log(
    JSON.stringify({
      event: "WATCHDOG_BACKUP_RELEASE_DRIFT",
      check: "backup-r2",
      releaseSha: manifest.releaseSha,
      expectedReleaseSha: config.expectedReleaseSha,
      backupFinishedAt: new Date(manifest.finishedAt).toISOString(),
      // Publicacao em andamento continua distinguivel no log, mesmo sem mudar
      // desfecho: e a diferenca entre "o proximo dump ja vem novo" e "o job
      // nao foi reconstruido de proposito".
      withinReleaseTransition: withinReleaseTransition(release, now),
    }),
  );` + src.slice(tailEnd);

replaceOnce(`  // A sonda ja decidiu que a identidade deste sinal e a da versao ANTERIOR e
  // que isso e esperado (ver runBackupProbe). So ela pode dizer isso, e so
  // com o carimbo de tempo a favor.
  if (detail?.identityDeferred === true) return;
`, ``);

replaceOnce(` * Servico sem entrada (o backup, por exemplo, cujo dump vem de um servico que
 * o roster de release EXCLUI) cai na tag: nunca em "qualquer coisa serve".
`, ` * Servico sem entrada cai na tag: nunca em "qualquer coisa serve". (O backup
 * nao passa por aqui: o contrato de deploy o exclui do rollout, e a versao
 * dele e log, nao veredito — ver \`runBackupProbe\`.)
`);

writeFileSync(path, src);
console.log("probes.mjs editado");
