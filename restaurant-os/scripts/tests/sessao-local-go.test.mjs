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

/*
 * GO FORMAL SEM ACTIONS (11/10/2026): o envelope que o roteiro grava com
 * `--registrar` e exatamente o que o avaliador do escopo aceita, e a leitura
 * das variaveis da Railway so guarda a allowlist.
 */
test("o envelope gravado pelo roteiro e aceito pelo avaliador do escopo W1", async () => {
  const {
    caminhoDaProva,
    carimboCompacto,
    contextoLocalDasProvas,
    envelopeDeProva,
  } = await import("../sessao-local-go.mjs");
  const { evaluateProofs } = await import("../lib/release-scope.mjs");
  const { SCOPE, CONTEXT, validPayloads } =
    await import("./helpers/go-w1-fixtures.mjs");
  assert.equal(carimboCompacto("2026-10-14T10:01:02.345Z"), "20261014T100102Z");
  const [observadoEm, payload] = validPayloads()["identidade-api"];
  const registradoEm = "2026-10-14T10:05:00.000Z";
  const prova = { id: "identidade-api", kind: "api-identity" };
  const envelope = envelopeDeProva({
    prova,
    etapa: "producao-identidade",
    payload,
    observadoEm,
    head: "1".repeat(40),
    producaoSha: CONTEXT.productionSha,
    registradoEm,
  });
  const caminho = caminhoDaProva(prova, registradoEm);
  assert.equal(
    caminho,
    "docs/releases/evidence/go-w1/identidade-api/20261014T100500Z.json",
  );
  const resultado = evaluateProofs({
    scope: SCOPE,
    entries: [
      {
        path: `restaurant-os/${caminho}`,
        mode: "100644",
        bytes: Buffer.from(`${JSON.stringify(envelope, null, 2)}\n`),
      },
    ],
    context: CONTEXT,
  });
  const identidade = resultado.proofs.find(
    (item) => item.id === "identidade-api",
  );
  assert.equal(identidade.status, "PASS", JSON.stringify(identidade.problems));
  // O contexto local vem de PRODUCAO e do alvo de rollback versionado.
  const local = contextoLocalDasProvas({
    migrationPolicy: { rollbackTargetSha: "0".repeat(40) },
  });
  assert.equal(local.productionSha, PRODUCAO.sha);
  assert.equal(local.rollbackTargetSha, "0".repeat(40));
  assert.equal(local.capturedAt, null);
});

test("variaveis da Railway: so a allowlist sai da saida com segredos; flags por conta ausentes contam zero", async () => {
  const { lerVariaveisPermitidas, contarFlagsPorConta } =
    await import("../sessao-local-go.mjs");
  const saida = [
    "DATABASE_URL=postgresql://usuario:senha@host/db",
    "BILLING_LIFECYCLE_ENABLED=false",
    "AI_MODE=read-only",
    "SECRETS_MASTER_KEY=nao-pode-sair",
  ].join("\n");
  const lidas = lerVariaveisPermitidas(saida, [
    "BILLING_LIFECYCLE_ENABLED",
    "AI_MODE",
    "TEF_ENABLED",
  ]);
  assert.deepEqual(lidas, {
    BILLING_LIFECYCLE_ENABLED: "false",
    AI_MODE: "read-only",
    TEF_ENABLED: null,
  });
  assert.ok(!JSON.stringify(lidas).includes("senha"));
  assert.deepEqual(
    contarFlagsPorConta("AI_LLM_ENABLED=2\nOUTRA=9\n", [
      "AI_LLM_ENABLED",
      "HELP_CENTER_ENABLED",
    ]),
    { AI_LLM_ENABLED: 2, HELP_CENTER_ENABLED: 0 },
  );
});

test("o roteiro lista a fase F e marca as etapas que viram prova", () => {
  const r = spawnSync(process.execPath, [SCRIPT], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  for (const etapa of [
    "escopo-producao",
    "smoke",
    "canario",
    "vigia",
    "rollback-medir",
    "status-go",
    "promover-go",
    "verificar-go",
  ]) {
    assert.match(r.stdout, new RegExp(etapa));
  }
  assert.match(r.stdout, /Fase F/);
  assert.match(r.stdout, /\[prova escopo-producao\]/);
});
