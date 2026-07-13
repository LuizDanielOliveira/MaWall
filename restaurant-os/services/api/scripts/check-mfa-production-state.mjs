import pg from 'pg';

const { Pool } = pg;
const connectionString =
  process.env.DATABASE_PUBLIC_URL ?? process.env.DATABASE_URL;

if (!connectionString) {
  console.error('MFA_STATE_CHECK_FAILED: DATABASE_URL ausente');
  process.exit(1);
}

const pool = new Pool({
  connectionString,
  max: 1,
  connectionTimeoutMillis: 10_000,
  application_name: 'mawall-mfa-key-state-check',
});

try {
  const totals = await pool.query(`
    SELECT
      (SELECT count(*)::int FROM "MultiFactorCredential") AS "credentialCount",
      (SELECT count(*)::int FROM "MfaEnrollment") AS "enrollmentCount"
  `);
  const versions = await pool.query(`
    SELECT 'credential' AS kind, "keyVersion", count(*)::int AS count
    FROM "MultiFactorCredential"
    GROUP BY "keyVersion"
    UNION ALL
    SELECT 'enrollment' AS kind, "keyVersion", count(*)::int AS count
    FROM "MfaEnrollment"
    GROUP BY "keyVersion"
    ORDER BY kind, "keyVersion"
  `);

  console.log(
    JSON.stringify({
      ...totals.rows[0],
      versions: versions.rows,
    }),
  );
} catch (error) {
  const code =
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string'
      ? error.code
      : 'UNKNOWN';
  console.error(`MFA_STATE_CHECK_FAILED: ${code}`);
  process.exitCode = 1;
} finally {
  await pool.end().catch(() => undefined);
}
