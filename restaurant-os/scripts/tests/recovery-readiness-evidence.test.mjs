import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  MAX_PRODUCTION_EVIDENCE_AGE_DAYS,
  assessProductionEvidence,
  restoreCoverageVerdict,
} from "../check-recovery-readiness.mjs";

/**
 * O AUDITOR DE RECUPERACAO ERA CEGO AO REAL.
 *
 * Ele so lia `artifacts/backups` — dumps LOCAIS, que so existem no clone de
 * quem rodou o drill a mao. Em 29/08/2026 isso o fazia reprovar assim:
 *
 *   "O drill cobriu 178 migrations e o repositorio tem 232.
 *    54 migrations nunca foram exercitadas num restore."
 *
 * A frase estava errada em duas pontas. O programa JA tinha restaurado
 * producao de verdade em 21/08 — do R2, cifrado, com 210 migrations e a
 * impressao digital financeira batendo em 371 metricas — e essa evidencia
 * estava VERSIONADA no repositorio, em `docs/releases/`. O auditor nao sabia
 * abrir aquela pasta. Media contra o ensaio mais fraco que tinha em maos e
 * chamava o resultado de veredito.
 *
 * O QUE ESTES TESTES GUARDAM. Nao e "o auditor le o arquivo" — isso a primeira
 * execucao ja mostraria. E o comportamento que NINGUEM verifica e que falha
 * para o lado errado quando quebra: a evidencia versionada VENCE. Um
 * `status: "VERIFIED"` de 21/08/2026 vai continuar dizendo "VERIFIED" em 2027,
 * e a unica coisa entre aquele arquivo e uma promessa quebrada num incidente e
 * a pergunta de idade. Por isso a funcao e pura e recebe o relogio: da para
 * provar o vencimento sem esperar 31 dias.
 */

const HORA = 3_600_000;
const DIA = 86_400_000;

const RESTORE_BASE = Object.freeze({
  schemaVersion: 2,
  status: "VERIFIED",
  environment: "production",
  finishedAt: "2026-08-21T19:56:32.132Z",
  rpoHours: 13.68,
  rtoSeconds: 34.3,
  sentinels: { migrations: "210" },
  migrationsMatch: true,
  financialFingerprintMatch: true,
  financialMetricsCompared: 371,
});

const VERIFY_BASE = Object.freeze({
  schemaVersion: 1,
  status: "VERIFIED",
  environment: "production",
  depth: "manifest",
  finishedAt: "2026-08-21T18:55:15.788Z",
  ageHours: 12.66,
  maxAgeHours: 30,
  notProven: ["PG_RESTORE_INTO_DATABASE"],
});

const restoreDoc = (overrides = {}) => ({
  file: "rel-00-restore-drill.json",
  data: { ...RESTORE_BASE, ...overrides },
});

/** O relogio parado logo depois do ensaio: nenhum destes testes envelhece. */
const logoDepois = Date.parse(RESTORE_BASE.finishedAt) + DIA;

test("evidencia REL-00 fresca de producao vira RPO e RTO MEDIDOS", () => {
  const { restore, backupVerify, problems } = assessProductionEvidence(
    [restoreDoc(), { file: "rel-00-backup-verify.json", data: VERIFY_BASE }],
    logoDepois,
  );

  assert.deepEqual(problems, []);
  assert.equal(restore.counts, true);
  assert.equal(restore.rpoHours, 13.68);
  // O RTO chega em segundos no arquivo e sai em ms para o relatorio.
  assert.equal(restore.rtoMs, 34_300);
  // `sentinels.migrations` e STRING no artefato real ("210"). Sem o parse, a
  // comparacao de cobertura viraria `"210" > 178` — comparacao de texto, que
  // acerta por acidente aqui e erra em "99" vs "178".
  assert.equal(restore.migrationsAtDrillTime, 210);
  assert.equal(typeof restore.migrationsAtDrillTime, "number");
  assert.equal(restore.financialMetricsCompared, 371);
  assert.equal(backupVerify.counts, true);
  assert.equal(backupVerify.backupAgeHours, 12.66);
});

test("a evidencia versionada VENCE, e o motivo fica escrito", () => {
  const vencida = logoDepois + (MAX_PRODUCTION_EVIDENCE_AGE_DAYS + 1) * DIA;
  const { restore, problems } = assessProductionEvidence(
    [restoreDoc()],
    vencida,
  );

  assert.equal(restore.counts, false);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /tem \d+ dias \(teto: 30\)/u);
  assert.match(problems[0], /voltam a DESCONHECIDO/u);
});

test("o ultimo dia dentro do prazo ainda conta", () => {
  // Fronteira exata: `> teto` reprova, `=== teto` ainda vale. Um `>=` aqui
  // encurtaria a validade em um dia sem que nada acusasse.
  const noLimite =
    Date.parse(RESTORE_BASE.finishedAt) +
    MAX_PRODUCTION_EVIDENCE_AGE_DAYS * DIA;
  assert.equal(
    assessProductionEvidence([restoreDoc()], noLimite).restore.counts,
    true,
  );
  assert.equal(
    assessProductionEvidence([restoreDoc()], noLimite + DIA).restore.counts,
    false,
  );
});

test("ensaio que nao terminou nao mede nada", () => {
  const { restore, problems } = assessProductionEvidence(
    [restoreDoc({ status: "FAILED" })],
    logoDepois,
  );

  assert.equal(restore.counts, false);
  assert.match(problems[0], /status "FAILED", nao VERIFIED/u);
});

test("restore que nao conferiu o dinheiro nao vale como prova", () => {
  // ESTE e o caso perigoso: o ensaio TERMINOU, esta fresco, e as linhas
  // voltaram. So o dinheiro nao foi conferido. Aceitar isso seria repetir o
  // furo que a impressao digital financeira existe para fechar.
  const { restore, problems } = assessProductionEvidence(
    [restoreDoc({ financialFingerprintMatch: false })],
    logoDepois,
  );

  assert.equal(restore.counts, false);
  assert.match(problems[0], /dinheiro: NAO/u);
  assert.match(problems[0], /nao que voltou inteiro/u);
});

test("restore com contagem de migrations divergente tambem nao vale", () => {
  const { restore, problems } = assessProductionEvidence(
    [restoreDoc({ migrationsMatch: false })],
    logoDepois,
  );

  assert.equal(restore.counts, false);
  assert.match(problems[0], /migrations: NAO/u);
});

test("ensaio de staging nao responde nada sobre o dado do cliente", () => {
  const { restore, backupVerify, problems } = assessProductionEvidence(
    [restoreDoc({ environment: "staging" })],
    logoDepois,
  );

  assert.equal(restore, null);
  assert.equal(backupVerify, null);
  assert.deepEqual(problems, []);
});

test("entre varios ensaios, vale o mais RECENTE", () => {
  const antigo = restoreDoc({
    finishedAt: "2026-08-01T00:00:00.000Z",
    rtoSeconds: 900,
    sentinels: { migrations: "150" },
  });
  antigo.file = "rel-00-restore-drill-antigo.json";

  const { restore } = assessProductionEvidence(
    // Fora de ordem de proposito: a escolha e por data, nunca por posicao.
    [restoreDoc(), antigo],
    logoDepois,
  );

  assert.equal(restore.file, "rel-00-restore-drill.json");
  assert.equal(restore.migrationsAtDrillTime, 210);
});

test("sem nenhuma evidencia, o auditor nao inventa numero", () => {
  const { restore, backupVerify, problems } = assessProductionEvidence(
    [],
    logoDepois,
  );

  assert.equal(restore, null);
  assert.equal(backupVerify, null);
  assert.deepEqual(problems, []);
});

// --- cobertura de restore: contra QUAL evidencia se mede -------------------

test("a cobertura mede contra a evidencia mais FORTE, nao contra a local", () => {
  // A regressao exata de 29/08/2026, com os numeros reais da arvore.
  const verdict = restoreCoverageVerdict({
    migrationsInRepository: 232,
    localDrillMigrations: 178,
    productionRestore: assessProductionEvidence([restoreDoc()], logoDepois)
      .restore,
  });

  assert.equal(verdict.migrationsExercised, 210);
  assert.match(verdict.source, /PRODUCAO/u);
  assert.equal(verdict.uncovered, 22);
  assert.match(verdict.failure, /210 migrations/u);
  assert.match(verdict.failure, /22 migrations estao sem evidencia valida/u);
  // O numero errado que ele imprimia antes nao pode voltar.
  assert.doesNotMatch(verdict.failure, /54 migrations/u);
});

test("evidencia de producao VENCIDA volta a medir pela local", () => {
  // Vencer nao pode virar um veredito melhor do que o de nao ter evidencia
  // nenhuma: o auditor cai de volta no ensaio local, e o numero piora.
  const vencida = assessProductionEvidence(
    [restoreDoc()],
    logoDepois + 90 * DIA,
  ).restore;

  const verdict = restoreCoverageVerdict({
    migrationsInRepository: 232,
    localDrillMigrations: 178,
    productionRestore: vencida,
  });

  assert.equal(verdict.migrationsExercised, 178);
  assert.equal(verdict.source, "drill local");
  assert.equal(verdict.uncovered, 54);
});

test("nenhuma evidencia de restore e falha, nao silencio", () => {
  const verdict = restoreCoverageVerdict({
    migrationsInRepository: 232,
    localDrillMigrations: null,
    productionRestore: null,
  });

  assert.equal(verdict.migrationsExercised, null);
  assert.match(verdict.failure, /Nenhum restore/u);
});

test("cobertura completa nao reprova", () => {
  const verdict = restoreCoverageVerdict({
    migrationsInRepository: 210,
    localDrillMigrations: 178,
    productionRestore: assessProductionEvidence([restoreDoc()], logoDepois)
      .restore,
  });

  assert.equal(verdict.uncovered, 0);
  assert.equal(verdict.failure, null);
});

test("drill com MAIS migrations que o repositorio e evidencia incomparavel, nunca folga", () => {
  // O caso real medido em 29/08/2026 no banco de desenvolvimento desta
  // maquina: 235 aplicadas contra 233 no repositorio, e a intersecao NAO era
  // total — faltavam ali as DUAS mais novas da main e sobravam QUATRO de um
  // ramo morto. Pela conta antiga (233 - 235 = -2) o `uncovered > 0` era falso
  // e o veredito ficava VERDE, declarando exercitadas justamente as duas
  // migrations que o dump nunca conteve.
  const verdict = restoreCoverageVerdict({
    migrationsInRepository: 233,
    localDrillMigrations: 235,
    productionRestore: null,
  });

  assert.equal(verdict.migrationsExercised, 235);
  assert.equal(verdict.uncovered, -2);
  assert.notEqual(
    verdict.failure,
    null,
    "contagem acima do repositorio nao pode passar por cobertura completa",
  );
  assert.match(verdict.failure, /nao e cobertura de sobra/u);
});

test("cobertura exata continua passando — o guard so pega o EXCESSO", () => {
  const verdict = restoreCoverageVerdict({
    migrationsInRepository: 233,
    localDrillMigrations: 233,
    productionRestore: null,
  });

  assert.equal(verdict.uncovered, 0);
  assert.equal(verdict.failure, null);
});

// --- a evidencia REAL, do repositorio --------------------------------------

test("os artefatos REL-00 versionados sao reconhecidos como evidencia", async () => {
  // Relogio preso a UM DIA depois do ensaio real: este teste afirma a FORMA do
  // artefato (status, environment, sentinelas, conferencias), nunca a idade
  // dele — senao viraria vermelho sozinho daqui a 30 dias, que e trabalho do
  // gate, nao deste teste.
  const releases = fileURLToPath(
    new URL("../../docs/releases/", import.meta.url),
  );
  const documents = [];
  for (const file of (await readdir(releases)).filter((name) =>
    name.endsWith(".json"),
  )) {
    documents.push({
      file,
      data: JSON.parse(await readFile(join(releases, file), "utf8")),
    });
  }

  const { restore, backupVerify } = assessProductionEvidence(
    documents,
    Date.parse("2026-08-21T19:56:32.132Z") + HORA * 24,
  );

  assert.equal(restore.file, "rel-00-restore-drill-20260821.json");
  assert.equal(restore.counts, true);
  assert.equal(restore.rpoHours, 13.68);
  assert.equal(restore.rtoMs, 34_300);
  assert.equal(restore.migrationsAtDrillTime, 210);

  assert.equal(backupVerify.file, "rel-00-backup-verify-2026-08-21.json");
  assert.equal(backupVerify.counts, true);
});

test("importar o auditor nao executa a auditoria", () => {
  // O modulo tem efeito colateral pesado (le schema, migrations, backups) e
  // mexe no `process.exitCode`. Se o guarda de entrada quebrar, ESTE arquivo de
  // teste passaria a reprovar por um problema de prontidao — um vermelho que
  // aponta para o lugar errado.
  assert.equal(process.exitCode, undefined);
});
