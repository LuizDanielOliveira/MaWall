import assert from "node:assert/strict";
import { test } from "node:test";
import {
  assertNativeBackupSelection,
  assertNoPendingMigrations,
} from "../lib/recovery-backup-selection.mjs";

const SHA = "a".repeat(40);
const HEAD_296 = "20261003120000_loja_r4_agendamento_desligado";

function pair({ declared = 296, built = 296, head = HEAD_296 } = {}) {
  return {
    observed: {
      candidateSha: SHA,
      backups: [{ migrationCountDeclared: declared, migrationHead: head }],
    },
    build: {
      sourceSha: SHA,
      compilation: { exitCode: 0 },
      schemaIdentity: { migrationCount: built, migrationHead: HEAD_296 },
    },
  };
}

test("o schema do ensaio vem do manifesto E do artefato: 296 com 296 passa", () => {
  const { migrationCount, previous } = assertNativeBackupSelection(pair());
  assert.equal(migrationCount, 296);
  assert.equal(previous.migrationHead, HEAD_296);
});

test("o 256 de 23/09 nao esta mais escrito: um par 256/256 coerente tambem passa", () => {
  const value = pair({ declared: 256, built: 256, head: "h256" });
  value.build.schemaIdentity.migrationHead = "h256";
  assert.equal(assertNativeBackupSelection(value).migrationCount, 256);
});

test("backup e artefato em schemas diferentes sao recusados", () => {
  for (const value of [
    pair({ declared: 256 }),
    pair({ built: 295 }),
    pair({ head: "20260923150000_outra" }),
  ])
    assert.throws(
      () => assertNativeBackupSelection(value),
      /UNEXPECTED_BACKUP_OR_ARTIFACT_SELECTION/u,
    );
  const failedBuild = pair();
  failedBuild.build.compilation.exitCode = 2;
  assert.throws(
    () => assertNativeBackupSelection(failedBuild),
    /UNEXPECTED_BACKUP_OR_ARTIFACT_SELECTION/u,
  );
  const otherSha = pair();
  otherSha.observed.candidateSha = "b".repeat(40);
  assert.throws(
    () => assertNativeBackupSelection(otherSha),
    /UNEXPECTED_BACKUP_OR_ARTIFACT_SELECTION/u,
  );
});

test("depois do restore nada pode ficar pendente nem mudar de checksum", () => {
  const before = [
    { migration_name: "001", checksum: "x" },
    { migration_name: "002", checksum: "y" },
  ];
  assert.deepEqual(
    assertNoPendingMigrations({ before, after: before, migrationCount: 2 }),
    [],
  );
  assert.throws(
    () =>
      assertNoPendingMigrations({
        before,
        after: [...before, { migration_name: "003", checksum: "z" }],
        migrationCount: 3,
      }),
    /ISOLATED_MIGRATION_SET_MISMATCH/u,
  );
  assert.throws(
    () =>
      assertNoPendingMigrations({
        before,
        after: [before[0], { migration_name: "002", checksum: "changed" }],
        migrationCount: 2,
      }),
    /ISOLATED_MIGRATION_SET_MISMATCH/u,
  );
  assert.throws(
    () =>
      assertNoPendingMigrations({ before, after: before, migrationCount: 296 }),
    /ISOLATED_MIGRATION_SET_MISMATCH/u,
  );
});
