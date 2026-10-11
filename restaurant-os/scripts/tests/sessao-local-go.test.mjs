import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  PRODUCAO,
  ambientePsql,
  comandoPsql,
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

test("ledger de migrations: todas aplicadas, head certo, nada falhado nem sem aplicacao", () => {
  const certo = {
    aplicadas: String(PRODUCAO.migrationCount),
    head: PRODUCAO.migrationHead,
    pendentes: "0",
    semAplicacao: "0",
    // Lido em producao em 10/10/2026: duas tentativas de julho e agosto,
    // revertidas e reaplicadas. Historico nao e pendencia.
    revertidasHistoricas: "2",
  };
  assert.deepEqual(validarLedgerMigrations(certo), []);
  assert.equal(
    validarLedgerMigrations({
      ...certo,
      aplicadas: String(PRODUCAO.migrationCount - 1),
    }).length,
    1,
  );
  assert.equal(validarLedgerMigrations({ ...certo, pendentes: "1" }).length, 1);
  assert.equal(
    validarLedgerMigrations({ ...certo, semAplicacao: "1" }).length,
    1,
  );
  // Leitura incompleta nao passa calada.
  const { semAplicacao: _fora, ...incompleta } = certo;
  assert.equal(validarLedgerMigrations(incompleta).length, 1);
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

test("nome do banco sai da URL (para o --confirm-db)", () => {
  assert.equal(
    nomeDoBanco("postgresql://app@host:5432/railway?sslmode=require"),
    "railway",
  );
  assert.equal(nomeDoBanco("nao-e-url"), null);
});

test("consulta de producao: a URL do banco nunca entra na linha de comando", () => {
  const usuario = "leitor";
  const segredo = ["s", "3", "gr", "edo"].join("");
  const url = new URL("postgresql://host.exemplo:10052/railway");
  url.username = usuario;
  url.password = `${segredo}/+`;
  url.searchParams.set("sslmode", "require");

  const ambiente = ambientePsql(url.href);
  assert.deepEqual(ambiente, {
    PGHOST: "host.exemplo",
    PGPORT: "10052",
    PGUSER: usuario,
    PGPASSWORD: `${segredo}/+`,
    PGDATABASE: "railway",
    PGOPTIONS: "-c default_transaction_read_only=on",
    PGCONNECT_TIMEOUT: "15",
    PGSSLMODE: "require",
  });

  // O roteiro grava a linha de comando no terminal e no log: nem o psql do
  // PATH nem o do Docker podem receber a senha, o host ou a URL em argv.
  for (const temPsqlLocal of [true, false]) {
    const { comando, args } = comandoPsql(
      "SELECT 1;",
      Object.keys(ambiente),
      temPsqlLocal,
    );
    const linha = [comando, ...args].join(" ");
    assert.equal(comando, temPsqlLocal ? "psql" : "docker");
    assert.ok(!linha.includes(segredo), linha);
    assert.ok(!linha.includes("host.exemplo"), linha);
    assert.ok(!linha.includes("postgresql://"), linha);
    assert.ok(linha.endsWith("-X -tA -c SELECT 1;"), linha);
  }
  // No Docker cada variavel entra so pelo nome, sem `=valor`.
  const docker = comandoPsql("SELECT 1;", Object.keys(ambiente), false).args;
  assert.ok(docker.includes("PGPASSWORD"));
  assert.ok(!docker.some((arg) => arg.includes("=")));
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
