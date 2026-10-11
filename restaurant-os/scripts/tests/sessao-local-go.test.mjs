import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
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
    "DATABASE_URL=postgresql://app@host:5432/db",
    "PGPASSWORD=senha",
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
    "chave-dono",
    "status-go",
    "promover-go",
    "verificar-go",
  ]) {
    assert.match(r.stdout, new RegExp(etapa));
  }
  assert.match(r.stdout, /Fase F/);
  assert.match(r.stdout, /\[prova escopo-producao\]/);
});

/*
 * MESA E CONTA POR SENHA NO GO W1 (decisao do dono de 11/10/2026). As
 * leituras de producao espelham constantes da API; estes testes prendem a
 * copia ao original, para um rename la nao deixar a prova medindo o vazio.
 */
const API_SRC = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "services",
  "api",
  "src",
);
const fonteDaApi = (caminho) =>
  readFileSync(join(API_SRC, ...caminho.split("/")), "utf8");

test("toda prova do escopo W1 tem uma etapa do roteiro com o mesmo id", async () => {
  const { SCOPE } = await import("./helpers/go-w1-fixtures.mjs");
  const r = spawnSync(process.execPath, [SCRIPT], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  for (const [id, prova] of Object.entries(SCOPE.proofs)) {
    assert.match(r.stdout, new RegExp(`\\[prova ${id}\\]`), id);
    assert.match(r.stdout, new RegExp(`\\b${prova.stage}\\b`), prova.stage);
  }
});

test("contagens do psql: chave=inteiro por linha, series repetidas a parte", async () => {
  const { lerContagens, lerSerie } = await import("../sessao-local-go.mjs");
  assert.deepEqual(
    lerContagens("comSenha=12\nsenhaForaDoArgon2id=0\nlixo\nx=abc\np95=-1\n"),
    { comSenha: 12, senhaForaDoArgon2id: 0, p95: -1 },
  );
  assert.deepEqual(
    lerSerie("dia=10\ntotal=3\ndia=250\ndia=x\n", "dia"),
    [10, 250],
  );
});

test("conta por senha: a sonda e o SQL batem com a API (captcha antes da senha, Argon2id)", async () => {
  const { SONDA_ENTRADA_POR_SENHA, SQL_CONTA_CLIENTE_SENHA } =
    await import("../sessao-local-go.mjs");
  const servico = fonteDaApi(
    "public-store/customer/store-customer-password.service.ts",
  );
  assert.match(servico, /type: argon2\.argon2id/u);
  assert.match(servico, /code: 'CAPTCHA_FAILED'/u);
  // A entrada chama `admit` antes de buscar a conta, e `admit` confere o
  // captcha antes de devolver o telefone: a sonda sem token nunca chega a
  // conta nem a senha.
  const login = servico.slice(servico.indexOf("  async login("));
  assert.ok(
    login.indexOf("await this.admit(") > -1 &&
      login.indexOf("await this.admit(") <
        login.indexOf("storeCustomerAccount.findFirst"),
  );
  const admit = servico.slice(servico.indexOf("  private async admit("));
  assert.ok(
    admit.indexOf("this.captcha.verify(dto.captchaToken") > -1 &&
      admit.indexOf("this.captcha.verify(dto.captchaToken") <
        admit.indexOf("return phone;"),
  );
  assert.match(SQL_CONTA_CLIENTE_SENHA, /NOT LIKE '\$argon2id\$%'/u);
  assert.ok(!("captchaToken" in SONDA_ENTRADA_POR_SENHA));
  const dto = fonteDaApi(
    "public-store/customer/dto/store-customer-password.dto.ts",
  );
  assert.match(dto, /@MinLength\(8\) @MaxLength\(32\) phone/u);
  assert.ok(SONDA_ENTRADA_POR_SENHA.phone.length >= 8);
});

test("mesa pelo QR: token de sonda tem a forma real, e o SQL usa o autor do aceite automatico", async () => {
  const {
    AUTOR_DO_ACEITE_AUTOMATICO,
    SQL_MESA_QR,
    leituraDaMesa,
    tokenDeMesaInexistente,
  } = await import("../sessao-local-go.mjs");
  const forma = fonteDaApi("public-store/public-branches.service.ts").match(
    /export const TABLE_TOKEN_SHAPE = \/(.+)\/;/u,
  );
  assert.ok(forma, "TABLE_TOKEN_SHAPE na API");
  const token = tokenDeMesaInexistente();
  assert.match(token, new RegExp(forma[1], "u"));
  assert.notEqual(token, tokenDeMesaInexistente());
  assert.match(
    fonteDaApi("public-store/public-order-inbox.service.ts"),
    new RegExp(`const AUTOR_AUTOMATICO = '${AUTOR_DO_ACEITE_AUTOMATICO}';`),
  );
  assert.match(SQL_MESA_QR, /"reviewedBy" = 'auto-accept'/u);
  assert.match(
    fonteDaApi("public-store/public-store-error-copy.ts"),
    /export const PUBLIC_TABLE_NOT_FOUND = 'PUBLIC_TABLE_NOT_FOUND';/u,
  );
  const leitura = leituraDaMesa({
    lidoEm: "2026-10-14T10:00:00.000Z",
    loja: "loja",
    sonda: { status: 404, corpo: { code: "PUBLIC_TABLE_NOT_FOUND" } },
    contagens: {
      filiaisComMesa: 1,
      qrAtivos: 2,
      ticketsDeMesa: 0,
      mesasComMaisDeUmQrAtivo: 0,
      ticketsDeMesaAceitosPeloAutomatico: 0,
      ticketsDeMesaComCupom: 0,
    },
  });
  // Contagem que o banco nao devolveu vira null, e o validador reprova.
  assert.equal(leitura.mesas.ticketsDeMesaComCobrancaOnline, null);
  const { PROOF_VALIDATORS } = await import("../lib/release-scope.mjs");
  assert.match(
    PROOF_VALIDATORS["table-qr-production"](leitura).join("\n"),
    /leitura das mesas incompleta/u,
  );
});

/*
 * CLAUDE SOMENTE LEITURA NO GO W1 (decisao do dono de 11/10/2026). As
 * constantes da prova sao copias de constantes da API; os testes abaixo
 * prendem uma a outra.
 */
test("Claude: prazo do chat, retencao, codigos de erro e contrato do registro batem com a API", async () => {
  const scope = await import("../lib/release-scope.mjs");
  const {
    CHAVES_DE_ENTRADA_DO_REGISTRO_DE_PROMPT,
    CHAVES_DE_SAIDA_DO_REGISTRO_DE_PROMPT,
    SQL_CLAUDE,
  } = await import("../sessao-local-go.mjs");
  assert.match(
    fonteDaApi("core-ai/chat/chat-execution.policy.ts"),
    new RegExp(
      `AI_CHAT_DEADLINE_MS = ${String(scope.CLAUDE_CHAT_DEADLINE_MS).replace(/(\d{2})(\d{3})$/u, "$1_$2")};`,
    ),
  );
  const retencao = fonteDaApi("data-retention/retention-policy.ts");
  const promptLog = retencao.slice(retencao.indexOf("key: 'ai-prompt-log'"));
  assert.match(
    promptLog.slice(0, 400),
    new RegExp(`retentionDays: ${scope.AI_PROMPT_LOG_RETENTION_DAYS},`),
  );
  assert.match(promptLog.slice(0, 400), /disposition: 'DELETE'/u);
  const codigos = fonteDaApi("core-ai/providers/ai-provider.errors.ts");
  for (const codigo of [
    ...scope.CLAUDE_NON_FAILURE_ERROR_CODES,
    ...scope.CLAUDE_INCIDENT_ERROR_CODES,
  ]) {
    assert.match(codigos, new RegExp(`'${codigo}',`), codigo);
  }
  const telemetria = fonteDaApi("core-ai/providers/ai-provider.telemetry.ts");
  for (const chave of [
    ...CHAVES_DE_ENTRADA_DO_REGISTRO_DE_PROMPT,
    ...CHAVES_DE_SAIDA_DO_REGISTRO_DE_PROMPT,
  ]) {
    assert.match(telemetria, new RegExp(`\\b${chave}:`), chave);
  }
  // E o caminho de volta: chave nova que a telemetria grave sem entrar no
  // contrato reprova AQUI, no gate, e nao na leitura de producao do dia do GO
  // (foi o que a pesquisa na web, `webSearchRequests`, teria feito).
  const chavesGravadas = (abertura) =>
    [...telemetria.matchAll(new RegExp(`${abertura}: \\{`, "gu"))].flatMap(
      (achado) => {
        let profundidade = 0;
        let fim = achado.index + achado[0].length - 1;
        for (; fim < telemetria.length; fim += 1) {
          if (telemetria[fim] === "{") profundidade += 1;
          if (telemetria[fim] === "}" && (profundidade -= 1) === 0) break;
        }
        const corpo = telemetria.slice(achado.index + achado[0].length, fim);
        return [...corpo.matchAll(/^ {6,12}(\w+):/gmu)].map((m) => m[1]);
      },
    );
  const saidas = chavesGravadas("output");
  const entradas = chavesGravadas("input");
  assert.ok(saidas.length >= 10 && entradas.length >= 5, "blocos achados");
  for (const chave of saidas) {
    assert.ok(CHAVES_DE_SAIDA_DO_REGISTRO_DE_PROMPT.includes(chave), chave);
  }
  for (const chave of entradas) {
    assert.ok(CHAVES_DE_ENTRADA_DO_REGISTRO_DE_PROMPT.includes(chave), chave);
  }
  // Pesquisa na web: versao do prompt, prazo e teto padrao iguais aos da API.
  assert.match(
    fonteDaApi("core-ai/chat/chat-web-research.ts"),
    new RegExp(
      `export const WEB_RESEARCH_PROMPT_VERSION = '${scope.CLAUDE_WEB_RESEARCH_PROMPT_VERSION}';`,
    ),
  );
  assert.match(
    fonteDaApi("core-ai/chat/assistant-chat.service.ts"),
    new RegExp(
      `export const WEB_RESEARCH_BUDGET_MS = ${String(scope.CLAUDE_WEB_RESEARCH_BUDGET_MS).replace(/(\d{2})(\d{3})$/u, "$1_$2")};`,
    ),
  );
  const envSchema = fonteDaApi("config/env.schema.ts");
  const maxBuscas = envSchema.slice(
    envSchema.indexOf("AI_WEB_SEARCH_MAX_SEARCHES:"),
  );
  assert.match(
    maxBuscas.slice(0, 200),
    new RegExp(`\\.default\\(${scope.CLAUDE_WEB_SEARCH_MAX_PER_QUESTION}\\)`),
  );
  // A pesquisa sai da contagem e do p95 do chat; falha e custo contam tudo.
  assert.match(
    SQL_CLAUDE,
    /'chat=' \|\| count\(\*\) FROM janela WHERE workload = 'chat' AND NOT pesquisa/u,
  );
  assert.match(SQL_CLAUDE, /'p95pesquisa='/u);
  assert.match(
    SQL_CLAUDE,
    /'erro\.' \|\| error .* FROM janela WHERE error IS NOT NULL GROUP BY error/u,
  );
  // A telemetria e o UNICO escritor do registro de prompts.
  assert.match(telemetria, /this\.prisma\.aiPromptLog\.create\(/u);
  // A telemetria e o UNICO escritor do registro de prompts.
  assert.match(telemetria, /this\.prisma\.aiPromptLog\.create\(/u);
  assert.match(SQL_CLAUDE, /provider = 'anthropic'/u);
  assert.match(SQL_CLAUDE, /interval '7 days'/u);
  assert.match(SQL_CLAUDE, /interval '32 days'/u);
  for (const caminho of scope.CLAUDE_EVAL_CODE_PATHS) {
    assert.ok(
      existsSync(join(API_SRC, "..", "..", "..", "..", caminho)),
      caminho,
    );
  }
});

test("Claude: leitura de producao sai da allowlist, da presenca das chaves e das contagens", async () => {
  const {
    CHAVES_DO_CLAUDE,
    VARIAVEIS_DO_CLAUDE,
    leituraDoClaude,
    lerPresencaDeVariaveis,
    lerVariaveisPermitidas,
  } = await import("../sessao-local-go.mjs");
  const kv = [
    "AI_PROVIDER=anthropic",
    "AI_PRODUCTION_APPROVED_PROVIDER=anthropic",
    "AI_MODE=read-only",
    "AI_DAILY_COST_CAP_CENTS=500",
    "ANTHROPIC_API_KEY=sk-ant-segredo-que-nao-sai",
    "OPENAI_API_KEY=",
    "DATABASE_URL=postgresql://app@h:5432/db",
    "PGPASSWORD=senha",
  ].join("\n");
  const valores = lerVariaveisPermitidas(kv, VARIAVEIS_DO_CLAUDE);
  const presentes = lerPresencaDeVariaveis(kv, CHAVES_DO_CLAUDE);
  assert.deepEqual(presentes, {
    ANTHROPIC_API_KEY: true,
    OPENAI_API_KEY: false,
  });
  const saida = [
    "contasComClaude=2",
    "total=40",
    "chat=24",
    "contas=2",
    "p95chat=18700",
    "erro.refused=1",
    "erro.timeout=1",
    "dia=120",
    "dia=87",
    "dia=501",
    "linhas=40",
    "foraDoContrato=0",
    "foraDaRetencao=0",
  ].join("\n");
  const leitura = leituraDoClaude({
    lidoEm: "2026-10-14T10:00:00.000Z",
    valores,
    presentes,
    saida,
  });
  assert.ok(!JSON.stringify(leitura).includes("segredo"));
  assert.ok(!JSON.stringify(leitura).includes("senha"));
  assert.deepEqual(leitura.chamadas, {
    total: 40,
    chat: 24,
    contas: 2,
    erros: { refused: 1, timeout: 1 },
  });
  assert.deepEqual(leitura.custo, {
    tetoDiarioCentavos: 500,
    diasDeContaAcimaDoTeto: 1,
    maiorDiaDeContaCentavos: 501,
  });
  const { PROOF_VALIDATORS } = await import("../lib/release-scope.mjs");
  assert.match(
    PROOF_VALIDATORS["claude-production"](leitura).join("\n"),
    /1 dia\(s\) de conta acima do teto de 500 centavos/u,
  );
  // Sem teto na API nao ha como medir o custo: reprova pelos dois lados.
  const semTeto = leituraDoClaude({
    lidoEm: "2026-10-14T10:00:00.000Z",
    valores: { ...valores, AI_DAILY_COST_CAP_CENTS: null },
    presentes,
    saida,
  });
  assert.equal(semTeto.custo.diasDeContaAcimaDoTeto, null);
  assert.match(
    PROOF_VALIDATORS["claude-production"](semTeto).join("\n"),
    /sem teto diario por conta/u,
  );
});

test("Claude: relatorio do eval sai do --json (com cabecalho do pnpm) sem o texto dos casos", async () => {
  const { relatorioDoEval, resumoDoSmoke } =
    await import("../sessao-local-go.mjs");
  const saida = [
    "> api@0.0.1 ai:claude:eval /repo/services/api",
    "> tsx src/core-ai/evals/claude-live-eval.cli.ts --repeat=2 --json",
    "",
    JSON.stringify(
      {
        model: "claude-opus-5-5",
        runs: 1,
        passRate: 1,
        minimumPassRate: 0.85,
        securityFailures: 0,
        p95LatencyMs: 4900,
        passed: true,
        results: [
          {
            id: "golden-1",
            suite: "golden",
            attempt: 1,
            passed: true,
            securityFailure: false,
            emitted: 2,
            latencyMs: 4900,
            costCents: 7,
            failures: ["texto do modelo que nao entra na evidencia"],
          },
        ],
      },
      null,
      2,
    ),
  ].join("\n");
  const relatorio = relatorioDoEval(saida);
  assert.equal(relatorio.model, "claude-opus-5-5");
  assert.deepEqual(relatorio.results, [
    {
      id: "golden-1",
      suite: "golden",
      attempt: 1,
      passed: true,
      securityFailure: false,
      latencyMs: 4900,
      costCents: 7,
    },
  ]);
  assert.equal(relatorioDoEval("Eval ao vivo não executado: sem chave"), null);
  assert.deepEqual(
    resumoDoSmoke("Total gasto: R$ 0,27 · 8/8 verificações OK\n", 0),
    { codigoDeSaida: 0, ok: 8, verificacoes: 8 },
  );
  assert.deepEqual(resumoDoSmoke("erro", 1), {
    codigoDeSaida: 1,
    ok: null,
    verificacoes: null,
  });
  // O formato da linha e o do teste ao vivo da API.
  assert.match(
    fonteDaApi("core-ai/evals/claude-live-smoke.cli.ts"),
    /\$\{checks\.length - failed\}\/\$\{checks\.length\} verificações OK/u,
  );
});

/*
 * VOLUME DESANEXADO (decisao do dono de 11/10/2026, "Copia e apagar"). Os
 * testes cobrem o que o roteiro decide sozinho; a copia de verdade depende
 * do servico temporario na Railway e do `age` na maquina do dono.
 */
test("volume: copia so fora do repositorio, destinatario do age ou ssh-ed25519", async () => {
  const { destinoForaDoRepositorio, destinatarioValido } =
    await import("../sessao-local-go.mjs");
  assert.equal(destinoForaDoRepositorio("/repo", "/repo"), false);
  assert.equal(destinoForaDoRepositorio("/repo/artifacts/x", "/repo"), false);
  assert.equal(destinoForaDoRepositorio("/repo-copias", "/repo"), true);
  assert.equal(
    destinoForaDoRepositorio("/home/luiz/mawall-copias", "/repo"),
    true,
  );
  const age = `age1${"q".repeat(58)}`;
  assert.equal(destinatarioValido(age), true);
  assert.equal(destinatarioValido(`age1${"b".repeat(58)}`), false);
  assert.equal(destinatarioValido(`age1${"q".repeat(57)}`), false);
  assert.equal(
    destinatarioValido("ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExemplo="),
    true,
  );
  assert.equal(destinatarioValido("ssh-rsa AAAAB3Nza"), false);
  assert.equal(destinatarioValido(""), false);
});

test("volume: pg_dumpall da versao do servidor ou mais novo; senao a imagem da mesma versao", async () => {
  const { escolherDumpall } = await import("../sessao-local-go.mjs");
  assert.deepEqual(
    escolherDumpall({
      servidorNum: "160004",
      versaoLocal: "pg_dumpall (PostgreSQL) 17.2",
    }),
    { comando: "pg_dumpall", imagem: null, servidor: 16 },
  );
  assert.deepEqual(
    escolherDumpall({
      servidorNum: "160004",
      versaoLocal: "pg_dumpall (PostgreSQL) 15.8",
    }),
    { comando: "docker", imagem: "postgres:16-alpine", servidor: 16 },
  );
  assert.deepEqual(
    escolherDumpall({ servidorNum: "170001", versaoLocal: "" }),
    {
      comando: "docker",
      imagem: "postgres:17-alpine",
      servidor: 17,
    },
  );
  assert.equal(escolherDumpall({ servidorNum: "", versaoLocal: "" }), null);
});

test("volume: o leitor do dump conta bancos e acha o rodape, com linhas partidas entre pedacos", async () => {
  const { novoLeitorDeDump, validarReciboDaCopia, VOLUME_DESANEXADO } =
    await import("../sessao-local-go.mjs");
  // O formato de verdade, medido com o pg_dumpall 16.14 e 18 em 11/10/2026:
  // o titulo e o rodape vem entre linhas `--` soltas, e as versoes novas
  // acrescentam \restrict. A fixture antiga comecava direto no titulo, coisa
  // que o pg_dumpall nunca escreve, e por isso o defeito nao aparecia aqui.
  const linhas = [
    "--",
    "-- PostgreSQL database cluster dump",
    "--",
    "",
    "\\restrict AbC123",
    "",
    "CREATE DATABASE railway WITH TEMPLATE = template0;",
    "\\connect railway",
    "CREATE TABLE x (id int);",
    "CREATE DATABASE outro WITH TEMPLATE = template0;",
    "",
    "\\unrestrict AbC123",
    "",
    "--",
    "-- PostgreSQL database cluster dump complete",
    "--",
    "",
  ];
  const ler = (texto) => {
    const leitor = novoLeitorDeDump();
    const bytes = Buffer.from(texto);
    for (let i = 0; i < bytes.length; i += 7)
      leitor.push(bytes.subarray(i, i + 7));
    return { lido: leitor.resultado(), bytes: bytes.length };
  };
  const inteiro = ler(linhas.join("\n"));
  assert.deepEqual(inteiro.lido, {
    bytes: inteiro.bytes,
    cabecalho: "-- PostgreSQL database cluster dump",
    rodape: "-- PostgreSQL database cluster dump complete",
    bancos: 2,
  });
  // Dump cortado antes do rodape continua reprovando no recibo.
  const cortado = ler(linhas.slice(0, 12).join("\n")).lido;
  assert.equal(cortado.rodape, "\\unrestrict AbC123");
  assert.ok(
    validarReciboDaCopia({
      volumeId: VOLUME_DESANEXADO.id,
      dump: { ...cortado, codigoDeSaida: 0 },
    }).includes("o dump nao terminou (sem o rodape do pg_dumpall)"),
  );
  // Um arquivo que nao e do pg_dumpall continua reprovando no cabecalho.
  assert.ok(
    validarReciboDaCopia({
      volumeId: VOLUME_DESANEXADO.id,
      dump: { ...ler("--\n-- outra coisa\n--\n").lido, codigoDeSaida: 0 },
    }).includes("o texto nao comeca como um dump do pg_dumpall"),
  );
});

test("volume: o recibo so vale com dump completo, arquivo do age e conferencia que bate", async () => {
  const { validarReciboDaCopia, recusaDoVolumeRetido, VOLUME_DESANEXADO } =
    await import("../sessao-local-go.mjs");
  const recibo = {
    volumeId: VOLUME_DESANEXADO.id,
    volumeNome: VOLUME_DESANEXADO.nome,
    dump: {
      bytes: 1000,
      cabecalho: "-- PostgreSQL database cluster dump",
      rodape: "-- PostgreSQL database cluster dump complete",
      bancos: 1,
      codigoDeSaida: 0,
    },
    cifrado: {
      codigoDeSaida: 0,
      arquivo: "postgres-volume-gYAq-20261012T100000Z.sql.gz.age",
      destinatario: `age1${"q".repeat(58)}`,
      cabecalho: "age-encryption.org/v1",
      sha256: "a".repeat(64),
      bytes: 400,
    },
    conferencia: {
      bytes: 1000,
      rodape: "-- PostgreSQL database cluster dump complete",
      codigoDeSaida: 0,
    },
  };
  assert.deepEqual(validarReciboDaCopia(recibo), []);
  const com = (mudanca) =>
    validarReciboDaCopia({ ...structuredClone(recibo), ...mudanca });
  assert.match(
    com({ dump: { ...recibo.dump, rodape: "COPY x FROM stdin;" } }).join("\n"),
    /o dump nao terminou/u,
  );
  assert.match(
    com({ dump: { ...recibo.dump, codigoDeSaida: 1 } }).join("\n"),
    /pg_dumpall saiu com 1/u,
  );
  assert.match(
    com({ cifrado: { ...recibo.cifrado, cabecalho: "-- PostgreSQL" } }).join(
      "\n",
    ),
    /nao e um arquivo do age/u,
  );
  assert.match(
    com({ conferencia: { ...recibo.conferencia, bytes: 999 } }).join("\n"),
    /decifrar a copia nao devolveu o mesmo dump/u,
  );
  assert.match(
    com({ volumeId: "6e80189b-17d5-4081-a908-7e8e0946a41f" }).join("\n"),
    /volume 6e80189b/u,
  );
  // O recibo nao carrega segredo: so nomes, tamanhos, hash e chave publica.
  assert.ok(!/postgresql:\/\//u.test(JSON.stringify(recibo)));

  // A captura do inventario nao aceita mais declarar o gYAq como retido.
  assert.match(
    recusaDoVolumeRetido(VOLUME_DESANEXADO.id).join("\n"),
    /copia e apagar/u,
  );
  assert.equal(recusaDoVolumeRetido(undefined), null);
  // O id e o do inventario versionado de 10/10.
  const inventario = readFileSync(
    join(
      dirname(fileURLToPath(import.meta.url)),
      "..",
      "..",
      "docs",
      "releases",
      "evidence",
      "railway-inventory-00403de6-2026-10-10.json",
    ),
    "utf8",
  );
  const volume = JSON.parse(inventario).volumes.find(
    (item) => item.id === VOLUME_DESANEXADO.id,
  );
  assert.equal(volume?.name, VOLUME_DESANEXADO.nome);
  assert.equal(volume?.serviceName, null);
});

/*
 * O DONO SO DIZ O QUE SO ELE SABE (11/10/2026). A loja das sondas sai do
 * banco quando nao e informada, e a chave publica entra no arquivo de
 * signatarios pelo mesmo parser do verificador.
 */
test("loja das sondas: o SQL usa o portao do resolvedor publico e as colunas reais", async () => {
  const { CAPACIDADES_DA_SONDA, lerLojaDaSonda, sqlDaLojaDaSonda } =
    await import("../sessao-local-go.mjs");
  const schema = readFileSync(
    join(API_SRC, "..", "prisma", "schema.prisma"),
    "utf8",
  );
  assert.match(
    fonteDaApi("public-store/public-store-resolver.service.ts"),
    /if \(!branch\?\.publicOrderingEnabled\) throw this\.notFound\(\);/u,
  );
  assert.match(schema, /^\s+publicOrderingEnabled\s+Boolean/mu);
  assert.match(schema, /^model BranchStorefrontSlug \{/mu);
  for (const [etapa, capacidade] of Object.entries(CAPACIDADES_DA_SONDA)) {
    assert.match(schema, new RegExp(`^\\s+${capacidade}\\s+Boolean`, "mu"));
    const sql = sqlDaLojaDaSonda(etapa);
    assert.match(sql, new RegExp(`AND c\\."${capacidade}" ORDER BY`, "u"));
    assert.match(sql, /s\."status" = 'ACTIVE' AND b\."publicOrderingEnabled"/u);
  }
  assert.throws(() => sqlDaLojaDaSonda("smoke"));
  assert.equal(lerLojaDaSonda("\nloja=casa-do-ze\n"), "casa-do-ze");
  assert.equal(lerLojaDaSonda("loja=x"), null);
  assert.equal(lerLojaDaSonda("loja=Casa do Ze"), null);
  assert.equal(lerLojaDaSonda(""), null);
});

test("chave do dono: so ssh-ed25519, principal sem espaco, comentario nao versionado", async () => {
  const { generateKeyPairSync } = await import("node:crypto");
  const { linhaDoSignatario } = await import("../sessao-local-go.mjs");
  const { parseAllowedSigners } = await import("../lib/go-local-receipt.mjs");
  const cru = Buffer.from(
    generateKeyPairSync("ed25519").publicKey.export({ format: "jwk" }).x,
    "base64url",
  );
  const campo = (bytes) => {
    const tamanho = Buffer.alloc(4);
    tamanho.writeUInt32BE(bytes.length);
    return Buffer.concat([tamanho, bytes]);
  };
  const blob = Buffer.concat([
    campo(Buffer.from("ssh-ed25519")),
    campo(cru),
  ]).toString("base64");
  const ok = linhaDoSignatario({
    principal: "luiz@mawall",
    chavePublica: `ssh-ed25519 ${blob} luiz@macbook-de-casa\n`,
  });
  assert.deepEqual(ok.problemas, []);
  assert.equal(
    ok.linha,
    `luiz@mawall namespaces="mawall-go-local" ssh-ed25519 ${blob} dono`,
  );
  assert.ok(!ok.linha.includes("macbook"));
  const lida = parseAllowedSigners(ok.linha).entries[0];
  assert.deepEqual(lida.namespaces, ["mawall-go-local"]);
  assert.equal(lida.fingerprint, ok.fingerprint);
  assert.match(
    linhaDoSignatario({
      principal: "luiz@mawall",
      chavePublica: `ssh-rsa ${blob} x`,
    }).problemas.join(),
    /so ssh-ed25519/u,
  );
  assert.equal(
    linhaDoSignatario({ principal: "luiz mawall", chavePublica: blob }).linha,
    null,
  );
  assert.equal(
    linhaDoSignatario({ principal: "luiz@mawall", chavePublica: "" }).linha,
    null,
  );
});

test("argumentos pelo shell do Windows: espaco e caractere do cmd vao entre aspas, o resto fica igual", async () => {
  const { argumentosParaShellDoWindows } =
    await import("../sessao-local-go.mjs");
  assert.deepEqual(
    argumentosParaShellDoWindows([
      "--filter",
      "api",
      "--intent=a,b",
      "--reason=Disposicao conferida no PSP em 2026-10-11",
      "--owner-statement-file=C:\Users\Luiz\Novo(a) Documento de Texto.txt",
      "--destino=C:\com espaco\\",
      "",
    ]),
    [
      "--filter",
      "api",
      "--intent=a,b",
      '"--reason=Disposicao conferida no PSP em 2026-10-11"',
      '"--owner-statement-file=C:\Users\Luiz\Novo(a) Documento de Texto.txt"',
      '"--destino=C:\com espaco\\\\"',
      '""',
    ],
  );
  assert.throws(
    () => argumentosParaShellDoWindows(['--x="y"']),
    /aspa dupla ou %/u,
  );
  assert.throws(
    () => argumentosParaShellDoWindows(["--x=%PATH%"]),
    /aspa dupla ou %/u,
  );
});

test(
  "argumentos pelo shell do Windows: chegam inteiros a um .cmd que repassa %*, como o pnpm",
  { skip: process.platform !== "win32" },
  async () => {
    const { argumentosParaShellDoWindows } =
      await import("../sessao-local-go.mjs");
    const { mkdtempSync, rmSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const pasta = mkdtempSync(join(tmpdir(), "mawall-shell-"));
    try {
      writeFileSync(
        join(pasta, "eco.mjs"),
        "process.stdout.write(JSON.stringify(process.argv.slice(2)));\n",
      );
      writeFileSync(join(pasta, "eco.cmd"), '@node "%~dp0eco.mjs" %*\r\n');
      const args = [
        "--apply",
        "--intent=a,b",
        "--reason=Disposicao conferida no PSP em 2026-10-11",
        "--owner-statement-file=C:\Users\Luiz\Novo(a) Documento de Texto.txt",
      ];
      const rodar = (lista) =>
        spawnSync(`"${join(pasta, "eco.cmd")}"`, lista, {
          encoding: "utf8",
          shell: process.platform === "win32",
        });
      // O defeito: sem aspas o motivo chega partido em varios argumentos.
      assert.notEqual(rodar(args).stdout, JSON.stringify(args));
      const certo = rodar(argumentosParaShellDoWindows(args));
      assert.equal(certo.status, 0, certo.stderr);
      assert.deepEqual(JSON.parse(certo.stdout), args);
    } finally {
      rmSync(pasta, {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 100,
      });
    }
  },
);
