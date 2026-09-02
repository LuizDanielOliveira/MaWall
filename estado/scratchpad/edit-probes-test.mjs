import { readFileSync, writeFileSync } from "node:fs";
const path = "services/external-watchdog/test/probes.test.mjs";
let src = readFileSync(path, "utf8");
const replaceOnce = (from, to) => {
  const idx = src.indexOf(from);
  if (idx < 0 || src.indexOf(from, idx + 1) >= 0) throw new Error("bloco nao unico: " + from.slice(0, 60));
  src = src.slice(0, idx) + to + src.slice(idx + from.length);
};
replaceOnce(`  // O backup semeado terminou as 06:00 e a tag nova so passou a ser esperada
  // AGORA (12:00): e o ultimo backup legitimo da versao anterior, nao uma
  // mistura de versoes. Quem acusa a frota errada sao os seis checks acima.
`, `  // O backup semeado carrega a versao anterior e continua VERDE: o contrato de
  // deploy exclui o job do rollout, entao a versao dele nao e identidade de
  // release (ver runBackupProbe). Quem acusa a frota errada sao os seis checks
  // acima.
`);
const start = src.indexOf(`test("a backup finished AFTER the release became expected, with another SHA, is a real divergence"`);
const end = src.indexOf(`/**\n * Publicacao em andamento: a frota troca de versao servico a servico`);
if (start < 0 || end < 0 || end < start) throw new Error("teste antigo nao encontrado");
src = src.slice(0, start) + `/**
 * O BACKUP NAO PORTA IDENTIDADE DE RELEASE — medido em producao em 02/09/2026.
 *
 * \`deploy/railway/RELEASE_TRIGGER.md\` EXCLUI \`db-backup\` do rollout: o job so e
 * reconstruido quando o motor dele muda, e um release comum nao deve reinicia-lo.
 * Ate esta prova o check exigia do manifest o \`--tag\` do vigia, com uma regua
 * temporal que so fechava se o job subisse a cada release. As 04:01 de 02/09
 * \`backup-r2\` abriu SEV2 RELEASE_IDENTITY_DIVERGED com \`versão=c1ccaabd\`
 * (ultimo build do job, 24/08) contra \`versão esperada=ea370077\` (a frota) — e
 * \`git diff c1ccaabd..main -- services/db-backup/src deploy/railway/db-backup\`
 * era VAZIO. O mesmo argumento que tirou o \`synthetic-monitor\` desta cobranca
 * em 24/08: versao atrasada POR DESENHO vira log, nunca sirene.
 */
test("a backup carrying another release SHA is never mixed versions: the deploy contract excludes the job, and the drift goes to the log", async () => {
  const expected = "f".repeat(40);
  const environment = enabledEnvironment({
    CF_VERSION_METADATA: {
      ...enabledEnvironment().CF_VERSION_METADATA,
      tag: expected,
    },
  });
  seedBackup(environment.BACKUPS);
  // A versao nova passou a ser esperada ANTES de o backup (06:00) terminar —
  // exatamente o caso que a regua temporal antiga chamava de "divergencia de
  // verdade".
  environment.WATCHDOG_STATE.values.set(
    "release:production:first-seen",
    JSON.stringify({
      version: 1,
      releaseSha: expected,
      at: "2026-08-12T05:00:00.000Z",
    }),
  );
  const deliveries = [];
  const linhas = [];
  const original = console.log;
  console.log = (...args) => linhas.push(args.map(String).join(" "));
  let results;
  try {
    results = await runDueProbes(readWatchdogConfig(environment), {
      now: NOW,
      force: true,
      fetcher: healthyFetcher({
        override: async (url, init) => {
          if (!url.startsWith("https://discord.com/api/webhooks/")) return null;
          deliveries.push(JSON.parse(init.body).content);
          return new Response(null, { status: 204 });
        },
      }),
    });
  } finally {
    console.log = original;
  }
  const backup = results.find((result) => result.check === "backup-r2");
  assert.equal(backup.ok, true);
  assert.equal(backup.code, "OK");
  // A versao do backup nao e mais campo do veredito: nada para o alerta ler.
  assert.equal(backup.releaseSha, undefined);
  assert.equal(
    deliveries.some((content) => content.includes("verificação=backup-r2")),
    false,
    "o backup nao pode virar alerta por versao",
  );

  const deriva = linhas
    .map((linha) => {
      try {
        return JSON.parse(linha);
      } catch {
        return null;
      }
    })
    .filter((entry) => entry?.event === "WATCHDOG_BACKUP_RELEASE_DRIFT");
  assert.equal(deriva.length, 1);
  assert.equal(deriva[0].check, "backup-r2");
  assert.equal(deriva[0].releaseSha, SHA);
  assert.equal(deriva[0].expectedReleaseSha, expected);
  assert.equal(deriva[0].backupFinishedAt, "2026-08-12T06:00:00.000Z");
});

test("a backup on the expected release writes no drift log", async () => {
  const environment = enabledEnvironment();
  seedBackup(environment.BACKUPS);
  const linhas = [];
  const original = console.log;
  console.log = (...args) => linhas.push(args.map(String).join(" "));
  let results;
  try {
    results = await runDueProbes(readWatchdogConfig(environment), {
      now: NOW,
      force: true,
      fetcher: healthyFetcher(),
    });
  } finally {
    console.log = original;
  }
  assert.equal(results.find((result) => result.check === "backup-r2").ok, true);
  assert.equal(
    linhas.some((linha) => linha.includes("WATCHDOG_BACKUP_RELEASE_DRIFT")),
    false,
  );
});

` + src.slice(end);
writeFileSync(path, src);
console.log("probes.test.mjs editado");
