import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  PRODUCAO,
  idsAusentesNaDeclaracao,
  nomeDoBanco,
  resumirDisposicao,
  validarFrota,
  validarIdentidadeApi,
  validarLedgerMigrations,
  validarPreviaLiberacoes,
} from "../sessao-local-go.mjs";

const SCRIPT = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "sessao-local-go.mjs",
);

test("identidade da API: so passa no SHA, head e fingerprint da producao", () => {
  const certo = {
    commit: PRODUCAO.sha,
    migrationHead: PRODUCAO.migrationHead,
    schemaFingerprint: PRODUCAO.schemaFingerprint,
  };
  assert.deepEqual(validarIdentidadeApi(certo), []);
  assert.equal(
    validarIdentidadeApi({ ...certo, commit: "6d720b20" }).length,
    1,
  );
  assert.equal(
    validarIdentidadeApi({ ...certo, migrationHead: "x" }).length,
    1,
  );
  assert.equal(
    validarIdentidadeApi({ ...certo, schemaFingerprint: "y" }).length,
    1,
  );
  assert.deepEqual(validarIdentidadeApi(null), ["RESPOSTA_INVALIDA"]);
});

test("ledger de migrations: 296 aplicadas, head certo e zero pendentes", () => {
  const certo = {
    aplicadas: "296",
    head: PRODUCAO.migrationHead,
    pendentes: "0",
  };
  assert.deepEqual(validarLedgerMigrations(certo), []);
  assert.equal(
    validarLedgerMigrations({ ...certo, aplicadas: "295" }).length,
    1,
  );
  assert.equal(validarLedgerMigrations({ ...certo, pendentes: "1" }).length, 1);
  assert.equal(
    validarLedgerMigrations({
      ...certo,
      head: "20261002180000_loja_r1_optin_legado",
    }).length,
    1,
  );
});

test("frota: qualquer capability-drift reprova, frota coerente passa", () => {
  assert.deepEqual(
    validarFrota({ ok: true, capabilityDrift: [], problems: [] }),
    [],
  );
  const drift = [
    { key: "PUBLIC_DELIVERY", values: { api: "true", worker: "false" } },
  ];
  assert.ok(
    validarFrota({ ok: false, capabilityDrift: drift, problems: [] }).length >
      0,
  );
  assert.ok(
    validarFrota({
      ok: false,
      capabilityDrift: [],
      problems: [{ code: "capability-drift" }],
    }).length > 0,
  );
  // Outro problema da frota tambem nao passa calado.
  assert.ok(
    validarFrota({
      ok: false,
      capabilityDrift: [],
      problems: [{ code: "stale" }],
    }).length > 0,
  );
});

test("disposicao: separa conciliavel pelo PSP, declaracao e decisao humana", () => {
  const resumo = resumirDisposicao({
    items: [
      {
        refundIntentId: "a",
        classification: "NEVER_CHARGED",
        applicable: true,
        ownerAttestable: false,
      },
      {
        refundIntentId: "b",
        classification: "UNKNOWN",
        applicable: false,
        ownerAttestable: true,
        reason: "ORIGINAL_CREDENTIAL_UNAVAILABLE",
      },
      {
        refundIntentId: "c",
        classification: "NOT_REFUNDED",
        applicable: false,
        ownerAttestable: false,
      },
    ],
  });
  assert.equal(resumo.total, 3);
  assert.deepEqual(resumo.conciliaveisPeloPsp, ["a"]);
  assert.deepEqual(resumo.encerraveisPorDeclaracao, ["b"]);
  assert.deepEqual(
    resumo.exigemDecisao.map((item) => item.refundIntentId),
    ["b", "c"],
  );
});

test("declaracao: precisa citar o id COMPLETO de cada estorno", () => {
  const texto = "Declaro...\nabc123-full-id — R$ 8,00\n";
  assert.deepEqual(idsAusentesNaDeclaracao(texto, ["abc123-full-id"]), []);
  assert.deepEqual(idsAusentesNaDeclaracao(texto, ["abc123-full-id", "zzz"]), [
    "zzz",
  ]);
});

test("nome do banco sai da URL sem expor credencial", () => {
  assert.equal(
    nomeDoBanco("postgresql://u:segredo@host:5432/railway?sslmode=require"),
    "railway",
  );
  assert.equal(nomeDoBanco("nao-e-url"), null);
});

test("previa do relatorio de liberacoes: aceito e saldo consistente", () => {
  assert.deepEqual(
    validarPreviaLiberacoes({ accepted: true, balanceConsistent: true }),
    [],
  );
  assert.equal(
    validarPreviaLiberacoes({ accepted: true, balanceConsistent: false })
      .length,
    1,
  );
  assert.equal(
    validarPreviaLiberacoes({
      accepted: false,
      code: "SETTLEMENT_CSV_INVALID",
      line: 11,
    }).length,
    1,
  );
});

test("sem argumentos o roteiro so lista as etapas (nada roda, nada escreve)", () => {
  const r = spawnSync(process.execPath, [SCRIPT], {
    encoding: "utf8",
    env: { ...process.env },
  });
  assert.equal(r.status, 0, r.stderr);
  for (const etapa of [
    "preparar",
    "gate",
    "producao-identidade",
    "estornos-leitura",
    "inventario",
    "frota",
  ]) {
    assert.match(r.stdout, new RegExp(etapa));
  }
});

test("etapa desconhecida sai com 2", () => {
  const r = spawnSync(process.execPath, [SCRIPT, "--etapa=nao-existe"], {
    encoding: "utf8",
  });
  assert.equal(r.status, 2);
});
