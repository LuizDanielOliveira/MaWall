import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  BETA_PROFILE,
  RELEASE_SERVICES,
  canonicalCapabilityKeyProblems,
  candidateIdentityProblems,
  candidateManifestProblems,
  migrationPolicyFindings,
  REVIEWED_BETA_MIGRATION_EXCEPTIONS,
  migrationHistoryProblems,
  parseExpectedToolchain,
  parseGitStatus,
  sanitizeEvidenceText,
  strictVersionIdentityProblems,
  toolchainProblems,
  worktreeProblems,
  writeJsonAtomic,
} from "../lib/release-candidate.mjs";

const SHA = "1dcb53badf370fe3274e380974d97daae2b584f4";
const OTHER_SHA = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const BRANCH = "codex/rel-00-20260811";

test("toolchain exige versoes exatas declaradas no package raiz", () => {
  const expected = parseExpectedToolchain({
    engines: { node: "22.23.1" },
    packageManager: "pnpm@11.9.0+sha512.integrity",
  });

  assert.deepEqual(expected, { node: "22.23.1", pnpm: "11.9.0" });
  assert.deepEqual(
    toolchainProblems({
      expected,
      actual: { node: "22.23.1", pnpm: "11.9.0" },
    }),
    [],
  );
  assert.match(
    toolchainProblems({
      expected,
      actual: { node: "24.16.0", pnpm: "11.9.0" },
    })[0],
    /Node 24\.16\.0.*22\.23\.1/u,
  );
  assert.throws(
    () =>
      parseExpectedToolchain({
        engines: { node: ">=22" },
        packageManager: "pnpm@11.9.0",
      }),
    /versao exata/u,
  );
});

test("identidade do candidato exige SHA completo e igualdade com HEAD e branch", () => {
  assert.deepEqual(
    candidateIdentityProblems({
      candidateSha: SHA,
      candidateBranch: BRANCH,
      actualSha: SHA,
      actualBranch: BRANCH,
    }),
    [],
  );
  assert.equal(
    candidateIdentityProblems({
      candidateSha: SHA.slice(0, 8),
      candidateBranch: BRANCH,
      actualSha: SHA,
      actualBranch: BRANCH,
    }).length,
    1,
  );
  assert.equal(
    candidateIdentityProblems({
      candidateSha: SHA,
      candidateBranch: "main",
      actualSha: SHA,
      actualBranch: BRANCH,
    }).length,
    1,
  );
  assert.equal(
    candidateIdentityProblems({
      candidateSha: OTHER_SHA,
      candidateBranch: BRANCH,
      actualSha: SHA,
      actualBranch: BRANCH,
    }).length,
    1,
  );
});

test("worktree aceita somente o settings local exato e recusa toda outra sujeira", () => {
  const allowed = "restaurant-os/.claude/settings.local.json";
  assert.deepEqual(worktreeProblems(parseGitStatus(`?? ${allowed}\n`)), []);
  assert.match(
    worktreeProblems(
      parseGitStatus(`?? ${allowed}\n M restaurant-os/package.json\n`),
    )[0],
    /restaurant-os\/package\.json/u,
  );
  assert.match(
    worktreeProblems(
      parseGitStatus("?? restaurant-os/.claude/other.local.json\n"),
    )[0],
    /other\.local\.json/u,
  );
  assert.match(
    worktreeProblems(parseGitStatus(`R  old.txt -> ${allowed}\n`))[0],
    /old\.txt/u,
  );
});

test("manifesto congela perfil beta e rollback por todos os servicos sem IDs inventados", () => {
  const manifest = validManifest();
  assert.deepEqual(candidateManifestProblems(manifest), []);

  manifest.betaProfile.PUBLIC_PIX_ONLINE = "on";
  assert.match(
    candidateManifestProblems(manifest).join("\n"),
    /PUBLIC_PIX_ONLINE/u,
  );

  const withFakeDeployment = validManifest();
  withFakeDeployment.services.api.rollbackTarget.deploymentId = "inventado-123";
  assert.match(
    candidateManifestProblems(withFakeDeployment).join("\n"),
    /deploymentId.*null/u,
  );

  const missingService = validManifest();
  delete missingService.services[RELEASE_SERVICES[0]];
  assert.match(
    candidateManifestProblems(missingService).join("\n"),
    /services/u,
  );
});

test("perfil beta usa exatamente as chaves canonicas do backend", () => {
  const source = `
export const RELEASE_CAPABILITY_DEFINITIONS = {
  PUBLIC_STOREFRONT: { kind: 'boolean' },
  AI_MODE: { kind: 'ai-mode' },
} as const;
`;
  assert.deepEqual(
    canonicalCapabilityKeyProblems({
      source,
      manifestProfile: { PUBLIC_STOREFRONT: "true", AI_MODE: "off" },
    }),
    [],
  );
  assert.match(
    canonicalCapabilityKeyProblems({
      source,
      manifestProfile: { PUBLIC_STOREFRONT: "true", EXTRA: "false" },
    })[0],
    /divergem/u,
  );
});

test("perfil beta versionado acompanha o catalogo canonico real do backend", async () => {
  const source = await readFile(
    new URL(
      "../../services/api/src/config/release-capabilities.ts",
      import.meta.url,
    ),
    "utf8",
  );
  assert.deepEqual(
    canonicalCapabilityKeyProblems({
      source,
      manifestProfile: BETA_PROFILE,
    }),
    [],
  );
});

test("migration policy barra operacoes destrutivas inclusive em ALTER multiacao", () => {
  const additive = migrationPolicyFindings([
    {
      path: "services/api/prisma/migrations/20260812000000_add_safe/migration.sql",
      sql: 'ALTER TABLE "Bill" ADD COLUMN "note" TEXT;',
    },
  ]);
  assert.deepEqual(additive, []);

  const destructive = migrationPolicyFindings([
    {
      path: "services/api/prisma/migrations/20260812000100_bad/migration.sql",
      sql: 'ALTER TABLE "Bill" ADD COLUMN "note" TEXT, DROP COLUMN "totalCents";',
    },
    {
      path: "services/api/prisma/migrations/20260812000200_bad_data/migration.sql",
      sql: 'DELETE FROM "Order";',
    },
    {
      path: "services/api/prisma/migrations/20260812000201_bad_finance/migration.sql",
      sql: 'UPDATE "Bill" SET "paidCents" = 0;',
    },
  ]);
  assert.equal(destructive.length, 3);
  assert.equal(destructive[0].rule, "drop-column");
  assert.equal(destructive[1].rule, "data-write");
  assert.equal(destructive[2].rule, "data-write");
  assert.ok(
    destructive.every((finding) => !Object.hasOwn(finding, "statement")),
  );

  assert.deepEqual(
    migrationPolicyFindings([
      {
        path: "services/api/prisma/migrations/20260812000300_comment/migration.sql",
        sql: '-- DROP TABLE "Bill";\nCREATE INDEX "Bill_note_idx" ON "Bill"("note");',
      },
    ]),
    [],
  );
});

test("migration exceptions are exact path, rule and statement digests", () => {
  // A contagem e travada de proposito: abrir excecao para uma migracao exige
  // tocar este teste, entao nenhuma escrita de dados entra sem revisao. A 7a
  // e o backfill dos FloorObject das plantas nascidas incompletas (15/08).
  // Da 8a a 9a: as chaves document.* que nasciam de script manual e deixavam
  // o dono sem impressao num cargo protegido que a tela nao corrige (15/08).
  // Da 10a a 12a: a separacao da autoridade de cortesia (bill.courtesy.apply)
  // — catalogo, compatibilidade por cargo e rotulo (15/08).
  // A 13a NAO e escrita de dado: e o DROP+ADD da checagem MONEY-01 de
  // CashMovement, que devolve vida ao ajuste negativo de caixa (15/08).
  assert.equal(REVIEWED_BETA_MIGRATION_EXCEPTIONS.length, 13);
  assert.equal(
    new Set(
      REVIEWED_BETA_MIGRATION_EXCEPTIONS.map(
        ({ path, rule, statementSha256 }) =>
          `${path}:${rule}:${statementSha256}`,
      ),
    ).size,
    REVIEWED_BETA_MIGRATION_EXCEPTIONS.length,
  );
  for (const exception of REVIEWED_BETA_MIGRATION_EXCEPTIONS) {
    assert.match(exception.path, /^services\/api\/prisma\/migrations\//u);
    assert.match(exception.statementSha256, /^[0-9a-f]{64}$/u);
    assert.ok(exception.rationale.length >= 40);
  }

  const reviewed = REVIEWED_BETA_MIGRATION_EXCEPTIONS[0];
  assert.equal(
    migrationPolicyFindings([
      {
        path: reviewed.path,
        sql: 'UPDATE "Bill" SET "paidCents" = 0;',
      },
    ]).length,
    1,
    "a reviewed path never authorizes another statement",
  );
});

test("PUB-01 scrub exception authorizes only the fail-closed legacy transition", async () => {
  const path =
    "services/api/prisma/migrations/20260812045000_pub01_public_order_idempotency/migration.sql";
  const sql = await readFile(join(process.cwd(), path), "utf8");
  assert.deepEqual(migrationPolicyFindings([{ path, sql }]), []);

  const unsafeRetryLane = sql.replace(
    '"fingerprintVersion" = NULL',
    '"fingerprintVersion" = 1',
  );
  const findings = migrationPolicyFindings([{ path, sql: unsafeRetryLane }]);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].rule, "data-write");
  assert.notEqual(
    findings[0].statementSha256,
    REVIEWED_BETA_MIGRATION_EXCEPTIONS.find(
      (exception) => exception.path === path,
    )?.statementSha256,
  );
});

test("historico de migration recusa alteracao, delete e rename", () => {
  assert.deepEqual(migrationHistoryProblems(""), []);
  const problems = migrationHistoryProblems(
    "M\tservices/api/prisma/migrations/existing/migration.sql\n" +
      "D\tservices/api/prisma/migrations/old/migration.sql\n" +
      "R100\tservices/api/prisma/migrations/a/migration.sql\tservices/api/prisma/migrations/b/migration.sql\n",
  );
  assert.equal(problems.length, 3);
  assert.match(problems[0], /alterada/u);
  assert.match(problems[1], /removida/u);
  assert.match(problems[2], /renomeada/u);
});

test("identidade strict recusa commit null, SHA divergente e chaves extras", () => {
  const base = {
    service: "restaurant-os-web",
    commit: SHA,
    builtAt: "2026-08-12T03:00:00.000Z",
    configFingerprint: "sha256:0123456789abcdef",
  };
  assert.deepEqual(
    strictVersionIdentityProblems(base, {
      expectedService: "restaurant-os-web",
      expectedCommit: SHA,
    }),
    [],
  );
  assert.match(
    strictVersionIdentityProblems(
      { ...base, commit: null },
      {
        expectedService: "restaurant-os-web",
        expectedCommit: SHA,
      },
    ).join("\n"),
    /commit.*nulo/u,
  );
  assert.match(
    strictVersionIdentityProblems(
      { ...base, commit: OTHER_SHA },
      {
        expectedService: "restaurant-os-web",
        expectedCommit: SHA,
      },
    ).join("\n"),
    /diverge/u,
  );
  assert.match(
    strictVersionIdentityProblems(
      { ...base, token: "nao pode" },
      {
        expectedService: "restaurant-os-web",
        expectedCommit: SHA,
      },
    ).join("\n"),
    /chaves/u,
  );
});

test("sanitizacao remove credenciais e tokens sem registrar o valor", () => {
  const secretUrl = new URL("postgresql://db.example.com:5432/prod");
  secretUrl.username = "alice";
  secretUrl.password = "super-secret";
  const secret = secretUrl.toString();
  const token = "sk.eyJabcdefghijk.ABCDEFGHIJK";
  const sanitized = sanitizeEvidenceText(
    `falhou DATABASE_URL=${secret} token=${token}`,
  );
  assert.equal(sanitized.includes("super-secret"), false);
  assert.equal(sanitized.includes(token), false);
  assert.match(sanitized, /\[REDACTED/u);
});

test("evidence JSON e gravado atomicamente sem deixar temporario", async () => {
  const directory = await mkdtemp(join(tmpdir(), "release-evidence-"));
  const target = join(directory, "nested", "evidence.json");
  await writeJsonAtomic(target, { schemaVersion: 1, result: "PASS" });
  await writeJsonAtomic(target, { schemaVersion: 1, result: "NO_GO" });

  assert.deepEqual(JSON.parse(await readFile(target, "utf8")), {
    schemaVersion: 1,
    result: "NO_GO",
  });
  assert.deepEqual(await readdir(join(directory, "nested")), ["evidence.json"]);
});

function validManifest() {
  return {
    schemaVersion: 1,
    releaseId: "rel-00-beta-foundation",
    candidate: {
      branch: BRANCH,
      baseSha: SHA,
      shaBinding: "operator-supplied-full-sha",
    },
    schema: {
      migrationHead: "20260811180000_desistencia_do_cliente",
      schemaFingerprint: "sha256:33b62f19a4c7e8ca",
      migrationCount: 188,
    },
    betaProfile: { ...BETA_PROFILE },
    runtimePrerequisites: { PUBLIC_STORE_ENABLED: "true" },
    branchCapabilities: { CASH_CARD_ON_DELIVERY: "per-branch" },
    services: Object.fromEntries(
      RELEASE_SERVICES.map((service) => [
        service,
        {
          platform: "railway",
          rollbackTarget: {
            gitSha: SHA,
            deploymentId: null,
            deploymentIdState: "EXTERNAL_INVENTORY_PENDING",
          },
        },
      ]),
    ),
  };
}
