import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  assertOwnedDirectory,
  parseOptions,
} from "../drill-migration-review-local.mjs";
import {
  migrationPolicyFindings,
  REVIEWED_BETA_MIGRATION_EXCEPTIONS,
} from "../lib/release-candidate.mjs";

test("migration drill accepts no source database or inherited connection override", () => {
  assert.throws(
    () => parseOptions(["--database-url", "postgresql://remote/live"]),
    /ARGUMENT_INVALID/,
  );
  assert.throws(
    () => parseOptions(["--postgres-bin", "pg"]),
    /ARGUMENT_REQUIRED/,
  );
  assert.throws(
    () =>
      parseOptions(["--postgres-bin", "pg", "--report", "a", "--report", "b"]),
    /ARGUMENT_INVALID/,
  );
});

test("migration drill cleanup checks exact private-directory ownership", () => {
  const owner = "a".repeat(32);
  const owned = join(tmpdir(), "mawall-migration-review-fixture");
  assert.doesNotThrow(() => assertOwnedDirectory(owned, owner, owner));
  assert.throws(
    () => assertOwnedDirectory(tmpdir(), owner, owner),
    /OWNERSHIP_REFUSED/,
  );
  assert.throws(
    () => assertOwnedDirectory(owned, "b".repeat(32), owner),
    /OWNERSHIP_REFUSED/,
  );
  assert.throws(
    () => assertOwnedDirectory(join(owned, "nested"), owner, owner),
    /OWNERSHIP_REFUSED/,
  );
});

test("ten reviewed findings bind the complete migration including replacement protection", async () => {
  const reviewed = REVIEWED_BETA_MIGRATION_EXCEPTIONS.filter(
    (item) => item.migrationSha256,
  );
  assert.equal(reviewed.length, 10);
  const mutations = {
    "20260826135000_money01_caixa_zerado": ['"amountCents" <> 0', "true"],
    "20260922121000_retention_personal_classes": [
      "'PERSONAL_PROSPECT'",
      "'PERSONAL_PROSPECT', 'UNKNOWN'",
    ],
    "20260829160000_livro_do_repasse_do_canal": [
      '"channelOrderLinkId", "revision"',
      '"id", "revision"',
    ],
    "20260826160000_maquininha_pareada_por_filial": [
      'WHERE "active"',
      "WHERE true",
    ],
    "20260923150000_ifood_orders_production_grants": ["FOR SHARE;", ";"],
  };
  for (const [migration, [needle, replacement]] of Object.entries(mutations)) {
    const path = `services/api/prisma/migrations/${migration}/migration.sql`;
    const sql = await readFile(join(process.cwd(), path), "utf8");
    assert.deepEqual(migrationPolicyFindings([{ path, sql }]), []);
    assert.deepEqual(
      migrationPolicyFindings([{ path, sql: sql.replace(/\r?\n/g, "\r\n") }]),
      [],
      "Windows checkout newlines do not alter migration identity",
    );
    assert.ok(sql.includes(needle));
    const findings = migrationPolicyFindings([
      { path, sql: sql.replace(needle, replacement) },
    ]);
    assert.equal(
      findings.length,
      reviewed.filter((item) => item.path === path).length,
      "Changing ADD/index reblocks the paired DROP/function even though their own statement bytes did not change",
    );
    assert.ok(
      migrationPolicyFindings([
        { path: path.replace("/migration.sql", "-renamed/migration.sql"), sql },
      ]).length > 0,
    );
  }
});

test("terminal enum exceptions require a production hard-off even when configured true", async () => {
  const req = createRequire(join(process.cwd(), "services/api/package.json"));
  const ts = req("typescript");
  const source = await readFile(
    join(process.cwd(), "services/api/src/config/release-capabilities.ts"),
    "utf8",
  );
  const exports = {};
  runInNewContext(
    ts.transpileModule(source, {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
      },
    }).outputText,
    { exports },
    { timeout: 1000 },
  );
  for (const flag of ["true", "false"])
    assert.equal(
      exports.resolveReleaseCapabilities({
        NODE_ENV: "production",
        TERMINAL_PAYMENTS: flag,
      }).TERMINAL_PAYMENTS,
      false,
    );
});

test("backfills with remaining preference, authority or replay concerns stay blocked", async () => {
  const cases = [
    ["20260826170000_pagar_antes_de_a_loja_ver", 1],
    ["20260826180000_pix_e_cartao_ja_vem_ligados", 2],
    ["20260827120000_pix_ligado_so_onde_ha_conta", 1],
    ["20260827140000_o_pedido_so_chega_depois_de_pago", 1],
    ["20260827160000_o_link_aceita_qualquer_valor", 1],
    ["20260829130000_pos_core_a_capability_do_produto", 1],
    ["20260919160000_delivery_code_waive_rbac", 2],
  ];
  for (const [migration, count] of cases) {
    const path = `services/api/prisma/migrations/${migration}/migration.sql`;
    const sql = await readFile(join(process.cwd(), path), "utf8");
    assert.equal(
      migrationPolicyFindings([{ path, sql }]).length,
      count,
      migration,
    );
  }
});
