import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CATALOG_RECOVERY_IDS as ID,
  assertCatalogPublicationFixtureAbsent,
  assertCatalogRecoverySnapshot,
  catalogRecoveryFingerprint,
  proveCatalogPublicationRecoveryBarriers,
  seedCatalogPublicationRecoveryFixture,
  verifyCatalogPublicationRecoveryPredicates,
} from "../lib/catalog-publication-recovery-fixture.mjs";

test("schema anterior sem enum nao recebe nenhuma escrita da fixture", async () => {
  const calls = [];
  const result = await seedCatalogPublicationRecoveryFixture(async (sql) => {
    calls.push(sql);
    return [{ supported: false }];
  });
  assert.equal(result.status, "NOT_APPLICABLE");
  assert.equal(calls.length, 1);
  assert.match(calls[0], /^SELECT EXISTS/u);
});

test("fixture grava recibo inteiro e filhos antes da rotacao, sucessores depois", async () => {
  const writes = [];
  const result = await seedCatalogPublicationRecoveryFixture(
    async (sql, params) => {
      if (sql.startsWith("SELECT EXISTS")) return [{ supported: true }];
      writes.push({ sql, params });
      return [];
    },
  );
  assert.equal(result.commands, 5);
  const commands = writes.filter(({ sql }) =>
    sql.includes('INSERT INTO "ProviderCommandJournal"'),
  );
  const rotateAt = writes.findIndex(({ sql }) =>
    sql.includes('UPDATE "IntegrationConnection"'),
  );
  assert.equal(commands.length, 5);
  assert.equal(
    writes
      .slice(0, rotateAt)
      .filter(({ sql }) => sql.includes('INSERT INTO "ProviderCommandJournal"'))
      .length,
    3,
  );
  assert.deepEqual(
    commands.map(({ params }) => params[4]),
    [1, 1, 1, 2, 2],
  );
  const payload = JSON.parse(commands[0].params[10]);
  assert.equal(commands[0].params[7], "PUBLISH_CATALOG_ITEM");
  assert.equal(commands[0].params[8], "FAILED");
  assert.deepEqual(
    { ...payload.catalogReceipt, expectedPublication: undefined },
    {
      batchId: "drill-accepted-batch",
      resourceId: null,
      wholeBatch: true,
      expectedResourceIds: [ID.item, ID.option],
      expectedPublication: undefined,
    },
  );
  assert.equal(
    payload.catalogReceipt.expectedPublication.name,
    "Synthetic meal",
  );
  assert.equal(
    payload.catalogReceipt.expectedPublication.imagePath,
    "synthetic/meal.webp",
  );
  assert.equal(
    payload.catalogReceipt.expectedPublication.groups[0].options[0].priceCents,
    100,
  );
  assert.equal(payload.catalogUncertainty, true);
  assert.deepEqual(payload.resourceKeys, [
    `ITEM:${ID.item}`,
    `OPTION:${ID.option}`,
  ]);
  for (const child of commands.slice(1, 3)) {
    assert.equal(child.params[8], "PENDING");
    assert.equal(child.params[9], 0);
    assert.equal(JSON.parse(child.params[10]).publicationCommandId, ID.parent);
  }
});

test("snapshot rejeita perda de receipt, CAS, sequencia, pendencia ou dependencias", () => {
  const snapshot = {
    connection: [{ executionRevision: 2 }],
    commands: [
      {
        id: ID.parent,
        status: "FAILED",
        sequence: "9007199254740993",
        updatedAt: "token",
        payload: {
          catalogUncertainty: true,
          catalogReceipt: { batchId: "batch", wholeBatch: true },
        },
      },
      {
        id: ID.itemChild,
        status: "PENDING",
        payload: { publicationCommandId: ID.parent },
      },
    ],
  };
  assertCatalogRecoverySnapshot(snapshot, structuredClone(snapshot));
  const reordered = {
    commands: snapshot.commands,
    connection: [{ executionRevision: 2 }],
  };
  assert.equal(
    catalogRecoveryFingerprint(snapshot),
    catalogRecoveryFingerprint(reordered),
  );
  for (const mutate of [
    (value) => {
      value.commands[0].payload.catalogReceipt.wholeBatch = false;
    },
    (value) => {
      value.commands[0].payload.catalogReceipt.batchId = "different";
    },
    (value) => {
      value.commands[0].payload.catalogUncertainty = false;
    },
    (value) => {
      value.commands[0].updatedAt = "other-token";
    },
    (value) => {
      value.commands[0].sequence = "9007199254740992";
    },
    (value) => {
      value.commands[0].status = "SUCCEEDED";
    },
    (value) => {
      delete value.commands[1].payload.publicationCommandId;
    },
    (value) => {
      value.connection[0].executionRevision = 1;
    },
    (value) => {
      value.commands.pop();
    },
  ]) {
    const changed = structuredClone(snapshot);
    mutate(changed);
    assert.throws(
      () => assertCatalogRecoverySnapshot(snapshot, changed),
      /CATALOG_RECOVERY_SNAPSHOT_MISMATCH/u,
    );
  }
});

test("restore anterior e forward nao podem inventar os comandos posteriores ao backup", () => {
  assertCatalogPublicationFixtureAbsent({ connection: [], commands: [] });
  for (const value of [
    { connection: [{}], commands: [] },
    { connection: [], commands: [{}] },
  ])
    assert.throws(
      () => assertCatalogPublicationFixtureAbsent(value),
      /FUTURE_FIXTURE/u,
    );
});

function predicateFixture(overrides = {}) {
  const rows = [
    ID.parent,
    ID.itemChild,
    ID.optionChild,
    ID.itemSuccessor,
    ID.optionSuccessor,
  ].map((id) => ({ id, sequence: 1n, createdAt: new Date(0) }));
  return {
    tx: { providerCommandJournal: { findMany: async () => rows } },
    helpers: {
      catalogCommandResourceKeys: (command) => [command.id],
      publicationDependencySatisfied: async () => false,
      findCatalogResourceBlocker: async (_tx, _scope, keys) =>
        keys[0] === "ITEM:drill-unrelated-product" ? null : { id: ID.parent },
      ...overrides,
    },
  };
}

test("prova exige os dois filhos bloqueados, ambas identidades e ausencia de bloqueio indevido", async () => {
  const fixture = predicateFixture();
  const result = await verifyCatalogPublicationRecoveryPredicates(
    fixture.tx,
    fixture.helpers,
  );
  assert.equal(result.blockedChildren, 2);
  assert.equal(result.barriers.length, 2);
  for (const [overrides, error] of [
    [
      { publicationDependencySatisfied: async () => true },
      /CHILD_NOT_BLOCKED/u,
    ],
    [
      { findCatalogResourceBlocker: async () => null },
      /SUCCESSOR_NOT_BLOCKED/u,
    ],
    [
      { findCatalogResourceBlocker: async () => ({ id: "other-command" }) },
      /SUCCESSOR_NOT_BLOCKED/u,
    ],
    [
      { findCatalogResourceBlocker: async () => ({ id: ID.parent }) },
      /UNRELATED_RESOURCE_BLOCKED/u,
    ],
  ]) {
    const invalid = predicateFixture(overrides);
    await assert.rejects(
      verifyCatalogPublicationRecoveryPredicates(invalid.tx, invalid.helpers),
      error,
    );
  }
  await assert.rejects(
    verifyCatalogPublicationRecoveryPredicates(
      {
        providerCommandJournal: { findMany: async () => [] },
      },
      fixture.helpers,
    ),
    /ROWS_MISSING/u,
  );
});

test("prova do artefato recusa qualquer banco fora do alvo local descartavel antes de imports", async () => {
  for (const databaseUrl of [
    "postgresql://localhost:5432/mawall_test_drill_" + "a".repeat(32),
    "postgresql://127.0.0.1:5432/production",
    "postgresql://remote:5432/mawall_test_drill_" + "a".repeat(32),
    "postgresql://127.0.0.1:5432/mawall_test_drill_" +
      "a".repeat(32) +
      "?host=remote",
  ])
    await assert.rejects(
      proveCatalogPublicationRecoveryBarriers({
        source: "/does-not-exist",
        databaseUrl,
      }),
      /TARGET_REFUSED/u,
    );
});
