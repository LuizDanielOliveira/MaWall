import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";

import { readWatchdogConfig } from "../src/config.mjs";
import {
  FINANCIAL_EQUIVALENT_COLUMNS,
  validateBackupManifest,
  validateBackupObject,
} from "../src/contracts.mjs";
import { runScheduledSafely } from "../src/index.mjs";
import { runDueProbes } from "../src/probes.mjs";
import {
  ReadOnlyR2Error,
  createReadOnlyR2Client,
} from "../src/readonly-r2-s3.mjs";
import { executeBackup } from "../../db-backup/src/core.mjs";
import { FINANCIAL_EQUIVALENT_COLUMNS as BACKUP_FINANCIAL_EQUIVALENT_COLUMNS } from "../../db-backup/src/financial-fingerprint.mjs";
import {
  backupConfig,
  FakeAdapter,
} from "../../db-backup/test/fake-adapter.mjs";
import {
  BACKUP_ID,
  NOW,
  SHA,
  enabledEnvironment,
  healthyFetcher,
  readTestWatchdogConfig,
} from "./helpers.mjs";

/**
 * OPS-BACKUP-001 do lado do LEITOR: o watchdog e o unico consumidor do bucket
 * de backup, e ele le com uma credencial que so pode ler. As provas aqui
 * fecham o contrato nos dois sentidos:
 *
 *   - o adapter R2/S3 expoe SOMENTE List/Get/Head, assina apenas GET e HEAD e
 *     transforma toda falha em ReadOnlyR2Error com codigo, sem eco de corpo,
 *     endpoint ou credencial;
 *   - o manifesto que o servico de backup PUBLICA e exatamente o que este
 *     leitor ACEITA (mesmo shape, mesmos digests financeiros, releaseSha);
 *   - R2 fora do ar nao derruba o tick: o backup vira um check vermelho
 *     tipado e as outras sondas seguem;
 *   - dois ticks sobre o mesmo backup dao o mesmo veredito e nao regravam KV.
 */

const PREFIX = "mawall-production/daily/";
const MANIFEST_KEY = `${PREFIX}2026/08/20260812T055500Z_${SHA}_${BACKUP_ID}.manifest.json`;
const OBJECT_KEY = MANIFEST_KEY.replace(".manifest.json", ".dump.age");
const ENDPOINT = `https://${"a".repeat(32)}.r2.cloudflarestorage.com`;
// Sentinelas: valores unicos que so existem na credencial. Se qualquer um
// aparecer num erro, o adapter esta vazando segredo.
const ACCESS_KEY_ID = `ACCESSKEYSENTINEL${"A".repeat(15)}`;
const SECRET_ACCESS_KEY = `SECRETSENTINEL${"S".repeat(50)}`;
const BACKUP_AT = new Date("2026-08-12T05:55:00.000Z");

function client(fetcher, configuration = {}) {
  return createReadOnlyR2Client(
    {
      endpoint: ENDPOINT,
      bucket: "mawall-backups",
      accessKeyId: ACCESS_KEY_ID,
      secretAccessKey: SECRET_ACCESS_KEY,
      allowedPrefix: PREFIX,
      ...configuration,
    },
    { fetcher },
  );
}

function bodyResponse(body, init = {}) {
  const bytes =
    typeof body === "string" ? new TextEncoder().encode(body) : body;
  return new Response(bytes, {
    ...init,
    headers: {
      "content-length": String(bytes.byteLength),
      ...(init.headers ?? {}),
    },
  });
}

function listXml() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
  <Name>mawall-backups</Name>
  <Prefix>${PREFIX}</Prefix>
  <IsTruncated>false</IsTruncated>
  <Contents>
    <Key>${MANIFEST_KEY}</Key>
    <LastModified>2026-08-12T06:00:00.000Z</LastModified>
    <Size>1234</Size>
  </Contents>
</ListBucketResult>`;
}

/**
 * Roda o backup DE VERDADE (servico db-backup) contra o seu fake in-memory e
 * devolve os objetos que ele publicou. E a fonte do contrato: nenhum campo
 * aqui foi digitado a mao.
 */
async function publishRealBackup(adapterOptions = {}) {
  const adapter = new FakeAdapter(adapterOptions);
  const result = await executeBackup({
    config: backupConfig(),
    adapter,
    clock: () => new Date(BACKUP_AT),
    createId: () => BACKUP_ID,
  });
  const manifest = adapter.objects.get(result.manifestKey).json;
  const ciphertext = adapter.objects.get(result.objectKey);
  return {
    manifestKey: result.manifestKey,
    objectKey: result.objectKey,
    manifest,
    manifestMetadata: adapter.objects.get(result.manifestKey).metadata,
    objectMetadata: ciphertext.metadata,
    objectBytes: ciphertext.body.length,
  };
}

/**
 * A COSTURA entre as duas metades. Aqui nao ha binding in-memory: quem le o
 * bucket e `createReadOnlyR2Client` de producao, montado por
 * `readWatchdogConfig` de producao a partir das MESMAS variaveis de ambiente
 * do Worker. O unico duble e o transporte HTTP — assinatura aws4, montagem da
 * URL, validacao de chave, parse do XML, mapeamento dos headers
 * `x-amz-meta-*` para `customMetadata` e traducao de erro sao codigo real.
 */
function realR2Options(fetcher) {
  return {
    createBackups: (settings) => createReadOnlyR2Client(settings, { fetcher }),
  };
}

function realR2Config(environment, fetcher) {
  return readWatchdogConfig(environment, realR2Options(fetcher));
}

/**
 * Serve por HTTP(-fake) exatamente os objetos que `executeBackup` publicou:
 * ListObjectsV2 em XML, o corpo do manifesto e o HEAD do ciphertext com os
 * metadados que o PutObject gravou. Nenhum campo digitado a mao.
 */
function s3Fetcher(published, { calls = [], fail = null } = {}) {
  const manifestBody = new TextEncoder().encode(
    JSON.stringify(published.manifest),
  );
  const bucketPath = "/mawall-backups/";
  return async (request) => {
    const url = new URL(request.url);
    calls.push({ method: request.method, url });
    if (fail) return fail(request, url);
    if (url.searchParams.get("list-type") === "2") {
      return bodyResponse(
        `<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
  <IsTruncated>false</IsTruncated>
  <Contents>
    <Key>${published.manifestKey}</Key>
    <LastModified>${published.manifest.finishedAt}</LastModified>
    <Size>${manifestBody.byteLength}</Size>
  </Contents>
</ListBucketResult>`,
        { status: 200 },
      );
    }
    const key = decodeURIComponent(url.pathname).slice(bucketPath.length);
    if (request.method === "GET" && key === published.manifestKey) {
      return bodyResponse(manifestBody, { status: 200 });
    }
    if (request.method === "HEAD" && key === published.objectKey) {
      return new Response(null, {
        status: 200,
        headers: {
          "content-length": String(published.objectBytes),
          "x-amz-meta-backup-id": published.objectMetadata["backup-id"],
          "x-amz-meta-encrypted-sha256":
            published.objectMetadata["encrypted-sha256"],
          "x-amz-meta-environment": published.objectMetadata.environment,
          "x-amz-meta-schema-version":
            published.objectMetadata["schema-version"],
        },
      });
    }
    return new Response(null, { status: 404 });
  };
}

function loadIntoR2(backups, published) {
  backups.putJson(
    published.manifestKey,
    published.manifest,
    published.manifestMetadata,
  );
  backups.putBytes(
    published.objectKey,
    published.objectBytes,
    published.objectMetadata,
  );
  return backups;
}

/**
 * Fake que EXPOE apenas a interface de leitura, exatamente como o cliente real:
 * list/get/head existem e ficam registrados; qualquer outro verbo simplesmente
 * nao existe, que e a mesma forma que `assertReadOnlyR2` exige da producao.
 */
function recordingBackups(inner, calls) {
  const reads = ["list", "get", "head"];
  return Object.freeze(
    Object.fromEntries(
      reads.map((name) => [
        name,
        async (...args) => {
          calls.push(name);
          return inner[name](...args);
        },
      ]),
    ),
  );
}

describe("OPS-BACKUP-001 leitor R2 read-only do watchdog", () => {
  it("CONTRACT: o adapter expoe somente list/get/head, assina apenas GET e HEAD e recusa escrita antes da rede", async () => {
    const signed = [];
    const backups = client(async (request) => {
      signed.push({ method: request.method, url: new URL(request.url) });
      assert.equal(request.redirect, "manual");
      assert.match(
        request.headers.get("authorization") ?? "",
        /^AWS4-HMAC-SHA256/u,
      );
      // A credencial secreta assina, mas nunca viaja no header.
      assert.doesNotMatch(
        request.headers.get("authorization") ?? "",
        new RegExp(SECRET_ACCESS_KEY, "u"),
      );
      const url = new URL(request.url);
      if (url.searchParams.get("list-type") === "2") {
        return bodyResponse(listXml(), { status: 200 });
      }
      if (request.method === "GET") {
        return bodyResponse('{"schemaVersion":1}', { status: 200 });
      }
      return new Response(null, {
        status: 200,
        headers: {
          "content-length": "4100",
          "x-amz-meta-backup-id": BACKUP_ID,
          "x-amz-meta-encrypted-sha256": "e".repeat(64),
          "x-amz-meta-environment": "production",
          "x-amz-meta-schema-version": "1",
        },
      });
    });

    // A superficie e literalmente tres leituras, e ela e congelada.
    assert.equal(Object.isFrozen(backups), true);
    assert.deepEqual(Object.keys(backups).sort(), ["get", "head", "list"]);
    for (const verb of [
      "put",
      "delete",
      "write",
      "upload",
      "copy",
      "createMultipartUpload",
    ]) {
      assert.equal(verb in backups, false, `${verb} nao pode existir`);
      assert.equal(backups[verb], undefined);
    }

    await backups.list({ prefix: PREFIX, limit: 1_000 });
    await backups.get(MANIFEST_KEY);
    await backups.head(OBJECT_KEY);
    assert.deepEqual(
      signed.map(({ method }) => method),
      ["GET", "GET", "HEAD"],
    );
    for (const { url } of signed) {
      assert.equal(url.origin, ENDPOINT);
      assert.equal(url.username, "");
      assert.equal(url.password, "");
    }

    // Escrita disfarcada de leitura tambem nao passa: prefixo alargado, chave
    // fora do formato e o objeto pedido na porta errada morrem ANTES do fetch.
    const before = signed.length;
    for (const operation of [
      () => backups.list({ prefix: "mawall-production/", limit: 1_000 }),
      () => backups.get(`${PREFIX}../secret.manifest.json`),
      () => backups.get(OBJECT_KEY),
      () => backups.head(MANIFEST_KEY),
    ]) {
      await assert.rejects(operation, ReadOnlyR2Error);
    }
    assert.equal(signed.length, before);
  });

  it("CONTRACT: toda falha do R2 vira ReadOnlyR2Error com codigo tipado, sem endpoint, bucket, credencial ou corpo no texto", async () => {
    const sentinel = "RESPONSE_BODY_SENTINEL_VALUE";
    const cases = [
      {
        code: "R2_S3_AUTHORIZATION_FAILED",
        fetcher: async () => bodyResponse(sentinel, { status: 403 }),
      },
      {
        code: "R2_S3_READ_FAILED",
        fetcher: async () => bodyResponse(sentinel, { status: 500 }),
      },
      {
        code: "R2_S3_REDIRECT_REFUSED",
        fetcher: async () =>
          bodyResponse(sentinel, {
            status: 302,
            headers: { location: "https://evil.example.invalid/" },
          }),
      },
      {
        code: "R2_S3_READ_UNAVAILABLE",
        fetcher: async () => {
          throw new Error(
            `connect ECONNREFUSED ${ENDPOINT} ${SECRET_ACCESS_KEY}`,
          );
        },
      },
      {
        code: "R2_S3_RESPONSE_INVALID",
        fetcher: async () => ({ status: 200, body: sentinel }),
      },
      {
        code: "R2_S3_LIST_XML_INVALID",
        fetcher: async () =>
          bodyResponse(`${sentinel}<not-xml`, { status: 200 }),
      },
    ];

    for (const { code, fetcher } of cases) {
      const backups = client(fetcher);
      const error = await backups.list({ prefix: PREFIX, limit: 10 }).then(
        () => null,
        (thrown) => thrown,
      );
      assert.ok(error instanceof ReadOnlyR2Error, code);
      assert.equal(error.code, code);
      assert.match(error.code, /^[A-Z][A-Z0-9_]{1,63}$/u);
      // A superficie observavel e TUDO que sai do erro: mensagem, pilha, o que
      // um JSON.stringify captura e cada propriedade propria (inclusive
      // `cause`, por onde o texto cru do fetch reentra).
      const surface = [
        error.message,
        error.stack ?? "",
        JSON.stringify(error),
        JSON.stringify(Object.getOwnPropertyNames(error)),
        ...Object.getOwnPropertyNames(error).map((name) =>
          String(error[name] ?? ""),
        ),
        String(error.cause ?? ""),
        String(error.cause?.message ?? ""),
      ].join("\n");
      for (const secret of [
        ACCESS_KEY_ID,
        SECRET_ACCESS_KEY,
        // O ENDPOINT carrega o account id da Cloudflare nos 32 hex do host, e
        // o fixture de R2_S3_READ_UNAVAILABLE o coloca DE PROPOSITO na
        // mensagem crua do fetch — sem esta linha, o unico caso que injeta o
        // endpoint nao era conferido.
        ENDPOINT,
        `${"a".repeat(32)}.r2.cloudflarestorage.com`,
        "mawall-backups",
        sentinel,
      ]) {
        assert.equal(
          surface.includes(secret),
          false,
          `${code} vazou ${secret.slice(0, 12)}`,
        );
      }
    }
  });

  it("CONTRACT: o manifesto publicado pelo backup e exatamente o que este leitor aceita, com releaseSha igual ao gitSha do release", async () => {
    const published = await publishRealBackup();
    assert.equal(published.manifestKey, MANIFEST_KEY);
    assert.equal(published.objectKey, OBJECT_KEY);

    // Nenhum campo digitado a mao: e o objeto que executeBackup gravou.
    const read = await validateBackupManifest(published.manifest, {
      environment: "production",
      manifestKey: published.manifestKey,
      backupPrefix: PREFIX,
      now: NOW,
    });
    assert.equal(read.releaseSha, published.manifest.gitSha);
    assert.equal(read.releaseSha, backupConfig().gitSha);
    assert.equal(read.deploymentId, published.manifest.deploymentId);
    assert.equal(read.backupId, BACKUP_ID);
    assert.equal(read.objectKey, published.objectKey);
    assert.equal(read.finishedAt, Date.parse(published.manifest.finishedAt));

    // E o HEAD do ciphertext, com os metadados que o PutObject gravou.
    validateBackupObject(
      { size: published.objectBytes, customMetadata: published.objectMetadata },
      read,
      "production",
    );

    // O digest financeiro e carga tambem deste lado: um centavo trocado no
    // bucket reprova a leitura, mesmo com todo o resto intacto.
    const tampered = structuredClone(published.manifest);
    tampered.financialFingerprint.tables.Bill.sum_totalCents = "987655";
    await assert.rejects(
      () =>
        validateBackupManifest(tampered, {
          environment: "production",
          manifestKey: published.manifestKey,
          backupPrefix: PREFIX,
          now: NOW,
        }),
      { code: "BACKUP_CORRUPT" },
    );
  });

  /**
   * CATALOGO v1 E v2 (10/10/2026). O backup passou a gravar
   * `financialCatalogVersion: 2` e, no v2, colunas de dinheiro sem sufixo
   * `Cents` (pontos do clube, nota da loja, taxas em bps). Este leitor tinha a
   * lista de chaves e a regra `*Cents` proprias e acusava BACKUP_CORRUPT num
   * backup saudavel. As duas versoes precisam passar; o resto, nao.
   */
  const stable = (value) =>
    Array.isArray(value)
      ? `[${value.map(stable).join(",")}]`
      : value && typeof value === "object"
        ? `{${Object.keys(value)
            .sort()
            .map((key) => `${JSON.stringify(key)}:${stable(value[key])}`)
            .join(",")}}`
        : JSON.stringify(value);
  const digestOf = (value) =>
    createHash("sha256").update(stable(value)).digest("hex");

  const READ = Object.freeze({
    environment: "production",
    manifestKey: MANIFEST_KEY,
    backupPrefix: PREFIX,
    now: NOW,
  });

  it("CONTRACT v1/v2: o backup de hoje (v2) e o de antes (sem a versao) passam; versao fora da lista reprova", async () => {
    const published = await publishRealBackup();
    assert.equal(published.manifest.financialCatalogVersion, 2);
    assert.equal(
      (await validateBackupManifest(published.manifest, READ)).backupId,
      BACKUP_ID,
    );

    // O manifesto exatamente como o motor anterior gravava (todo backup ja
    // no R2 ate o deploy do v2): sem o campo, e v1.
    const legacy = structuredClone(published.manifest);
    delete legacy.financialCatalogVersion;
    assert.equal(
      (await validateBackupManifest(legacy, READ)).backupId,
      BACKUP_ID,
    );

    for (const version of [1, 3, "2", null, 2.5, -2]) {
      await assert.rejects(
        () =>
          validateBackupManifest(
            { ...published.manifest, financialCatalogVersion: version },
            READ,
          ),
        { code: "BACKUP_CORRUPT" },
        `financialCatalogVersion=${JSON.stringify(version)}`,
      );
    }
  });

  it("CONTRACT v2: colunas equivalentes publicadas pelo backup real passam no v2 e reprovam sem a versao; coluna fora da lista reprova", async () => {
    // A copia da lista neste Worker e a do servico de backup sao a MESMA.
    assert.deepEqual(
      structuredClone(FINANCIAL_EQUIVALENT_COLUMNS),
      structuredClone(BACKUP_FINANCIAL_EQUIVALENT_COLUMNS),
    );

    const points = {
      table: "StoreCustomerAccount",
      columns: ["id", "tenantId", "pointsBalance"],
      identity: ["id"],
      scope: ["tenantId"],
      money: ["pointsBalance"],
      group: null,
    };
    const rating = {
      table: "BranchSettings",
      columns: ["id", "tenantId", "publicRatingSum", "publicRatingCount"],
      identity: ["id"],
      scope: ["tenantId"],
      money: ["publicRatingSum", "publicRatingCount"],
      group: null,
    };
    const bill = {
      table: "Bill",
      columns: ["id", "tenantId", "branchId", "status", "totalCents"],
      identity: ["id"],
      scope: ["tenantId", "branchId"],
      money: ["totalCents"],
      group: "status",
    };
    const fingerprint = {
      version: 2,
      tables: {
        Bill: {
          rows: "29",
          sum_totalCents: "987654",
          digest: "0123456789abcdef0123456789abcdef",
        },
        StoreCustomerAccount: {
          rows: "2",
          sum_pointsBalance: "155",
          digest: "fedcba9876543210fedcba9876543210",
        },
        BranchSettings: {
          rows: "1",
          sum_publicRatingSum: "48",
          sum_publicRatingCount: "10",
          digest: "00112233445566778899aabbccddeeff",
        },
      },
      groups: {
        Bill: {
          "6b66a3e29065386e8ec08c90096172e2": {
            rows: "11",
            sum_totalCents: "123456",
          },
          "9d1db031656aba06cf1f49ae1e359423": {
            rows: "18",
            sum_totalCents: "864198",
          },
        },
      },
    };
    const published = await publishRealBackup({
      financialCatalog: [bill, points, rating],
      financialFingerprint: fingerprint,
    });
    const tables = published.manifest.financialCatalog.map(
      (entry) => entry.table,
    );
    assert.ok(tables.includes("StoreCustomerAccount"));
    assert.ok(tables.includes("BranchSettings"));
    assert.equal(published.manifest.financialCatalogVersion, 2);
    assert.equal(
      (await validateBackupManifest(published.manifest, READ)).backupId,
      BACKUP_ID,
    );

    // Pontos num manifesto SEM versao (v1) nao sao coerentes: o motor v1
    // nunca os descobria.
    const withoutVersion = structuredClone(published.manifest);
    delete withoutVersion.financialCatalogVersion;
    await assert.rejects(() => validateBackupManifest(withoutVersion, READ), {
      code: "BACKUP_CORRUPT",
    });

    // `digestOf` confere como o leitor: recalculado sobre o manifesto real,
    // da os digests gravados pelo backup.
    assert.equal(
      digestOf(published.manifest.financialCatalog),
      published.manifest.financialCatalogSha256,
    );
    assert.equal(
      digestOf(published.manifest.financialFingerprint),
      published.manifest.financialFingerprintSha256,
    );

    // Coluna fora da lista fechada, com os digests recalculados (o manifesto
    // e internamente coerente): reprova mesmo no v2.
    const outside = structuredClone(published.manifest);
    const entry = outside.financialCatalog.find(
      (item) => item.table === "StoreCustomerAccount",
    );
    entry.columns = entry.columns.map((column) =>
      column === "pointsBalance" ? "pointsWhatever" : column,
    );
    entry.money = ["pointsWhatever"];
    outside.financialFingerprint.tables.StoreCustomerAccount = {
      rows: "2",
      sum_pointsWhatever: "155",
      digest: "fedcba9876543210fedcba9876543210",
    };
    // O servico de backup nem consegue gravar isto (ele recusa a coluna);
    // os digests sao recalculados aqui, do mesmo jeito que o leitor confere.
    outside.financialCatalogSha256 = digestOf(outside.financialCatalog);
    outside.financialFingerprintSha256 = digestOf(outside.financialFingerprint);
    await assert.rejects(() => validateBackupManifest(outside, READ), {
      code: "BACKUP_CORRUPT",
    });
  });

  it("FAKE_ADAPTER: a sonda de backup so fala list/get/head, no fake in-memory E atravessando o cliente R2 de producao", async () => {
    const published = await publishRealBackup();
    const calls = [];
    const environment = enabledEnvironment();
    loadIntoR2(environment.BACKUPS, published);
    environment.BACKUPS = recordingBackups(environment.BACKUPS, calls);

    const results = await runDueProbes(readTestWatchdogConfig(environment), {
      now: NOW,
      force: true,
      fetcher: healthyFetcher(),
    });

    const backup = results.find((result) => result.check === "backup-r2");
    assert.deepEqual(backup, {
      check: "backup-r2",
      ok: true,
      code: "OK",
      notificationError: null,
    });
    assert.deepEqual(calls, ["list", "get", "head"]);

    // A MESMA sonda, agora atravessando o cliente R2 DE PRODUCAO montado por
    // readWatchdogConfig: o fake in-memory sai de cena e o unico duble passa a
    // ser o transporte HTTP. E aqui que os metadados que o db-backup gravou no
    // PutObject reencontram o leitor, ja como headers x-amz-meta-*.
    const wire = [];
    const overWire = await runDueProbes(
      realR2Config(enabledEnvironment(), s3Fetcher(published, { calls: wire })),
      { now: NOW, force: true, fetcher: healthyFetcher() },
    );
    assert.deepEqual(
      overWire.find((result) => result.check === "backup-r2"),
      { check: "backup-r2", ok: true, code: "OK", notificationError: null },
    );
    // Tres requisicoes assinadas, e so leitura: LIST, GET do manifesto, HEAD
    // do ciphertext.
    assert.deepEqual(
      wire.map(({ method }) => method),
      ["GET", "GET", "HEAD"],
    );
    assert.equal(wire[0].url.searchParams.get("list-type"), "2");
    assert.equal(wire[0].url.searchParams.get("prefix"), PREFIX);
    assert.equal(
      decodeURIComponent(wire[1].url.pathname),
      `/mawall-backups/${published.manifestKey}`,
    );
    assert.equal(
      decodeURIComponent(wire[2].url.pathname),
      `/mawall-backups/${published.objectKey}`,
    );

    // E a config REFUSA um binding que saiba escrever: nao basta o watchdog
    // nao chamar put, o cliente nao pode nem oferecer o verbo.
    for (const verb of ["put", "delete"]) {
      const writable = enabledEnvironment({
        BACKUPS: {
          ...recordingBackups(environment.BACKUPS, []),
          [verb]: () => undefined,
        },
      });
      assert.throws(
        () => readTestWatchdogConfig(writable),
        { code: "R2_S3_READ_CLIENT_INVALID" },
        `binding com ${verb} deveria ser recusado`,
      );
    }
  });

  it("FAULT_INJECTION: R2 indisponivel (rede morta ou 5xx) vira check vermelho tipado e o tick do watchdog nao derruba", async () => {
    const published = await publishRealBackup();
    // A falha e injetada NO TRANSPORTE, nao no codigo: quem traduz socket
    // morto em R2_S3_READ_UNAVAILABLE e 500 em R2_S3_READ_FAILED e o adapter
    // de producao. O teste nao monta nenhum codigo de erro.
    const faults = [
      {
        code: "R2_S3_READ_UNAVAILABLE",
        fail: async () => {
          throw new Error(
            `connect ETIMEDOUT ${"a".repeat(32)}.r2.cloudflarestorage.com:443`,
          );
        },
      },
      {
        code: "R2_S3_READ_FAILED",
        fail: async () =>
          bodyResponse("<Error><Code>InternalError</Code></Error>", {
            status: 503,
          }),
      },
    ];

    for (const { code, fail } of faults) {
      const environment = enabledEnvironment();
      const calls = [];

      const outcome = await runScheduledSafely(environment, {
        ...realR2Options(s3Fetcher(published, { calls, fail })),
        now: NOW,
        force: true,
        fetcher: healthyFetcher(),
      });

      // O tick COMPLETOU: a falha de um leitor externo nunca apaga a execucao.
      assert.equal(outcome.status, "completed");
      const backup = outcome.checks.find(
        (check) => check.check === "backup-r2",
      );
      assert.equal(backup.ok, false);
      assert.equal(backup.code, code);
      // Uma unica requisicao (a LIST): o adapter nao tenta o GET nem o HEAD
      // depois de a leitura morrer, e nao ha retry escondido.
      assert.equal(calls.length, 1);
      assert.equal(calls[0].method, "GET");

      // E as outras sondas seguiram: o vigia nao ficou cego por causa do R2.
      for (const check of ["api-live", "api-ready", "api-version"]) {
        assert.equal(
          outcome.checks.find((result) => result.check === check).ok,
          true,
          `${check} deveria seguir apesar do R2 ${code}`,
        );
      }
    }
  });

  it("FAULT_INJECTION: resposta malformada do R2 nao vira backup saudavel e nao apaga o estado anterior", async () => {
    const published = await publishRealBackup();
    const environment = enabledEnvironment();
    loadIntoR2(environment.BACKUPS, published);
    const healthy = await runDueProbes(readTestWatchdogConfig(environment), {
      now: NOW,
      force: true,
      fetcher: healthyFetcher(),
    });
    assert.equal(
      healthy.find((result) => result.check === "backup-r2").ok,
      true,
    );
    const stateBefore = new Map(environment.WATCHDOG_STATE.values);

    // Listagem sem pagina terminal e manifesto que nao e JSON: os dois casos
    // classicos de resposta quebrada do S3.
    const malformed = [
      {
        expected: "BACKUP_LIST_INCOMPLETE",
        backups: {
          async list() {
            return { objects: [], truncated: true, cursor: "same-cursor" };
          },
          async get() {
            throw new Error("nao deveria chegar ao get");
          },
          async head() {
            throw new Error("nao deveria chegar ao head");
          },
        },
      },
      {
        expected: "BACKUP_CORRUPT",
        backups: {
          async list() {
            return {
              objects: [{ key: MANIFEST_KEY, size: 10, uploaded: NOW }],
              truncated: false,
            };
          },
          async get() {
            return {
              arrayBuffer: async () =>
                new TextEncoder().encode("<html>nao e json</html>").buffer,
            };
          },
          async head() {
            throw new Error("nao deveria chegar ao head");
          },
        },
      },
    ];

    for (const { expected, backups } of malformed) {
      const broken = enabledEnvironment({
        WATCHDOG_STATE: environment.WATCHDOG_STATE,
        BACKUPS: backups,
      });
      const results = await runDueProbes(readTestWatchdogConfig(broken), {
        now: NOW,
        force: true,
        fetcher: healthyFetcher(),
      });
      const backup = results.find((result) => result.check === "backup-r2");
      assert.equal(backup.ok, false);
      assert.equal(backup.code, expected);
    }

    // A metrica do ultimo backup bom continua exatamente como estava: uma
    // leitura quebrada nunca reescreve a evidencia do backup anterior.
    assert.equal(
      environment.WATCHDOG_STATE.values.get(
        "metric:production:backup-finished-at",
      ),
      stateBefore.get("metric:production:backup-finished-at"),
    );
    assert.equal(
      environment.WATCHDOG_STATE.values.get(
        "metric:production:backup-finished-at",
      ),
      published.manifest.finishedAt,
    );
  });

  it("REPLAY_IDEMPOTENCY: ticks repetidos sobre o mesmo backup dao o mesmo veredito e gravam a metrica uma unica vez", async () => {
    const published = await publishRealBackup();
    const environment = enabledEnvironment();
    loadIntoR2(environment.BACKUPS, published);
    const state = environment.WATCHDOG_STATE;
    const metricPuts = [];
    const originalPut = state.put.bind(state);
    state.put = async (key, value) => {
      if (key === "metric:production:backup-finished-at") {
        metricPuts.push(value);
      }
      return originalPut(key, value);
    };

    const config = readTestWatchdogConfig(environment);
    const verdicts = [];
    for (let tick = 0; tick < 3; tick += 1) {
      const results = await runDueProbes(config, {
        now: NOW,
        force: true,
        fetcher: healthyFetcher(),
      });
      verdicts.push(results.find((result) => result.check === "backup-r2"));
    }

    assert.deepEqual(verdicts[1], verdicts[0]);
    assert.deepEqual(verdicts[2], verdicts[0]);
    assert.equal(verdicts[0].ok, true);
    // Exatamente uma escrita: o segundo e o terceiro tick sao no-op.
    assert.deepEqual(metricPuts, [published.manifest.finishedAt]);
  });
});
