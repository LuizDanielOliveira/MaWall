import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  assertMigrationWindow,
  evidenceStem,
  parseOptions,
} from "../drill-recovery-schema-local.mjs";
import {
  assertLocalObjectKey,
  createLocalObjectStore,
} from "../lib/local-object-store.mjs";

const A = "a".repeat(40);
const B = "b".repeat(40);

test("o ensaio exige os dois commits completos e diferentes", () => {
  const base = ["--postgres-bin", "/pg", "--evidence-dir", "/ev"];
  assert.throws(
    () => parseOptions([...base, "--current-sha", A, "--previous-sha", A]),
    /ARTIFACT_IDENTITIES_REQUIRED/u,
  );
  assert.throws(
    () => parseOptions([...base, "--current-sha", "abc", "--previous-sha", B]),
    /ARTIFACT_IDENTITIES_REQUIRED/u,
  );
  assert.throws(
    () => parseOptions([...base, "--current-sha", A, "--sha", B]),
    /ARGUMENT_INVALID/u,
  );
  const parsed = parseOptions([
    ...base,
    "--current-sha",
    A,
    "--previous-sha",
    B,
  ]);
  assert.equal(parsed.databaseAdminUrl, null);
  assert.equal(parsed.previousBackupEngine, "previous");
});

test("motor corrigido para backup previo exige escolha explicita, sem fallback", () => {
  const args = [
    "--postgres-bin",
    "/pg",
    "--evidence-dir",
    "/ev",
    "--current-sha",
    A,
    "--previous-sha",
    B,
  ];
  assert.equal(
    parseOptions([...args, "--previous-backup-engine", "current"])
      .previousBackupEngine,
    "current",
  );
  for (const value of ["auto", "fallback", "skip", "CURRENT"])
    assert.throws(
      () => parseOptions([...args, "--previous-backup-engine", value]),
      /PREVIOUS_BACKUP_ENGINE_INVALID/u,
    );
});

test("servidor compartilhado: so loopback, sempre com URL e prefixo juntos", () => {
  const base = [
    "--postgres-bin",
    "/pg",
    "--evidence-dir",
    "/ev",
    "--current-sha",
    A,
    "--previous-sha",
    B,
  ];
  for (const extra of [
    ["--database-admin-url", "postgresql://postgres@127.0.0.1:5432/postgres"],
    ["--database-prefix", "rec"],
    [
      "--database-admin-url",
      "postgresql://postgres@db.railway.internal:5432/railway",
      "--database-prefix",
      "rec",
    ],
    [
      "--database-admin-url",
      "postgresql://postgres@127.0.0.1:5432/postgres",
      "--database-prefix",
      "Rec;drop",
    ],
    [
      "--database-admin-url",
      "postgresql://postgres@127.0.0.1:5432/postgres?host=remote",
      "--database-prefix",
      "rec",
    ],
  ])
    assert.throws(() => parseOptions([...base, ...extra]), /SHARED_SERVER_/u);
  const parsed = parseOptions([
    ...base,
    "--database-admin-url",
    "postgresql://postgres@127.0.0.1:5432/postgres",
    "--database-prefix",
    "rec",
  ]);
  assert.equal(parsed.databasePrefix, "rec");
  assert.equal(
    parsed.databaseAdminUrl,
    "postgresql://postgres@127.0.0.1:5432/postgres",
  );
  assert.equal(parseOptions(base).databaseAdminUrl, null);
  assert.equal(parseOptions(base).databasePrefix, "mawall_test");
});

test("a janela de migration vem dos exports, nunca de um numero escrito", () => {
  const previous = ["001_a", "002_b"];
  assert.deepEqual(assertMigrationWindow(previous, [...previous, "003_c"]), [
    "003_c",
  ]);
  // Sem migration nova nao ha rollback de migration a ensaiar.
  assert.throws(
    () => assertMigrationWindow(previous, previous),
    /MIGRATION_WINDOW_INVALID/u,
  );
  // Historia reescrita (migration do anterior trocada) e recusada.
  assert.throws(
    () => assertMigrationWindow(previous, ["001_a", "002_x", "003_c"]),
    /MIGRATION_WINDOW_INVALID/u,
  );
  assert.equal(
    evidenceStem(296, new Date("2026-10-09T12:00:00.000Z")),
    "recovery-schema296-local-2026-10-09T12-00-00-000Z",
  );
  assert.throws(() => evidenceStem(0), /MIGRATION_COUNT_INVALID/u);
});

test("chaves fora do alfabeto do motor nunca viram caminho", () => {
  for (const key of [
    "../escape",
    "/absolute",
    "mawall-staging/../../x",
    "a//b",
    "",
    "mawall-staging/daily/2026/10/x y",
  ])
    assert.throws(() => assertLocalObjectKey(key), /LOCAL_OBJECT_KEY_REFUSED/u);
  assert.equal(
    assertLocalObjectKey("mawall-staging/daily/2026/10/x.manifest.json"),
    "mawall-staging/daily/2026/10/x.manifest.json",
  );
});

test("o destino local preserva bytes, metadados, listagem e recusa sobrescrever", async () => {
  const root = await mkdtemp(join(tmpdir(), "mawall-object-store-test-"));
  try {
    const operations = {};
    const store = createLocalObjectStore(root, operations);
    const body = join(root, "body.bin");
    await writeFile(body, Buffer.from([1, 2, 3, 4]));
    const key = "mawall-staging/daily/2026/10/x.dump.age";
    await store.putFile({
      key,
      path: body,
      metadata: { "Backup-Id": "id-1", "encrypted-sha256": "f".repeat(64) },
    });
    assert.deepEqual(await store.headObject({ key }), {
      size: 4,
      metadata: { "backup-id": "id-1", "encrypted-sha256": "f".repeat(64) },
    });
    await assert.rejects(
      store.putFile({ key, path: body, metadata: {} }),
      /EEXIST/u,
    );
    await store.putJson({
      key: "mawall-staging/daily/2026/10/x.manifest.json",
      value: { ok: true },
      metadata: {},
    });
    await store.copyObject({
      sourceKey: key,
      targetKey: "mawall-staging/weekly/2026/10/x.dump.age",
    });
    const listed = await store.listObjects({ prefix: "mawall-staging/daily/" });
    assert.deepEqual(
      listed.map((entry) => entry.key),
      [key, "mawall-staging/daily/2026/10/x.manifest.json"],
    );
    assert.deepEqual(
      await store.getJson({
        key: "mawall-staging/daily/2026/10/x.manifest.json",
      }),
      { ok: true },
    );
    await store.deleteObject({ key });
    await assert.rejects(store.headObject({ key }), /LOCAL_OBJECT_NOT_FOUND/u);
    assert.equal(operations.PUT, 3);
    assert.equal(operations.COPY, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
