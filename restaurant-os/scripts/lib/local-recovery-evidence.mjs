/** Local restore evidence is schema proof, never production RPO/RTO. */
export function assessLocalRecoveryEvidence(
  documents,
  schema,
  nowMs = Date.now(),
) {
  const candidates = documents
    .filter(
      ({ data }) =>
        data?.scope === "LOCAL_SCHEMA_RECOVERY_DRILL_FILESYSTEM_OBJECT_STORE",
    )
    .sort(
      (a, b) => Date.parse(b.data.finishedAt) - Date.parse(a.data.finishedAt),
    );
  const assessed = candidates.map(({ file, data }) => {
    const reasons = [];
    const current = Array.isArray(data.artifacts)
      ? data.artifacts.find((entry) => entry?.role === "current")
      : null;
    const finished = Date.parse(data.finishedAt);
    const ageDays = Math.floor((nowMs - finished) / 86_400_000);
    if (!Number.isFinite(finished) || finished > nowMs || ageDays > 30)
      reasons.push("LOCAL_EVIDENCE_EXPIRED_OR_INVALID_DATE");
    if (data.status !== "VERIFIED") reasons.push("LOCAL_DRILL_NOT_VERIFIED");
    if (
      !/^[a-f0-9]{40}$/u.test(data.currentSha ?? "") ||
      current?.sourceSha !== data.currentSha
    )
      reasons.push("LOCAL_SOURCE_IDENTITY_MISMATCH");
    if (
      !schema ||
      !current?.schema ||
      [
        "migrationCount",
        "migrationHead",
        "schemaFingerprint",
        "datamodelFingerprint",
      ].some((key) => current.schema[key] !== schema[key])
    )
      reasons.push("LOCAL_SCHEMA_DIFFERS_FROM_REPOSITORY");
    const restore = documents.find(
      (entry) =>
        entry.file === file.replace(/-summary\.json$/u, "-restore.json"),
    )?.data;
    if (
      !restore ||
      typeof restore.backupId !== "string" ||
      !restore.backupId.trim() ||
      restore.status !== "VERIFIED" ||
      restore.environment !== "staging" ||
      restore.gitSha !== data.currentSha ||
      restore.backupId !== data.backups?.current?.backupId ||
      restore.backupId !== data.restores?.current?.backupId ||
      restore.migrationsMatch !== true ||
      restore.sentinelsMatch !== true ||
      restore.financialFingerprintMatch !== true ||
      !Number.isSafeInteger(restore.financialMetricsCompared) ||
      !(restore.financialMetricsCompared > 0) ||
      !Number.isFinite(restore.rtoSeconds) ||
      restore.rtoSeconds < 0 ||
      Number(restore.sentinels?.migrations) !== current?.schema?.migrationCount
    )
      reasons.push("LOCAL_RESTORE_PROOF_MISSING_OR_MISMATCHED");
    if (
      data.verify?.deep?.status !== "VERIFIED" ||
      data.verify.deep.depth !== "plaintext" ||
      data.verify.deep.backupId !== restore?.backupId
    )
      reasons.push("LOCAL_DEEP_VERIFY_MISSING");
    const smoke = data.smokes?.["current-restore-current-code"];
    if (
      smoke?.status !== "VERIFIED" ||
      smoke.sourceSha !== data.currentSha ||
      smoke.databaseReadOnlyVerified !== true ||
      !Array.isArray(smoke.requests) ||
      !smoke.requests.length ||
      smoke.requests.some(
        (entry) =>
          !Number.isInteger(entry?.status) ||
          entry.status < 100 ||
          entry.status > 599 ||
          entry.status !== entry.expectedStatus,
      )
    )
      reasons.push("LOCAL_RESTORED_API_NOT_VERIFIED");
    return {
      file,
      scope: data.scope,
      counts: reasons.length === 0,
      reasons,
      sourceSha: data.currentSha,
      finishedAt: data.finishedAt,
      ageDays: Number.isFinite(ageDays) ? ageDays : null,
      migrationsAtDrillTime: current?.schema?.migrationCount ?? null,
      schemaFingerprint: current?.schema?.schemaFingerprint ?? null,
      restoreDurationMs:
        restore?.rtoSeconds == null
          ? null
          : Math.round(restore.rtoSeconds * 1000),
      financialMetricsCompared: restore?.financialMetricsCompared ?? null,
    };
  });
  return {
    restore: assessed.find((entry) => entry.counts) ?? assessed[0] ?? null,
  };
}
