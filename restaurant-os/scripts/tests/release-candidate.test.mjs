import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  BETA_PROFILE,
  FULL_CAPABILITY_REQUIRED_ADAPTERS,
  FULL_CAPABILITY_SANDBOX_CAPABILITIES,
  RELEASE_SERVICES,
  canonicalCapabilityKeyProblems,
  candidateInventoryBindingProblems,
  candidateIdentityProblems,
  candidateManifestProblems,
  fullCapabilitySandboxProblems,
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
import { parseStrictJsonBytes } from "../lib/release-runner.mjs";

const SHA = "1dcb53badf370fe3274e380974d97daae2b584f4";
const OTHER_SHA = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const BRANCH = "codex/rel-00-20260811";
const VERSIONED_MANIFEST = JSON.parse(
  await readFile(
    new URL("../../docs/releases/rel-00-beta-candidate.json", import.meta.url),
    "utf8",
  ),
);
const VERSIONED_INVENTORY = JSON.parse(
  await readFile(
    new URL(
      "../../docs/releases/rel-00-railway-inventory-2026-08-20.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
const VERSIONED_SANDBOX = JSON.parse(
  await readFile(
    new URL(
      "../../docs/releases/full-capability-sandbox.json",
      import.meta.url,
    ),
    "utf8",
  ),
);

test("binding do inventario preserva bytes invalidos sem colisao por normalizacao UTF-8", () => {
  const invalidUtf8 = Buffer.from([0x7b, 0x22, 0x78, 0x22, 0x3a, 0xff, 0x7d]);
  const replacementUtf8 = Buffer.from([
    0x7b, 0x22, 0x78, 0x22, 0x3a, 0xef, 0xbf, 0xbd, 0x7d,
  ]);
  const manifest = structuredClone(VERSIONED_MANIFEST);
  manifest.railwayInventoryBinding.sha256 = `sha256:${createHash("sha256")
    .update(invalidUtf8)
    .digest("hex")}`;
  const exactProblems = candidateInventoryBindingProblems({
    manifest,
    inventory: VERSIONED_INVENTORY,
    inventoryText: invalidUtf8,
    sandboxProfile: VERSIONED_SANDBOX,
  });
  assert.equal(
    exactProblems.some((problem) =>
      problem.startsWith("railwayInventoryBinding.sha256 diverge"),
    ),
    false,
  );

  manifest.railwayInventoryBinding.sha256 = `sha256:${createHash("sha256")
    .update(replacementUtf8)
    .digest("hex")}`;
  assert.ok(
    candidateInventoryBindingProblems({
      manifest,
      inventory: VERSIONED_INVENTORY,
      inventoryText: invalidUtf8,
      sandboxProfile: VERSIONED_SANDBOX,
    }).some((problem) =>
      problem.startsWith("railwayInventoryBinding.sha256 diverge"),
    ),
  );
});

test("parser de artefato versionado recusa UTF-8 invalido em vez de substituir bytes", () => {
  assert.deepEqual(
    parseStrictJsonBytes(Buffer.from('{"ok":true}\n', "utf8"), "fixture"),
    { ok: true },
  );
  assert.throws(
    () =>
      parseStrictJsonBytes(
        Buffer.from([0x7b, 0x22, 0x78, 0x22, 0x3a, 0x22, 0xff, 0x22, 0x7d]),
        "fixture",
      ),
    /UTF-8 invalido/u,
  );
});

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

test("manifesto v2 separa policy de migration e rollback observado por servico", () => {
  const manifest = validManifest();
  assert.deepEqual(candidateManifestProblems(manifest), []);
  assert.equal(manifest.betaProfile.PUBLIC_PIX_ONLINE, "false");
  assert.equal(manifest.betaProfile.IFOOD_ENABLED, "false");
  assert.equal(manifest.betaProfile.INTEGRATION_WRITES_ENABLED, "false");

  manifest.betaProfile.PUBLIC_PIX_ONLINE = "on";
  assert.match(
    candidateManifestProblems(manifest).join("\n"),
    /PUBLIC_PIX_ONLINE/u,
  );

  const withInvalidRollback = validManifest();
  withInvalidRollback.services.api.rollback.targetRef = "inventado";
  assert.match(
    candidateManifestProblems(withInvalidRollback).join("\n"),
    /targetRef.*deployment observado/u,
  );

  const legacyV1 = validManifest();
  legacyV1.schemaVersion = 1;
  assert.match(candidateManifestProblems(legacyV1).join("\n"), /deve ser 2/u);

  const missingService = validManifest();
  delete missingService.services[RELEASE_SERVICES[0]];
  assert.match(
    candidateManifestProblems(missingService).join("\n"),
    /services/u,
  );
});

test("FULL_CAPABILITY_SANDBOX enumera tudo e nunca promove adapter fake/manual/shadow/disabled", async () => {
  const profile = JSON.parse(
    await readFile(
      new URL(
        "../../docs/releases/full-capability-sandbox.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  assert.deepEqual(profile.capabilities, FULL_CAPABILITY_SANDBOX_CAPABILITIES);
  assert.deepEqual(
    Object.keys(profile.adapters),
    FULL_CAPABILITY_REQUIRED_ADAPTERS,
  );
  assert.deepEqual(fullCapabilitySandboxProblems(profile), []);
  assert.equal(profile.adapters.captcha.mode, "DISABLED");
  assert.ok(profile.blockingAdapters.includes("captcha"));
  assert.equal(profile.status, "BLOCKED");
  assert.equal(profile.decision, "NO_GO");
  assert.equal(profile.promotionEligible, false);

  const falseReady = structuredClone(profile);
  falseReady.status = "READY_FOR_FINAL_GATES";
  assert.match(
    fullCapabilitySandboxProblems(falseReady).join("\n"),
    /status BLOCKED/u,
  );

  const fakeGo = structuredClone(profile);
  fakeGo.promotionEligible = true;
  fakeGo.decision = "PENDING_FINAL_GATES";
  assert.match(
    fullCapabilitySandboxProblems(fakeGo).join("\n"),
    /adapter bloqueado.*NO_GO|promotionEligible=false/u,
  );

  const silentWaiver = structuredClone(profile);
  silentWaiver.blockingAdapters = silentWaiver.blockingAdapters.filter(
    (name) => name !== "billing",
  );
  assert.match(
    fullCapabilitySandboxProblems(silentWaiver).join("\n"),
    /blockingAdapters diverge/u,
  );

  const inventedMode = structuredClone(profile);
  inventedMode.adapters.pix.mode = "READY";
  assert.match(
    fullCapabilitySandboxProblems(inventedMode).join("\n"),
    /adapters\.pix\.mode e invalido/u,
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
  assert.deepEqual(
    canonicalCapabilityKeyProblems({
      source,
      manifestProfile: FULL_CAPABILITY_SANDBOX_CAPABILITIES,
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
  // Da 14a a 18a sao valores de enum aditivos, sem default/backfill, presos a
  // hard-offs ou defaults false durante a convivencia com N-1 (16-18/08).
  assert.equal(REVIEWED_BETA_MIGRATION_EXCEPTIONS.length, 18);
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

test("os cinco enums pos-base so passam com os bytes exatos e hard-offs revisados", async () => {
  const cases = [
    [
      "services/api/prisma/migrations/20260816120000_recibo_da_secao_do_catalogo/migration.sql",
      "CREATE_CATALOG_CATEGORY",
    ],
    [
      "services/api/prisma/migrations/20260817230000_pix_online_metodo_proprio/migration.sql",
      "PIX_ONLINE",
    ],
    [
      "services/api/prisma/migrations/20260818010000_vale_refeicao_no_link/migration.sql",
      "VOUCHER_ON_DELIVERY",
    ],
    [
      "services/api/prisma/migrations/20260818020000_cartao_online_no_link/migration.sql",
      "CARD_ONLINE",
    ],
    [
      "services/api/prisma/migrations/20260818020000_cartao_online_no_link/migration.sql",
      "CARD_ONLINE",
      2,
    ],
  ];

  for (const [path, value, occurrence = 1] of cases) {
    const sql = await readFile(join(process.cwd(), path), "utf8");
    assert.deepEqual(migrationPolicyFindings([{ path, sql }]), []);
    const statement = `ADD VALUE IF NOT EXISTS '${value}'`;
    const mutated = replaceOccurrence(
      sql,
      statement,
      `ADD VALUE IF NOT EXISTS '${value}_MUTATED'`,
      occurrence,
    );
    assert.equal(
      migrationPolicyFindings([{ path, sql: mutated }]).length,
      1,
      `${path} ${value} precisa voltar a bloquear ao mudar o statement`,
    );
  }

  const guardContracts = [
    [
      "services/api/src/integrations/catalog-publication.controller.ts",
      "@RequireReleaseCapability('INTEGRATION_WRITES_ENABLED')",
    ],
    [
      "services/api/src/public-store/public-store.controller.ts",
      "!release.PUBLIC_VOUCHER_ON_DELIVERY",
    ],
    [
      "services/api/src/public-store/public-store.controller.ts",
      "!release.PUBLIC_CARD_ONLINE",
    ],
    [
      "services/api/src/payments/payments.controller.ts",
      "!release.PUBLIC_PIX_ONLINE",
    ],
    [
      "services/api/src/bills/bills.service.ts",
      "assertManualOnlinePaymentEnabled",
    ],
  ];
  for (const [path, needle] of guardContracts) {
    const source = await readFile(join(process.cwd(), path), "utf8");
    assert.ok(source.includes(needle), `${path} precisa preservar ${needle}`);
  }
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
  return structuredClone(VERSIONED_MANIFEST);
}

function replaceOccurrence(value, search, replacement, occurrence) {
  let cursor = -1;
  for (let index = 0; index < occurrence; index += 1) {
    cursor = value.indexOf(search, cursor + 1);
  }
  assert.notEqual(cursor, -1, `ocorrencia ${occurrence} de ${search} ausente`);
  return `${value.slice(0, cursor)}${replacement}${value.slice(cursor + search.length)}`;
}
