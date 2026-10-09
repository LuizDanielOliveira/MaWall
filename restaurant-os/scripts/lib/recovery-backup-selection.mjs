/**
 * SELECAO DO BACKUP NATIVO E DO ARTEFATO para `drill-recovery-fleet-local.mjs`.
 *
 * O ensaio de 23/09/2026 nasceu com o schema 256 escrito no codigo
 * (`migrationCountDeclared !== 256`, `after.length !== 256`): ele recusaria
 * qualquer backup do schema 296 que a producao grava hoje, e quem o
 * reutilizasse teria de editar o numero a mao — exatamente o tipo de edicao
 * que transforma uma prova em uma afirmacao. Aqui o numero vem dos DOIS lados
 * que precisam concordar: o manifesto lido no R2 (`migrationCountDeclared`,
 * `migrationHead`) e o artefato compilado (`schemaIdentity`).
 */
export function assertNativeBackupSelection({ observed, build }) {
  const previous = observed?.backups?.[0];
  const migrationCount = build?.schemaIdentity?.migrationCount;
  if (
    !Number.isSafeInteger(migrationCount) ||
    migrationCount <= 0 ||
    previous?.migrationCountDeclared !== migrationCount ||
    typeof build?.schemaIdentity?.migrationHead !== "string" ||
    previous?.migrationHead !== build.schemaIdentity.migrationHead ||
    build?.compilation?.exitCode !== 0 ||
    !/^[a-f0-9]{40}$/u.test(build?.sourceSha ?? "") ||
    observed?.candidateSha !== build.sourceSha
  )
    throw new Error("UNEXPECTED_BACKUP_OR_ARTIFACT_SELECTION");
  return { previous, migrationCount };
}

/**
 * Depois do restore, `migrate deploy` do MESMO artefato nao pode aplicar nada
 * nem mexer no checksum de migration ja aplicada: backup e artefato estao no
 * mesmo schema por construcao (ver `assertNativeBackupSelection`).
 */
export function assertNoPendingMigrations({ before, after, migrationCount }) {
  const added = after.filter(
    (row) => !before.some((old) => old.migration_name === row.migration_name),
  );
  if (
    after.length !== migrationCount ||
    added.length !== 0 ||
    before.some(
      (row) =>
        after.find((value) => value.migration_name === row.migration_name)
          ?.checksum !== row.checksum,
    )
  )
    throw new Error("ISOLATED_MIGRATION_SET_MISMATCH");
  return added;
}
