import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";

import { BackupError, describeFailure } from "../src/errors.mjs";
import { executeBackup, executeVerify } from "../src/core.mjs";
import {
  financialCatalogSha256,
  financialFingerprintSha256,
} from "../src/financial-fingerprint.mjs";
import { buildObjectKeys, validateManifest } from "../src/manifest.mjs";
import { backupConfig, FakeAdapter } from "./fake-adapter.mjs";

/**
 * OPS-BACKUP-001 — backup cifrado + verificacao, perfil EXTERNAL_ADAPTER.
 *
 * Nada aqui abre processo, rede, disco ou banco: o unico colaborador externo
 * do servico e o adapter injetado, e aqui ele e um fake in-memory que registra
 * cada chamada. O que estas provas fixam e a parte que nao pode mudar em
 * silencio: o CONTRATO do manifesto (campos, digests financeiros, releaseSha),
 * a classe de erro tipada de cada falha, o fato de o manifesto ser o UNICO
 * marcador de commit (upload que morre no meio nao deixa manifesto aceito) e a
 * idempotencia de repetir o backup e a verificacao.
 */

const BACKUP_ID = "11111111-2222-4333-8444-555555555555";
const SECOND_BACKUP_ID = "22222222-3333-4444-8555-666666666666";
const VERIFY_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
// Quarta-feira, dia 12: nao e domingo nem dia 1, entao nao ha promocao para
// weekly/monthly e o bucket fica com exatamente um par dump+manifest.
const BACKUP_AT = new Date("2026-08-12T06:15:00.000Z");
const LATER_AT = new Date("2026-08-12T18:15:00.000Z");
const VERIFY_AT = new Date("2026-08-12T07:15:00.000Z");
// Sabado, dia 22: tambem nao promove, e fica 240 h depois do primeiro backup —
// alem das 169 h que a retencao diaria exige para poder apagar.
const MUCH_LATER_AT = new Date("2026-08-22T06:15:00.000Z");

const MANIFEST_FIELDS = Object.freeze([
  "backupId",
  "deploymentId",
  "dumpFormat",
  "encryptedBytes",
  "encryptedSha256",
  "encryption",
  "environment",
  "financialCatalog",
  "financialCatalogSha256",
  // 09/10/2026: o catalogo financeiro e versionado; o restore recalcula o
  // restaurado na versao gravada aqui (ausente = 1, backups anteriores).
  "financialCatalogVersion",
  "financialFingerprint",
  "financialFingerprintSha256",
  "finishedAt",
  "gitSha",
  "migration",
  "objectKey",
  "pgDumpVersion",
  "plaintextBytes",
  "plaintextSha256",
  "postgresServerVersion",
  "recipientFingerprint",
  "restoreListEntries",
  "retentionClass",
  "schemaVersion",
  "sentinels",
  "startedAt",
  "status",
]);

// Valores que NUNCA podem sair do processo em log, alerta ou erro observavel.
// Sao os mesmos que o fake-adapter injeta na config e nas mensagens cruas dos
// erros de storage.
const SECRETS = Object.freeze([
  "test-secret-key",
  "test-access-key",
  "test-alert-token",
  "postgresql://test@127.0.0.1:5432/source",
  "age1testrecipient",
]);

function verifyConfig(overrides = {}) {
  const base = backupConfig();
  delete base.databaseUrl;
  delete base.ageRecipient;
  delete base.gitSha;
  delete base.deploymentId;
  delete base.railwayEnvironment;
  delete base.railwayService;
  delete base.retention;
  delete base.minimumPlaintextBytes;
  return {
    ...base,
    alert: null,
    ageIdentityFile: "/offline/age-identity.txt",
    ...overrides,
  };
}

async function commitBackup(
  adapter,
  { at = BACKUP_AT, id = BACKUP_ID, config = backupConfig() } = {},
) {
  return executeBackup({
    config,
    adapter,
    clock: () => new Date(at),
    createId: () => id,
  });
}

function countOperations(adapter, prefix, from = 0) {
  return adapter.operations
    .slice(from)
    .filter((value) => value.startsWith(prefix)).length;
}

/**
 * Canonicalizacao INDEPENDENTE da de producao: chaves ordenadas, arrays na
 * ordem, sem normalizar nada. Serve para cruzar o digest publicado sem usar o
 * codigo que o gerou.
 */
function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function independentSha256(value) {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

function assertNoSecret(label, value) {
  const serialized = JSON.stringify(value ?? null);
  for (const secret of SECRETS) {
    assert.equal(
      serialized.includes(secret),
      false,
      `${label} vazou um segredo do adapter`,
    );
  }
}

describe("OPS-BACKUP-001 backup cifrado e verificacao", () => {
  it("CONTRACT: o manifesto commitado tem shape fechado, releaseSha do release e digests financeiros recalculaveis", async () => {
    const adapter = new FakeAdapter();
    const config = backupConfig();
    const result = await commitBackup(adapter);
    const manifest = adapter.objects.get(result.manifestKey).json;

    // Shape FECHADO: nem campo a menos (o consumidor quebra) nem campo a mais
    // (o watchdog reprova um manifesto com chave desconhecida).
    assert.deepEqual(Object.keys(manifest).sort(), [...MANIFEST_FIELDS]);
    assert.equal(manifest.schemaVersion, 1);
    assert.equal(manifest.financialCatalogVersion, 2);
    assert.equal(manifest.status, "COMMITTED");
    assert.equal(manifest.environment, "production");
    assert.equal(manifest.retentionClass, "daily");
    assert.equal(manifest.dumpFormat, "custom");
    assert.equal(manifest.encryption, "age");

    // releaseSha: o manifesto carrega a versao que o gerou, e e por este campo
    // que o watchdog decide se o backup e da versao esperada.
    assert.equal(manifest.gitSha, config.gitSha);
    assert.equal(manifest.deploymentId, config.deploymentId);

    // A chave canonica deriva dos proprios campos do manifesto.
    assert.equal(
      manifest.objectKey,
      buildObjectKeys({
        objectRoot: config.objectRoot,
        retentionClass: "daily",
        now: BACKUP_AT,
        gitSha: config.gitSha,
        backupId: BACKUP_ID,
      }).objectKey,
    );
    assert.equal(
      result.manifestKey,
      manifest.objectKey.replace(".dump.age", ".manifest.json"),
    );

    // Digests financeiros: RECALCULADOS, nao apenas presentes. Primeiro com a
    // funcao de producao (prova que o campo nao foi digitado a mao) e depois
    // com uma canonicalizacao INDEPENDENTE escrita aqui — sem a segunda, uma
    // canonicalizacao errada bateria consigo mesma e passaria.
    assert.equal(
      manifest.financialCatalogSha256,
      financialCatalogSha256(manifest.financialCatalog),
    );
    assert.equal(
      manifest.financialFingerprintSha256,
      financialFingerprintSha256(
        manifest.financialFingerprint,
        manifest.financialCatalog,
      ),
    );
    assert.equal(
      manifest.financialCatalogSha256,
      independentSha256(manifest.financialCatalog),
    );
    assert.equal(
      manifest.financialFingerprintSha256,
      independentSha256(manifest.financialFingerprint),
    );
    const revalidated = structuredClone(manifest);
    assert.deepEqual(validateManifest(revalidated), revalidated);

    // E sao carga: um centavo trocado na fingerprint reprova o manifesto.
    const tampered = structuredClone(manifest);
    tampered.financialFingerprint.tables.Bill.sum_totalCents = "987655";
    assert.throws(
      () => validateManifest(tampered),
      (error) =>
        error instanceof BackupError &&
        error.code === "MANIFEST_FINANCIAL_CHECKSUM_MISMATCH",
    );
  });

  it("CONTRACT: cada classe de falha vira um BackupError com codigo proprio e nem log nem alerta carregam segredo", async () => {
    const cases = [
      { option: "failPutFile", code: "STORAGE_UPLOAD_FAILED" },
      { option: "failPutJson", code: "MANIFEST_UPLOAD_FAILED" },
      { option: "headSizeMismatch", code: "STORAGE_HEAD_MISMATCH" },
      { option: "failDump", code: "PG_DUMP_FAILED" },
      { option: "lockBusy", code: "BACKUP_ALREADY_RUNNING" },
    ];

    for (const { option, code } of cases) {
      const adapter = new FakeAdapter({ [option]: true });
      const error = await commitBackup(adapter).then(
        () => null,
        (thrown) => thrown,
      );
      assert.ok(error instanceof BackupError, `${option} deveria falhar`);
      assert.equal(error.code, code);

      // A superficie observavel de um erro sao codigos, nunca texto livre.
      const failure = describeFailure(error);
      assert.equal(failure.code, code);
      for (const cause of failure.causes) {
        assert.match(cause, /^[A-Z][A-Z0-9_]{1,63}$/u);
      }
      assertNoSecret(`${option} describeFailure`, failure);
      assertNoSecret(`${option} log`, adapter.events);
      assertNoSecret(`${option} alerta`, adapter.alerts);

      // O alerta saiu, e saiu so com codigo.
      assert.equal(adapter.alerts.length, 1);
      assert.equal(adapter.alerts[0].code, code);
      assert.equal(adapter.alerts[0].operation, "backup");
      assert.equal(adapter.alerts[0].drill, false);
    }
  });

  it("FAKE_ADAPTER: o servico so fala com a interface injetada e core.mjs nao importa processo, disco nem rede", async () => {
    const source = await readFile(
      new URL("../src/core.mjs", import.meta.url),
      "utf8",
    );
    const imported = [...source.matchAll(/^import[^;]*?from\s+"([^"]+)";/gmu)]
      .map(([, specifier]) => specifier)
      .sort();
    // node:crypto e node:path sao puros. child_process, fs, net, http e
    // qualquer SDK de nuvem NAO podem aparecer: se aparecerem, existe um
    // caminho que o fake nao consegue interceptar e a prova abaixo mente.
    assert.deepEqual(imported, [
      "./errors.mjs",
      "./financial-fingerprint.mjs",
      "./manifest.mjs",
      "./restore-guards.mjs",
      "node:crypto",
      "node:path",
    ]);
    // A lista acima so vale se ela for COMPLETA. A regex exige a clausula
    // `from`, entao um import de efeito colateral, um import dinamico ou um
    // createRequire escapariam dela e esta prova passaria mentindo. Cada uma
    // dessas portas de fuga e proibida explicitamente.
    for (const [label, pattern] of [
      ["import de efeito colateral", /^\s*import\s+["']/mu],
      ["import dinamico", /\bimport\s*\(/u],
      ["require em tempo de execucao", /\brequire\s*\(|createRequire/u],
      ["acesso direto a process", /\bprocess\s*\./u],
      ["rede direta", /\bfetch\s*\(|\bXMLHttpRequest\b/u],
    ]) {
      assert.equal(pattern.test(source), false, `core.mjs tem ${label}`);
    }

    const adapter = new FakeAdapter();
    const result = await commitBackup(adapter);

    // O fake registrou a ordem exata, e ela e a ordem que fail-closed exige:
    // cifrar, subir o ciphertext, CONFERIR o que subiu, e so entao publicar o
    // manifesto (o unico marcador de commit).
    assert.deepEqual(adapter.operations, [
      "lock:acquire",
      "temp:create",
      "snapshot:acquire",
      "pg_dump",
      "snapshot:release",
      "pg_restore:list",
      "age:encrypt",
      `put:file:${result.objectKey}`,
      `head:${result.objectKey}`,
      `put:json:${result.manifestKey}`,
      // Retencao: antes de considerar apagar qualquer coisa, ela releitura o
      // manifesto mais novo e confere o objeto dele.
      `list:${backupConfig().objectRoot}/daily/`,
      `get:json:${result.manifestKey}`,
      `head:${result.objectKey}`,
      `list:${backupConfig().objectRoot}/weekly/`,
      `list:${backupConfig().objectRoot}/monthly/`,
      "temp:remove",
      "lock:release",
    ]);
    assert.deepEqual(adapter.dumpCall, {
      format: "custom",
      noOwner: true,
      noPrivileges: true,
      snapshotId: "00000003-0000001B-1",
    });
    // Nada ficou para tras: o diretorio temporario foi removido pelo adapter.
    assert.equal(adapter.temporaryDirectories.size, 0);
  });

  it("FAULT_INJECTION: upload que morre no meio nao deixa manifesto parcial e preserva o backup anterior valido", async () => {
    const adapter = new FakeAdapter();
    const good = await commitBackup(adapter);
    const goodManifest = structuredClone(
      adapter.objects.get(good.manifestKey).json,
    );
    const goodCiphertext = Buffer.from(
      adapter.objects.get(good.objectKey).body,
    );
    const keysAfterGood = [...adapter.objects.keys()].sort();

    // Falha do PutObject do ciphertext, ja com um backup bom no bucket.
    adapter.options.failPutFile = true;
    const failed = await commitBackup(adapter, {
      at: LATER_AT,
      id: SECOND_BACKUP_ID,
    }).then(
      () => null,
      (error) => error,
    );
    assert.equal(failed.code, "STORAGE_UPLOAD_FAILED");

    // Nenhuma chave nova, portanto NENHUM manifesto parcial: o bucket esta
    // byte a byte como estava antes da tentativa.
    assert.deepEqual([...adapter.objects.keys()].sort(), keysAfterGood);
    assert.deepEqual(adapter.objects.get(good.manifestKey).json, goodManifest);
    assert.equal(
      Buffer.compare(
        Buffer.from(adapter.objects.get(good.objectKey).body),
        goodCiphertext,
      ),
      0,
    );

    // E o --latest continua respondendo o backup bom, nao a tentativa morta.
    adapter.options.failPutFile = false;
    const report = await executeVerify({
      config: verifyConfig(),
      adapter,
      retentionClass: "daily",
      clock: () => new Date(VERIFY_AT),
      createId: () => VERIFY_ID,
    });
    assert.equal(report.status, "VERIFIED");
    assert.equal(report.manifestKey, good.manifestKey);
    assert.equal(report.backupId, BACKUP_ID);
  });

  it("FAULT_INJECTION: ciphertext orfao (manifesto nunca publicado) nunca e aceito como backup verificado", async () => {
    const adapter = new FakeAdapter();
    const good = await commitBackup(adapter);

    // O ciphertext sobe, o manifesto nao: e o caso classico de operacao
    // interrompida depois do objeto grande.
    adapter.options.failPutJson = true;
    const failed = await commitBackup(adapter, {
      at: LATER_AT,
      id: SECOND_BACKUP_ID,
    }).then(
      () => null,
      (error) => error,
    );
    assert.equal(failed.code, "MANIFEST_UPLOAD_FAILED");
    adapter.options.failPutJson = false;

    const orphanObjectKey = buildObjectKeys({
      objectRoot: backupConfig().objectRoot,
      retentionClass: "daily",
      now: LATER_AT,
      gitSha: backupConfig().gitSha,
      backupId: SECOND_BACKUP_ID,
    }).objectKey;
    const orphanManifestKey = orphanObjectKey.replace(
      ".dump.age",
      ".manifest.json",
    );
    assert.equal(adapter.objects.has(orphanObjectKey), true);
    assert.equal(adapter.objects.has(orphanManifestKey), false);

    // Pedir o orfao pelo nome reprova com codigo tipado.
    const direct = await executeVerify({
      config: verifyConfig(),
      adapter,
      manifestKey: orphanManifestKey,
      clock: () => new Date(LATER_AT),
      createId: () => VERIFY_ID,
    }).then(
      () => null,
      (error) => error,
    );
    assert.ok(direct instanceof BackupError);
    assert.equal(direct.code, "MANIFEST_DOWNLOAD_FAILED");

    // E o --latest ignora o orfao: ele nao tem manifesto, logo nao existe.
    const report = await executeVerify({
      config: verifyConfig(),
      adapter,
      retentionClass: "daily",
      clock: () => new Date(LATER_AT),
      createId: () => VERIFY_ID,
    });
    assert.equal(report.manifestKey, good.manifestKey);
  });

  it("FAULT_INJECTION: objeto corrompido ou digest divergente reprova a verificacao com erro tipado", async () => {
    const corrupted = new FakeAdapter({ corruptCiphertextDownload: true });
    const backup = await commitBackup(corrupted);
    const deep = await executeVerify({
      config: verifyConfig(),
      adapter: corrupted,
      manifestKey: backup.manifestKey,
      deep: true,
      clock: () => new Date(VERIFY_AT),
      createId: () => VERIFY_ID,
    }).then(
      () => null,
      (error) => error,
    );
    assert.ok(deep instanceof BackupError);
    assert.equal(deep.code, "CIPHERTEXT_CHECKSUM_MISMATCH");
    assertNoSecret("verify corrompido", corrupted.events);

    // Metadado de sha trocado no objeto (reescrita por outra ferramenta):
    // reprova ja na verificacao rasa, antes de baixar um byte do dump.
    const rewritten = new FakeAdapter();
    const second = await commitBackup(rewritten);
    rewritten.options.headMetadataMismatch = true;
    const shallow = await executeVerify({
      config: verifyConfig(),
      adapter: rewritten,
      manifestKey: second.manifestKey,
      clock: () => new Date(VERIFY_AT),
      createId: () => VERIFY_ID,
    }).then(
      () => null,
      (error) => error,
    );
    assert.ok(shallow instanceof BackupError);
    assert.equal(shallow.code, "STORAGE_HEAD_MISMATCH");
    assert.equal(
      rewritten.operations.includes(`get:file:${second.objectKey}`),
      false,
      "verify rasa nao pode baixar o ciphertext",
    );
  });

  it("REPLAY_IDEMPOTENCY: a chave canonica e funcao pura de (startedAt, gitSha, backupId) — e o servico REFAZ o trabalho, sem dedupe", async () => {
    const adapter = new FakeAdapter();
    const first = await commitBackup(adapter);
    const keysAfterFirst = [...adapter.objects.keys()].sort();
    const manifestAfterFirst = structuredClone(
      adapter.objects.get(first.manifestKey).json,
    );
    const ciphertextAfterFirst = Buffer.from(
      adapter.objects.get(first.objectKey).body,
    );
    const operationsAfterFirst = adapter.operations.length;

    const second = await commitBackup(adapter);

    // O QUE ESTE CENARIO PROVA e so a derivacao da chave: fixando instante e
    // id, o par de chaves e byte a byte o mesmo e o conteudo tambem, entao a
    // chave nao depende de nada oculto (contador, aleatorio, relogio de
    // parede). NAO prova dedupe, e o servico nao tem nenhum — o cenario nem
    // acontece em producao, onde createId e randomUUID e o relogio e o real.
    // O replay que PODE acontecer esta no `it` seguinte.
    assert.deepEqual(second, first);
    assert.deepEqual([...adapter.objects.keys()].sort(), keysAfterFirst);
    assert.equal(adapter.objects.size, 2);
    assert.deepEqual(
      adapter.objects.get(second.manifestKey).json,
      manifestAfterFirst,
    );
    assert.equal(
      Buffer.compare(
        Buffer.from(adapter.objects.get(second.objectKey).body),
        ciphertextAfterFirst,
      ),
      0,
    );

    // Contagem explicita para que ninguem leia "1 ciphertext e 1 manifesto"
    // como "a segunda passagem foi curto-circuitada": ela dumpou, cifrou e
    // subiu tudo de novo, e apenas sobrescreveu as MESMAS chaves.
    for (const [prefix, expected] of [
      ["pg_dump", 1],
      ["age:encrypt", 1],
      ["put:file:", 1],
      ["put:json:", 1],
    ]) {
      assert.equal(
        countOperations(adapter, prefix, operationsAfterFirst),
        expected,
        `${prefix} na segunda passagem`,
      );
    }
    // A retencao tambem nao apagou o unico backup valido ao ver a repeticao.
    assert.equal(countOperations(adapter, "delete:"), 0);
  });

  it("REPLAY_IDEMPOTENCY: replay REAL (id novo, instante novo) nao toca o par anterior e a retencao converge para um unico par valido", async () => {
    // Em producao o replay possivel e o cron disparado duas vezes ou o retry
    // depois de um timeout: id novo (randomUUID) e instante novo. Ele SEMPRE
    // produz um segundo par de chaves, e o que precisa valer e (a) o par
    // anterior continuar intacto e restauravel e (b) a retencao convergir, em
    // vez de acumular par sobre par para sempre.
    const adapter = new FakeAdapter();
    const first = await commitBackup(adapter);
    const firstManifest = structuredClone(
      adapter.objects.get(first.manifestKey).json,
    );
    const firstCiphertext = Buffer.from(
      adapter.objects.get(first.objectKey).body,
    );
    const operationsAfterFirst = adapter.operations.length;

    const replay = await commitBackup(adapter, {
      at: LATER_AT,
      id: SECOND_BACKUP_ID,
    });
    const duringReplay = adapter.operations.slice(operationsAfterFirst);

    // Par NOVO: nao existe (nem pode existir) dedupe por chave num replay real.
    assert.notEqual(replay.objectKey, first.objectKey);
    assert.notEqual(replay.manifestKey, first.manifestKey);
    assert.equal(
      countOperations(adapter, "put:file:", operationsAfterFirst),
      1,
    );
    assert.equal(
      countOperations(adapter, "put:json:", operationsAfterFirst),
      1,
    );

    // E o par anterior nao foi reescrito nem apagado.
    assert.equal(duringReplay.includes(`put:file:${first.objectKey}`), false);
    assert.equal(duringReplay.includes(`put:json:${first.manifestKey}`), false);
    assert.equal(countOperations(adapter, "delete:", operationsAfterFirst), 0);
    assert.deepEqual(
      adapter.objects.get(first.manifestKey).json,
      firstManifest,
    );
    assert.equal(
      Buffer.compare(
        Buffer.from(adapter.objects.get(first.objectKey).body),
        firstCiphertext,
      ),
      0,
    );
    assert.deepEqual(
      [...adapter.objects.keys()].sort(),
      [
        first.manifestKey,
        first.objectKey,
        replay.manifestKey,
        replay.objectKey,
      ].sort(),
    );

    // Os DOIS pares seguem independentemente verificaveis ate o plaintext, e o
    // --latest e o mais novo, nao "algum dos dois".
    for (const committed of [first, replay]) {
      const report = await executeVerify({
        config: verifyConfig(),
        adapter,
        manifestKey: committed.manifestKey,
        deep: true,
        clock: () => new Date(LATER_AT),
        createId: () => VERIFY_ID,
      });
      assert.equal(report.status, "VERIFIED");
      assert.equal(report.manifestKey, committed.manifestKey);
    }
    const latestOfTwo = await executeVerify({
      config: verifyConfig(),
      adapter,
      retentionClass: "daily",
      clock: () => new Date(LATER_AT),
      createId: () => VERIFY_ID,
    });
    assert.equal(latestOfTwo.manifestKey, replay.manifestKey);
    assert.equal(latestOfTwo.backupId, SECOND_BACKUP_ID);

    // Convergencia: com limite 1 e o replay 10 dias depois (acima das 169 h de
    // idade minima para apagar), o bucket volta a ter EXATAMENTE um par valido,
    // e o que sobra e o mais novo.
    const converged = new FakeAdapter();
    const keepOne = backupConfig({
      retention: { daily: 1, weekly: 4, monthly: 3 },
    });
    const stale = await commitBackup(converged, { config: keepOne });
    const operationsAfterStale = converged.operations.length;
    const fresh = await commitBackup(converged, {
      at: MUCH_LATER_AT,
      id: SECOND_BACKUP_ID,
      config: keepOne,
    });

    // Marcador de commit primeiro: uma limpeza interrompida deixa ciphertext
    // orfao, nunca um manifesto apontando para um objeto que ja nao existe.
    assert.deepEqual(
      converged.operations
        .slice(operationsAfterStale)
        .filter((value) => value.startsWith("delete:")),
      [`delete:${stale.manifestKey}`, `delete:${stale.objectKey}`],
    );
    assert.deepEqual(
      [...converged.objects.keys()].sort(),
      [fresh.manifestKey, fresh.objectKey].sort(),
    );
    const survivor = await executeVerify({
      config: verifyConfig(),
      adapter: converged,
      retentionClass: "daily",
      deep: true,
      clock: () => new Date(MUCH_LATER_AT),
      createId: () => VERIFY_ID,
    });
    assert.equal(survivor.status, "VERIFIED");
    assert.equal(survivor.backupId, SECOND_BACKUP_ID);
    assert.equal(survivor.manifestKey, fresh.manifestKey);
  });

  it("REPLAY_IDEMPOTENCY: verificar o mesmo backup N vezes e puro, com o mesmo relatorio e nenhuma escrita no bucket", async () => {
    const adapter = new FakeAdapter();
    const backup = await commitBackup(adapter);
    const bucketBefore = JSON.stringify([...adapter.objects.keys()].sort());
    const operationsBefore = adapter.operations.length;

    const reports = [];
    for (let attempt = 0; attempt < 3; attempt += 1) {
      reports.push(
        await executeVerify({
          config: verifyConfig(),
          adapter,
          manifestKey: backup.manifestKey,
          deep: true,
          clock: () => new Date(VERIFY_AT),
          createId: () => VERIFY_ID,
        }),
      );
    }

    assert.deepEqual(reports[1], reports[0]);
    assert.deepEqual(reports[2], reports[0]);
    assert.equal(reports[0].status, "VERIFIED");
    assert.equal(reports[0].depth, "plaintext");

    // Pureza: nenhuma das tres passagens escreveu, copiou ou apagou nada.
    const during = adapter.operations.slice(operationsBefore);
    assert.equal(
      during.some(
        (value) =>
          value.startsWith("put:") ||
          value.startsWith("copy:") ||
          value.startsWith("delete:"),
      ),
      false,
    );
    assert.equal(
      JSON.stringify([...adapter.objects.keys()].sort()),
      bucketBefore,
    );
    assert.equal(adapter.alerts.length, 0);
  });
});
