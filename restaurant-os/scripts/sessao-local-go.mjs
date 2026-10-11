#!/usr/bin/env node
/**
 * SESSAO LOCAL DO GO — o roteiro unico que o dono (ou uma sessao do Claude Code
 * na maquina dele) roda para executar e PROVAR os passos que a sessao na nuvem
 * de 09-10/10/2026 nao alcanca: tudo o que precisa de Docker, Railway, Mercado
 * Pago, R2 ou do banco de producao.
 *
 * Leia antes: `auditoria/CONTINUAR-SESSAO-LOCAL-2026-10-10.md`.
 *
 * Uso (de `restaurant-os/`):
 *   node scripts/sessao-local-go.mjs                 # lista as etapas e o estado
 *   node scripts/sessao-local-go.mjs --etapa=<id>    # roda UMA etapa
 *   node scripts/sessao-local-go.mjs --fase=A        # roda as etapas da fase, em ordem
 *   node scripts/sessao-local-go.mjs --resumo        # grava o resumo para mandar de volta
 *   node scripts/sessao-local-go.mjs --etapa=<id> --registrar
 *        # e, se a etapa passar e for uma prova do escopo W1, grava o envelope
 *        # da prova em docs/releases/evidence/go-w1/<prova>/ (commit seu)
 *
 * GO FORMAL SEM ACTIONS (11/10/2026). As etapas que produzem prova de
 * producao do escopo W1 (`docs/releases/release-scope-w1.json`) declaram
 * `prova`; com `--registrar`, a leitura crua vira um envelope versionado que o
 * preflight e o `release:promote` revalidam com os MESMOS validadores
 * (`PROOF_VALIDATORS` em scripts/lib/release-scope.mjs). A fase F e a
 * promocao assinada pelo dono. Ordem e motivo de cada passo:
 * auditoria/go-formal-2026-10-11/falta-para-go.md.
 *
 * Regras que o script impoe:
 *  - LEITURA POR PADRAO. Toda etapa que escreve (em producao, no repositorio ou
 *    no Railway) se declara `escreve`, explica o que vai mudar e so roda depois
 *    que voce digita a palavra de confirmacao que ela pede.
 *  - Nenhum segredo e impresso nem gravado: tokens e URLs vem do ambiente, e as
 *    evidencias guardam so o que os comandos do projeto ja guardam.
 *  - Cada etapa grava log e resultado em `artifacts/sessao-local/` (ignorado
 *    pelo Git). O `--resumo` junta tudo num JSON para voce mandar de volta.
 *  - O script nao decide nada por voce: decisoes de dono (volume desanexado,
 *    janela de rollback, merge da PR) aparecem como etapas MANUAIS com o que
 *    fazer e como provar.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  appendFileSync,
  closeSync,
  createReadStream,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import process from "node:process";
import { createInterface } from "node:readline/promises";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { createGunzip, createGzip } from "node:zlib";

import { WEB_PUBLIC_CONFIG_KEYS } from "../apps/web/src/lib/public-config-fingerprint.mjs";
import {
  RAILWAY_PRODUCTION_ENVIRONMENT_ID,
  RAILWAY_RELEASE_PROJECT_ID,
  RAILWAY_RELEASE_SERVICE_DEFINITIONS,
} from "./lib/railway-inventory.mjs";
import {
  AI_PROMPT_LOG_RETENTION_DAYS,
  CLAUDE_CANARY_WINDOW_DAYS,
  CLAUDE_EVAL_CODE_PATHS,
  CLAUDE_WEB_RESEARCH_PROMPT_VERSION,
  GO_PROOF_DIR,
  GO_PROOF_KIND,
  GO_PROOF_SCHEMA_VERSION,
  PROOF_VALIDATORS,
  scopeProductionReadingProblems,
} from "./lib/release-scope.mjs";
import {
  GO_SIGNATURE_NAMESPACE,
  parseAllowedSigners,
} from "./lib/go-local-receipt.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO = resolve(ROOT, "..");
const ARTIFACTS = join(ROOT, "artifacts", "sessao-local");
const STATE_FILE = join(ARTIFACTS, "estado.json");

/**
 * O que a producao serve, LIDO em 10/10/2026 (as duas checagens abaixo;
 * recibo em docs/releases/evidence/producao-identidade-ledger-2026-10-10.md).
 * O roteiro supunha d7063263 / 296, de 04/10; a leitura das 18:29 UTC achou
 * 51edf937 / 298 (as duas migrations da Sinapse), e as 21:13 UTC, depois da
 * PR #427 (so dependencias), 00403de6 com o mesmo schema. Em 11/10/2026 00:16
 * UTC a PR #422 (o GO) foi publicada: a API serve d6a68ddf, ainda com o mesmo
 * schema. No mesmo dia entraram a PR #431 (GO formal, 2152bf3e, 16:00 UTC) e
 * a PR #430 (Sinapse nova, 8c094889, 20:20 UTC); a leitura das 20:36 UTC achou
 * 8c094889 com o mesmo head e o mesmo fingerprint (recibo em
 * docs/releases/evidence/producao-identidade-2026-10-11.md). A loja nao foi
 * republicada pela #430 e segue em 2152bf3e: o SHA aqui e o da API e da
 * frota. Estes valores acompanham a producao: se ela mudar de novo, mudam
 * aqui, com recibo.
 */
export const PRODUCAO = Object.freeze({
  sha: "8c09488981bf32078c2aa7e385131346edd3fbd3",
  migrationHead: "20261010120000_ia_acoes_confirmadas_no_chat",
  migrationCount: 298,
  schemaFingerprint: "sha256:798d1f8f9c824760",
  apiOrigin: "https://intelligent-charm-production-277c.up.railway.app",
  pixRealPaymentId: "180817615060",
});

export const TOOLCHAIN = Object.freeze({ node: "v22.23.3", pnpm: "11.26.0" });

/** A mesma imagem do servico `postgres` do docker-compose.yml. */
const IMAGEM_PSQL = "postgres:16-alpine";

// ---------------------------------------------------------------------------
// Validadores puros (testados em scripts/tests/sessao-local-go.test.mjs)
// ---------------------------------------------------------------------------

/** CHECK-PROD-API-IDENTITY: a resposta de `/api/health/version`. */
export function validarIdentidadeApi(body, esperado = PRODUCAO) {
  const problemas = [];
  if (!body || typeof body !== "object") return ["RESPOSTA_INVALIDA"];
  if (body.commit !== esperado.sha) {
    problemas.push(`commit ${String(body.commit)} != ${esperado.sha}`);
  }
  if (body.migrationHead !== esperado.migrationHead) {
    problemas.push(
      `migrationHead ${String(body.migrationHead)} != ${esperado.migrationHead}`,
    );
  }
  if (body.schemaFingerprint !== esperado.schemaFingerprint) {
    problemas.push(
      `schemaFingerprint ${String(body.schemaFingerprint)} != ${esperado.schemaFingerprint}`,
    );
  }
  return problemas;
}

/**
 * CHECK-PROD-LEDGER: o `_prisma_migrations` da producao. `pendentes` conta so
 * a linha que falhou e NAO foi resolvida (e ela que trava o `migrate deploy`);
 * `semAplicacao`, o nome que nao tem nenhuma aplicacao bem-sucedida. Linha
 * revertida e depois reaplicada e historico: a producao tem duas, de julho e
 * agosto de 2026, e a primeira versao desta checagem as contava como pendencia.
 */
export function validarLedgerMigrations(
  { aplicadas, head, pendentes, semAplicacao },
  esperado = PRODUCAO,
) {
  const problemas = [];
  if (Number(aplicadas) !== esperado.migrationCount) {
    problemas.push(`aplicadas ${aplicadas} != ${esperado.migrationCount}`);
  }
  if (head !== esperado.migrationHead) {
    problemas.push(`head ${head} != ${esperado.migrationHead}`);
  }
  if (Number(pendentes) !== 0) {
    problemas.push(`falhadas sem resolucao ${pendentes} != 0`);
  }
  if (Number(semAplicacao) !== 0) {
    problemas.push(
      `migrations sem aplicacao bem-sucedida ${semAplicacao} != 0`,
    );
  }
  return problemas;
}

/** Leitura protegida de `/api/health/fleet`: a frota concorda nas capacidades? */
export function validarFrota(body) {
  if (!body || typeof body !== "object") return ["RESPOSTA_INVALIDA"];
  const problemas = [];
  const drift = body.capabilityDrift;
  if (
    Array.isArray(drift)
      ? drift.length > 0
      : drift && Object.keys(drift).length > 0
  ) {
    problemas.push(`capabilityDrift nao vazio: ${JSON.stringify(drift)}`);
  }
  for (const problema of body.problems ?? []) {
    const texto =
      typeof problema === "string" ? problema : JSON.stringify(problema);
    if (texto.includes("capability-drift")) problemas.push(texto);
  }
  if (body.ok === false && problemas.length === 0) {
    problemas.push(`frota ok=false: ${JSON.stringify(body.problems ?? [])}`);
  }
  return problemas;
}

/** O relatorio da leitura dos estornos mortos: o que ainda precisa de voce. */
export function resumirDisposicao(relatorio) {
  const itens = relatorio?.items ?? [];
  const contar = (chave) =>
    itens.reduce((acc, item) => {
      const valor = item?.[chave] ?? "SEM_VALOR";
      acc[valor] = (acc[valor] ?? 0) + 1;
      return acc;
    }, {});
  return {
    total: itens.length,
    porClasse: contar("classification"),
    conciliaveisPeloPsp: itens
      .filter((item) => item?.applicable === true)
      .map((item) => item.refundIntentId),
    encerraveisPorDeclaracao: itens
      .filter((item) => item?.ownerAttestable === true)
      .map((item) => item.refundIntentId),
    exigemDecisao: itens
      .filter((item) =>
        ["NOT_REFUNDED", "UNKNOWN"].includes(item?.classification),
      )
      .map((item) => ({
        refundIntentId: item.refundIntentId,
        classification: item.classification,
        reason: item.reason ?? null,
      })),
  };
}

/** A declaracao do titular so vale se citar o id COMPLETO de cada estorno. */
export function idsAusentesNaDeclaracao(texto, ids) {
  return ids.filter((id) => !texto.includes(id));
}

/** O nome do banco da URL, para o `--confirm-db` (sem imprimir a URL). */
export function nomeDoBanco(url) {
  try {
    const nome = new URL(url).pathname.replace(/^\//, "");
    return nome || null;
  } catch {
    return null;
  }
}

/**
 * A conexao de uma URL do Postgres como variaveis PG* do processo filho, para
 * a URL (que tem a senha) nunca entrar em argv, no terminal ou no log da
 * etapa. A sessao sai somente leitura imposta pelo servidor.
 */
export function ambientePsql(url) {
  const destino = new URL(url);
  const ambiente = {
    PGHOST: destino.hostname,
    PGPORT: destino.port || "5432",
    PGUSER: decodeURIComponent(destino.username),
    PGPASSWORD: decodeURIComponent(destino.password),
    PGDATABASE: decodeURIComponent(destino.pathname.replace(/^\//, "")),
    PGOPTIONS: "-c default_transaction_read_only=on",
    PGCONNECT_TIMEOUT: "15",
  };
  const sslmode = destino.searchParams.get("sslmode");
  if (sslmode) ambiente.PGSSLMODE = sslmode;
  return ambiente;
}

/**
 * O comando que roda uma consulta com o `psql`: o do PATH quando existe; sem
 * ele, o da imagem do Postgres do `docker-compose.yml` (o Docker ja e
 * pre-requisito do roteiro). `--env NOME` sem valor faz o Docker copiar a
 * variavel do proprio ambiente: o valor tambem nao passa por argv.
 */
export function comandoPsql(sql, nomesDoAmbiente, temPsqlLocal) {
  const consulta = ["-X", "-tA", "-c", sql];
  if (temPsqlLocal) return { comando: "psql", args: consulta };
  return {
    comando: "docker",
    args: [
      "run",
      "--rm",
      ...nomesDoAmbiente.flatMap((nome) => ["--env", nome]),
      IMAGEM_PSQL,
      "psql",
      ...consulta,
    ],
  };
}

/** Previa do relatorio de liberacoes do Mercado Pago (saida JSON do parser). */
export function validarPreviaLiberacoes(previa) {
  const problemas = [];
  if (previa?.accepted !== true) {
    problemas.push(
      `arquivo recusado: ${previa?.code ?? "?"} linha ${previa?.line ?? "?"}`,
    );
  }
  if (previa?.accepted === true && previa?.balanceConsistent !== true) {
    problemas.push("saldo inicial + movimento != saldo final");
  }
  return problemas;
}

/** Origens publicas de producao (as mesmas da sonda de SHA publicado). */
export const ORIGENS = Object.freeze({
  web:
    process.env.PUBLISHED_WEB_ORIGIN ?? "https://restaurant-os.up.railway.app",
  menu:
    process.env.PUBLISHED_STOREFRONT_ORIGIN ??
    "https://storefront-production-aa20.up.railway.app",
});

/** `2026-10-13T10:00:00.123Z` -> `20261013T100000Z` (nome do envelope). */
export function carimboCompacto(iso) {
  return iso.replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
}

/**
 * O envelope versionado de uma prova do escopo W1. A leitura crua vai inteira
 * em `payload`; quem decide se ela prova algo e o validador, de novo, no
 * preflight e na promocao — nunca o `ok` desta etapa.
 */
export function envelopeDeProva({
  prova,
  etapa,
  payload,
  observadoEm,
  head,
  producaoSha = PRODUCAO.sha,
  registradoEm = new Date().toISOString(),
}) {
  return {
    schemaVersion: GO_PROOF_SCHEMA_VERSION,
    kind: GO_PROOF_KIND,
    proofId: prova.id,
    proofKind: prova.kind,
    stage: etapa,
    observedAt: observadoEm,
    recordedAt: registradoEm,
    head,
    productionSha: producaoSha,
    payload,
  };
}

/** Caminho do envelope, relativo a `restaurant-os/`. */
export function caminhoDaProva(prova, registradoEm) {
  return `${GO_PROOF_DIR.replace(/^restaurant-os\//, "")}/${prova.id}/${carimboCompacto(registradoEm)}.json`;
}

/**
 * So os nomes da allowlist saem da saida do `railway variables --kv` (que
 * traz segredos): o resto nunca e guardado. Nome ausente vira null.
 */
export function lerVariaveisPermitidas(texto, nomes) {
  const valores = Object.fromEntries(nomes.map((nome) => [nome, null]));
  for (const linha of String(texto ?? "").split(/\r?\n/)) {
    const igual = linha.indexOf("=");
    if (igual < 1) continue;
    const nome = linha.slice(0, igual).trim();
    if (Object.hasOwn(valores, nome))
      valores[nome] = linha.slice(igual + 1).trim();
  }
  return valores;
}

/** `AI_LLM_ENABLED=0` por linha -> { AI_LLM_ENABLED: 0 }; ausente conta 0. */
export function contarFlagsPorConta(texto, chaves) {
  const contagens = Object.fromEntries(chaves.map((chave) => [chave, 0]));
  for (const linha of String(texto ?? "").split(/\r?\n/)) {
    const [chave, valor] = linha.trim().split("=");
    if (Object.hasOwn(contagens, chave) && /^\d+$/.test(valor ?? "")) {
      contagens[chave] = Number(valor);
    }
  }
  return contagens;
}

/**
 * `chave=inteiro` por linha (saida de `psql -tA` das leituras abaixo) ->
 * objeto. Linha que nao e contagem e ignorada; chave repetida fica com a
 * ultima (as series repetidas usam `lerSerie`).
 */
export function lerContagens(texto) {
  const contagens = {};
  for (const linha of String(texto ?? "").split(/\r?\n/)) {
    const igual = linha.indexOf("=");
    if (igual < 1) continue;
    const valor = linha.slice(igual + 1).trim();
    if (/^-?\d+$/.test(valor))
      contagens[linha.slice(0, igual).trim()] = Number(valor);
  }
  return contagens;
}

/** Os inteiros de todas as linhas `prefixo=<n>`, na ordem. */
export function lerSerie(texto, prefixo) {
  return String(texto ?? "")
    .split(/\r?\n/)
    .map((linha) => linha.trim())
    .filter((linha) => linha.startsWith(`${prefixo}=`))
    .map((linha) => linha.slice(prefixo.length + 1))
    .filter((valor) => /^-?\d+$/.test(valor))
    .map(Number);
}

/*
 * MESA PELO QR E CONTA POR SENHA NO GO W1 (decisao do dono de 11/10/2026,
 * "Incluir no GO"). As duas leituras de producao abaixo sao SO leitura (sessao
 * do banco `default_transaction_read_only`). O comportamento (Argon2id, tetos,
 * captcha, sessao presa a loja; QR preso a mesa, mesa fechada recusando,
 * pagamento com o garcom) e provado pelas suites do gate que o escopo nomeia;
 * aqui so o que a producao conta.
 */

/** Conta por senha: quantas contas guardam senha e quantas fogem do Argon2id. */
export const SQL_CONTA_CLIENTE_SENHA = `${[
  `SELECT 'comSenha=' || count(*) FROM "StoreCustomerAccount" WHERE "passwordHash" IS NOT NULL`,
  `SELECT 'senhaForaDoArgon2id=' || count(*) FROM "StoreCustomerAccount" WHERE "passwordHash" IS NOT NULL AND "passwordHash" NOT LIKE '$argon2id$%'`,
  `SELECT 'filiaisComContaDoCliente=' || count(*) FROM "BranchSettings" WHERE "publicCustomerLoginEnabled"`,
].join(" UNION ALL ")};`;

/**
 * A sonda da entrada por senha: SEM token de captcha. A API conta o teto por
 * IP e telefone (Redis) e recusa no captcha, antes de olhar conta ou senha.
 * Telefone e senha sao de mentira; nada no banco muda.
 */
export const SONDA_ENTRADA_POR_SENHA = Object.freeze({
  phone: "11900000000",
  password: "sonda-sem-captcha-go-w1",
});

/** O `reviewedBy` do aceite automatico (`AUTOR_AUTOMATICO`, inbox da loja). */
export const AUTOR_DO_ACEITE_AUTOMATICO = "auto-accept";

/** Mesa pelo QR: o que a producao tem e os invariantes que so ela conta. */
export const SQL_MESA_QR = `${[
  `SELECT 'filiaisComMesa=' || count(*) FROM "BranchSettings" WHERE "publicOrderAcceptsTable"`,
  `SELECT 'qrAtivos=' || count(*) FROM "TableQrToken" WHERE "active"`,
  `SELECT 'mesasComMaisDeUmQrAtivo=' || count(*) FROM (SELECT 1 FROM "TableQrToken" WHERE "active" GROUP BY "tenantId", "branchId", "tableId" HAVING count(*) > 1) duplicadas`,
  `SELECT 'ticketsDeMesa=' || count(*) FROM "PublicOrderTicket" WHERE "tableId" IS NOT NULL`,
  `SELECT 'ticketsDeMesaAceitosPeloAutomatico=' || count(*) FROM "PublicOrderTicket" WHERE "tableId" IS NOT NULL AND "reviewedBy" = '${AUTOR_DO_ACEITE_AUTOMATICO}'`,
  `SELECT 'ticketsDeMesaComCupom=' || count(*) FROM "PublicOrderTicket" WHERE "tableId" IS NOT NULL AND "couponId" IS NOT NULL`,
  `SELECT 'ticketsDeMesaComCobrancaOnline=' || count(*) FROM "PublicOrderTicket" t WHERE t."tableId" IS NOT NULL AND EXISTS (SELECT 1 FROM "PaymentCharge" c WHERE c."tenantId" = t."tenantId" AND c."branchId" = t."branchId" AND c."publicOrderTicketId" = t."id")`,
].join(" UNION ALL ")};`;

/** Um token com a forma de QR de mesa (`TABLE_TOKEN_SHAPE`) que nao existe. */
export function tokenDeMesaInexistente() {
  return `sonda-go-${randomBytes(18).toString("base64url")}`;
}

/**
 * A LOJA DAS SONDAS, quando o dono nao informa `--loja` nem
 * `PUBLIC_STORE_SLUG`: a primeira loja publicada (slug ACTIVE e
 * `Branch.publicOrderingEnabled`, o mesmo portao do resolvedor publico) cuja
 * filial tem a capacidade que a sonda testa. O slug e publico; a consulta e so
 * leitura, como as contagens.
 */
export const CAPACIDADES_DA_SONDA = Object.freeze({
  "conta-cliente-senha": "publicCustomerLoginEnabled",
  "mesa-qr": "publicOrderAcceptsTable",
});

export function sqlDaLojaDaSonda(etapa) {
  const capacidade = CAPACIDADES_DA_SONDA[etapa];
  if (!capacidade) throw new Error(`etapa sem sonda de loja: ${etapa}`);
  return `SELECT 'loja=' || s."slug" FROM "BranchStorefrontSlug" s JOIN "Branch" b ON b."tenantId" = s."tenantId" AND b."id" = s."branchId" JOIN "BranchSettings" c ON c."tenantId" = s."tenantId" AND c."branchId" = s."branchId" WHERE s."status" = 'ACTIVE' AND b."publicOrderingEnabled" AND c."${capacidade}" ORDER BY s."createdAt", s."slug" LIMIT 1;`;
}

/** O slug da linha `loja=<slug>`, so se tiver a forma que a API aceita. */
export function lerLojaDaSonda(texto) {
  for (const linha of String(texto ?? "").split(/\r?\n/)) {
    const valor = linha.trim();
    if (!valor.startsWith("loja=")) continue;
    const slug = valor.slice("loja=".length);
    return /^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/.test(slug) ? slug : null;
  }
  return null;
}

/** `--loja`, `PUBLIC_STORE_SLUG` ou a primeira loja publicada que serve. */
function lojaDaSonda(etapa, consultar) {
  const informada = opcao("loja") ?? process.env.PUBLIC_STORE_SLUG;
  if (informada) return { loja: informada, problema: null };
  const r = consultar(sqlDaLojaDaSonda(etapa));
  if (r.status !== 0) {
    return { loja: null, problema: "psql falhou; veja o log da etapa" };
  }
  const loja = lerLojaDaSonda(r.stdout);
  if (loja) console.log(`    loja da sonda (descoberta no banco): ${loja}`);
  return {
    loja,
    problema: loja
      ? null
      : `nenhuma loja publicada com ${CAPACIDADES_DA_SONDA[etapa]} ligado; ligue na filial ou informe --loja=<slug>`,
  };
}

/**
 * A linha de `docs/releases/go-local-allowed-signers` para a chave publica do
 * dono, conferida pelo MESMO parser do verificador. O comentario da chave
 * (usuario@maquina) nao e versionado: vira `dono`.
 */
export function linhaDoSignatario({ principal, chavePublica }) {
  if (!/^[A-Za-z0-9._@-]+$/.test(String(principal ?? ""))) {
    return {
      linha: null,
      fingerprint: null,
      problemas: [`principal invalido: ${String(principal)}`],
    };
  }
  const [tipo, base64] = String(chavePublica ?? "")
    .trim()
    .split(/\s+/);
  if (!tipo || !base64) {
    return {
      linha: null,
      fingerprint: null,
      problemas: ["chave publica vazia ou ilegivel"],
    };
  }
  const linha = `${principal} namespaces="${GO_SIGNATURE_NAMESPACE}" ${tipo} ${base64} dono`;
  const { entries, problems } = parseAllowedSigners(linha);
  return {
    linha: problems.length ? null : linha,
    fingerprint: entries[0]?.fingerprint ?? null,
    problemas: problems,
  };
}

/** A leitura crua da mesa a partir da sonda e das contagens do banco. */
export function leituraDaMesa({ lidoEm, loja, sonda, contagens }) {
  const campo = (nome) =>
    Number.isInteger(contagens[nome]) ? contagens[nome] : null;
  return {
    lidoEm,
    loja,
    sonda: { status: sonda.status, code: sonda.corpo?.code ?? null },
    mesas: Object.fromEntries(
      [
        "filiaisComMesa",
        "qrAtivos",
        "ticketsDeMesa",
        "mesasComMaisDeUmQrAtivo",
        "ticketsDeMesaAceitosPeloAutomatico",
        "ticketsDeMesaComCupom",
        "ticketsDeMesaComCobrancaOnline",
      ].map((nome) => [nome, campo(nome)]),
    ),
  };
}

/*
 * CLAUDE SOMENTE LEITURA NO GO W1 (decisao do dono de 11/10/2026, "So leitura
 * no GO"). Duas provas: a leitura de producao (variaveis da API, canario por
 * conta no registro de prompts, privacidade desse registro) e o eval ao vivo
 * com a chave do dono num codigo de IA igual ao de producao.
 */

/** Valores da allowlist do Claude na API (nenhum e segredo). */
export const VARIAVEIS_DO_CLAUDE = Object.freeze([
  "AI_PROVIDER",
  "AI_PRODUCTION_APPROVED_PROVIDER",
  "AI_MODE",
  "AI_DAILY_COST_CAP_CENTS",
  "AI_ANTHROPIC_ROLLBACK_ENABLED",
  "ANTHROPIC_DEFAULT_MODEL",
  "AI_WEB_SEARCH",
  "AI_WEB_SEARCH_MAX_SEARCHES",
]);
/** Chaves de provedor: so a PRESENCA sai daqui, nunca o valor. */
export const CHAVES_DO_CLAUDE = Object.freeze([
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
]);

/** Presenca (valor nao vazio) de cada nome, sem guardar valor nenhum. */
export function lerPresencaDeVariaveis(texto, nomes) {
  const presentes = Object.fromEntries(nomes.map((nome) => [nome, false]));
  for (const linha of String(texto ?? "").split(/\r?\n/)) {
    const igual = linha.indexOf("=");
    if (igual < 1) continue;
    const nome = linha.slice(0, igual).trim();
    if (Object.hasOwn(presentes, nome)) {
      presentes[nome] = linha.slice(igual + 1).trim().length > 0;
    }
  }
  return presentes;
}

/**
 * O contrato do registro de prompts: o unico escritor
 * (`core-ai/providers/ai-provider.telemetry.ts`) grava so metadados. Campo
 * fora destas listas e conteudo que nao devia estar ali.
 */
export const CHAVES_DE_ENTRADA_DO_REGISTRO_DE_PROMPT = Object.freeze([
  "workload",
  "modelClass",
  "messageCount",
  "toolNames",
  "priceTableVersion",
]);
export const CHAVES_DE_SAIDA_DO_REGISTRO_DE_PROMPT = Object.freeze([
  "responseId",
  "requestId",
  "inputTokens",
  "cachedInputTokens",
  "cacheWriteInputTokens",
  "outputTokens",
  "webSearchRequests",
  "toolCalls",
  "quotaReconciled",
  "providerStatus",
  "retryable",
]);

const listaSql = (chaves) => chaves.map((chave) => `'${chave}'`).join(", ");

/** Canario e privacidade do Claude, numa leitura so (sessao somente leitura). */
export const SQL_CLAUDE = `WITH janela AS (SELECT "tenantId", "createdAt", "latencyMs", "costCents", error, input->>'workload' AS workload, coalesce("promptVersion", '') = '${CLAUDE_WEB_RESEARCH_PROMPT_VERSION}' AS pesquisa FROM "AiPromptLog" WHERE provider = 'anthropic' AND "createdAt" >= now() - interval '${CLAUDE_CANARY_WINDOW_DAYS} days') ${[
  `SELECT 'contasComClaude=' || count(*) FROM (SELECT DISTINCT ON ("tenantId") "afterEnabled" FROM "TenantFeatureFlagEvent" WHERE key = 'AI_LLM_ENABLED' ORDER BY "tenantId", revision DESC) ultima WHERE "afterEnabled"`,
  `SELECT 'total=' || count(*) FROM janela`,
  `SELECT 'chat=' || count(*) FROM janela WHERE workload = 'chat' AND NOT pesquisa`,
  `SELECT 'contas=' || count(DISTINCT "tenantId") FROM janela`,
  `SELECT 'p95chat=' || coalesce(percentile_disc(0.95) WITHIN GROUP (ORDER BY "latencyMs"), -1) FROM janela WHERE workload = 'chat' AND NOT pesquisa AND "latencyMs" IS NOT NULL`,
  `SELECT 'pesquisas=' || count(*) FROM janela WHERE pesquisa`,
  `SELECT 'p95pesquisa=' || coalesce(percentile_disc(0.95) WITHIN GROUP (ORDER BY "latencyMs"), -1) FROM janela WHERE pesquisa AND "latencyMs" IS NOT NULL`,
  `SELECT 'erro.' || error || '=' || count(*) FROM janela WHERE error IS NOT NULL GROUP BY error`,
  `SELECT 'dia=' || sum(coalesce("costCents", 0)) FROM janela GROUP BY "tenantId", date_trunc('day', "createdAt")`,
  `SELECT 'linhas=' || count(*) FROM "AiPromptLog"`,
  `SELECT 'foraDoContrato=' || count(*) FROM "AiPromptLog" WHERE (CASE WHEN jsonb_typeof(input) = 'object' THEN EXISTS (SELECT 1 FROM jsonb_object_keys(input) AS chave WHERE chave NOT IN (${listaSql(CHAVES_DE_ENTRADA_DO_REGISTRO_DE_PROMPT)})) ELSE true END) OR (CASE WHEN output IS NULL THEN false WHEN jsonb_typeof(output) = 'object' THEN EXISTS (SELECT 1 FROM jsonb_object_keys(output) AS chave WHERE chave NOT IN (${listaSql(CHAVES_DE_SAIDA_DO_REGISTRO_DE_PROMPT)})) ELSE true END)`,
  `SELECT 'foraDaRetencao=' || count(*) FROM "AiPromptLog" WHERE "createdAt" < now() - interval '${AI_PROMPT_LOG_RETENTION_DAYS + 2} days'`,
].join(" UNION ALL ")};`;

/** A leitura crua do Claude a partir das variaveis e da saida do SQL. */
export function leituraDoClaude({ lidoEm, valores, presentes, saida }) {
  const contagens = lerContagens(saida);
  const campo = (nome) =>
    Number.isInteger(contagens[nome]) ? contagens[nome] : null;
  const erros = Object.fromEntries(
    Object.entries(contagens)
      .filter(([chave]) => chave.startsWith("erro."))
      .map(([chave, valor]) => [chave.slice("erro.".length), valor]),
  );
  const dias = lerSerie(saida, "dia");
  const tetoTexto = String(valores?.AI_DAILY_COST_CAP_CENTS ?? "");
  const teto = /^\d+$/.test(tetoTexto) ? Number(tetoTexto) : null;
  return {
    lidoEm,
    api: { valores, presentes },
    contasComClaude: campo("contasComClaude"),
    janela: { dias: CLAUDE_CANARY_WINDOW_DAYS },
    chamadas: {
      total: campo("total"),
      chat: campo("chat"),
      contas: campo("contas"),
      erros,
    },
    latenciaChatP95Ms: campo("p95chat"),
    pesquisa: {
      chamadas: campo("pesquisas"),
      latenciaP95Ms: campo("p95pesquisa"),
    },
    custo: {
      tetoDiarioCentavos: teto,
      diasDeContaAcimaDoTeto:
        teto === null ? null : dias.filter((custo) => custo > teto).length,
      maiorDiaDeContaCentavos: dias.length ? Math.max(...dias) : 0,
    },
    privacidade: {
      linhas: campo("linhas"),
      foraDoContrato: campo("foraDoContrato"),
      foraDaRetencao: campo("foraDaRetencao"),
    },
  };
}

/**
 * O relatorio `--json` do `ai:claude:eval` (o pnpm imprime cabecalho antes).
 * Cada caso fica so com o que o validador usa: o texto das falhas e do
 * modelo nao entra na evidencia.
 */
export function relatorioDoEval(saida) {
  const texto = String(saida ?? "");
  const inicio = texto.search(/^\{/m);
  const fim = texto.lastIndexOf("}");
  if (inicio < 0 || fim < inicio) return null;
  let relatorio;
  try {
    relatorio = JSON.parse(texto.slice(inicio, fim + 1));
  } catch {
    return null;
  }
  return {
    ...relatorio,
    results: (Array.isArray(relatorio.results) ? relatorio.results : []).map(
      (caso) => ({
        id: caso?.id ?? null,
        suite: caso?.suite ?? null,
        attempt: caso?.attempt ?? null,
        passed: caso?.passed === true,
        securityFailure: caso?.securityFailure === true,
        latencyMs: caso?.latencyMs ?? null,
        costCents: caso?.costCents ?? null,
      }),
    ),
  };
}

/** `Total gasto: R$ 0,27 · 8/8 verificações OK` -> contagens do teste ao vivo. */
export function resumoDoSmoke(saida, codigoDeSaida) {
  const casou = String(saida ?? "").match(/(\d+)\/(\d+) verificações OK/u);
  return {
    codigoDeSaida,
    ok: casou ? Number(casou[1]) : null,
    verificacoes: casou ? Number(casou[2]) : null,
  };
}

/*
 * VOLUME DESANEXADO `postgres-volume-gYAq` (decisao do dono de 11/10/2026,
 * "Copia e apagar"): a sessao local faz um dump CIFRADO fora da Railway, o
 * dono apaga o volume no painel, e o inventario passa a ser capturado SEM
 * `--retained-volume`. O roteiro guia e confere; apagar continua manual.
 */
export const VOLUME_DESANEXADO = Object.freeze({
  id: "fb3de47d-ff31-4bad-8906-c2912a402935",
  nome: "postgres-volume-gYAq",
});
export const PREFIXO_DO_RECIBO_DA_COPIA = "volume-postgres-gyaq-copia-";
const CABECALHO_AGE = "age-encryption.org/v1";
const DESTINATARIO_AGE =
  /^(?:age1[02-9ac-hj-np-z]{58}|ssh-ed25519 [A-Za-z0-9+/]+={0,2})$/;

/** A copia cifrada nunca fica dentro do repositorio (nem em artifacts/). */
export function destinoForaDoRepositorio(destino, repositorio) {
  const alvo = resolve(destino);
  const raiz = resolve(repositorio);
  return alvo !== raiz && !alvo.startsWith(`${raiz}${sep}`);
}

/** `age1...` (X25519) ou uma chave publica `ssh-ed25519`. */
export function destinatarioValido(destinatario) {
  return DESTINATARIO_AGE.test(String(destinatario ?? "").trim());
}

/**
 * Qual `pg_dumpall` usar: o local, se for da versao do servidor ou mais novo
 * (o pg_dumpall recusa servidor mais novo que ele); senao a imagem oficial
 * do Postgres da MESMA versao do servidor.
 */
export function escolherDumpall({ servidorNum, versaoLocal }) {
  const servidor = Math.floor(Number(servidorNum) / 10_000);
  if (!Number.isInteger(servidor) || servidor < 10) return null;
  const local = Number(
    String(versaoLocal ?? "").match(/\(PostgreSQL\) (\d+)/)?.[1] ?? NaN,
  );
  if (Number.isInteger(local) && local >= servidor) {
    return { comando: "pg_dumpall", imagem: null, servidor };
  }
  return { comando: "docker", imagem: `postgres:${servidor}-alpine`, servidor };
}

/**
 * Le o texto do dump enquanto ele passa (nada e guardado): bytes, a primeira
 * e a ultima linha com conteudo e quantos bancos foram criados. O
 * `pg_dumpall` so escreve o rodape "dump complete" quando termina.
 *
 * O `pg_dumpall` embrulha o titulo e o rodape em linhas `--` soltas (medido
 * nas versoes 16.14 e 18 em 11/10/2026): a primeira e a ultima linha do
 * arquivo sao `--`, nao o texto. Ler a linha crua reprovava todo dump de
 * verdade, inclusive o do volume gYAq, que tinha saido inteiro. Linha vazia e
 * `--` solto sao moldura e nao contam; o que o recibo exige continua igual.
 */
export function novoLeitorDeDump() {
  let bytes = 0;
  let primeira = null;
  let ultima = null;
  let bancos = 0;
  let resto = "";
  const linha = (texto) => {
    const limpa = texto.replace(/\r$/, "");
    const conteudo = limpa.trim();
    if (conteudo !== "" && conteudo !== "--") {
      if (primeira === null) primeira = limpa;
      ultima = conteudo;
    }
    if (/^CREATE DATABASE /.test(limpa)) bancos += 1;
  };
  return {
    push(pedaco) {
      bytes += pedaco.length;
      const partes = (resto + pedaco.toString("utf8")).split("\n");
      resto = partes.pop() ?? "";
      for (const parte of partes) linha(parte);
    },
    resultado() {
      if (resto) {
        linha(resto);
        resto = "";
      }
      return { bytes, cabecalho: primeira, rodape: ultima, bancos };
    },
  };
}

/**
 * A captura do inventario recusa declarar o gYAq como retido: a decisao e
 * copia e apagar, e capturar dizendo que ele fica manteria o finding
 * `VOLUME_RETAINED_WITHOUT_OWNER` contra a decisao.
 */
export function recusaDoVolumeRetido(volume) {
  if (volume !== VOLUME_DESANEXADO.id) return null;
  return [
    `${VOLUME_DESANEXADO.nome} nao e mais volume retido (decisao do dono de 11/10/2026: copia e apagar)`,
    "rode --etapa=volume-copia e --etapa=volume-desanexado --apagado, e capture SEM --volume-retido",
  ];
}

/** O recibo da copia prova o que o dono precisa antes de apagar o volume. */
export function validarReciboDaCopia(recibo) {
  const problemas = [];
  if (recibo?.volumeId !== VOLUME_DESANEXADO.id)
    problemas.push(`volume ${recibo?.volumeId} != ${VOLUME_DESANEXADO.id}`);
  if (recibo?.dump?.codigoDeSaida !== 0)
    problemas.push(`pg_dumpall saiu com ${recibo?.dump?.codigoDeSaida}`);
  if (
    !/^-- PostgreSQL database cluster dump$/.test(recibo?.dump?.cabecalho ?? "")
  )
    problemas.push("o texto nao comeca como um dump do pg_dumpall");
  if (recibo?.dump?.rodape !== "-- PostgreSQL database cluster dump complete")
    problemas.push("o dump nao terminou (sem o rodape do pg_dumpall)");
  if (!(Number(recibo?.dump?.bytes) > 0)) problemas.push("dump vazio");
  if (recibo?.cifrado?.codigoDeSaida !== 0)
    problemas.push(`age saiu com ${recibo?.cifrado?.codigoDeSaida}`);
  if (recibo?.cifrado?.cabecalho !== CABECALHO_AGE)
    problemas.push("o arquivo gravado nao e um arquivo do age");
  if (!/^[0-9a-f]{64}$/.test(recibo?.cifrado?.sha256 ?? ""))
    problemas.push("sha256 da copia cifrada ausente");
  if (!(Number(recibo?.cifrado?.bytes) > 0))
    problemas.push("copia cifrada vazia");
  if (!destinatarioValido(recibo?.cifrado?.destinatario))
    problemas.push("destinatario do age invalido");
  if (
    recibo?.conferencia &&
    (recibo.conferencia.bytes !== recibo?.dump?.bytes ||
      recibo.conferencia.rodape !== recibo?.dump?.rodape)
  ) {
    problemas.push("decifrar a copia nao devolveu o mesmo dump");
  }
  return problemas;
}

/** O contexto local dos validadores: PRODUCAO e o alvo de rollback versionado. */
export function contextoLocalDasProvas(manifesto) {
  return {
    productionSha: PRODUCAO.sha,
    migrationHead: PRODUCAO.migrationHead,
    migrationCount: PRODUCAO.migrationCount,
    schemaFingerprint: PRODUCAO.schemaFingerprint,
    rollbackTargetSha: manifesto?.migrationPolicy?.rollbackTargetSha ?? null,
    capturedAt: null,
    currentDeploymentAt: null,
  };
}

// ---------------------------------------------------------------------------
// Infraestrutura
// ---------------------------------------------------------------------------

const agora = () => new Date().toISOString();
const carimbo = () => agora().replace(/[:.]/g, "-");

function lerEstado() {
  try {
    return JSON.parse(readFileSync(STATE_FILE, "utf8"));
  } catch {
    return { criadoEm: agora(), etapas: {} };
  }
}

function gravarEstado(estado) {
  mkdirSync(ARTIFACTS, { recursive: true });
  writeFileSync(STATE_FILE, `${JSON.stringify(estado, null, 2)}\n`);
}

function registrar(id, resultado) {
  const estado = lerEstado();
  estado.etapas[id] = { ...resultado, em: agora() };
  gravarEstado(estado);
}

function pastaDaEtapa(id) {
  const pasta = join(ARTIFACTS, `${carimbo()}-${id}`);
  mkdirSync(pasta, { recursive: true });
  return pasta;
}

/**
 * Roda um comando, espelha a saida no terminal e no log da etapa. Nunca usa
 * shell (os argumentos nao passam por interpretacao), exceto `pnpm` no
 * Windows, que e um .cmd.
 */
/**
 * Argumentos para um comando que so roda pelo shell no Windows (`pnpm`, `npx`
 * e `railway` sao `.cmd`). Com shell, o spawn junta os argumentos com espaco
 * e SEM aspas: `--reason=Disposicao conferida no PSP` chegava a ferramenta
 * como cinco argumentos, e ela recusava (medido em 11/10/2026, na conciliacao
 * dos estornos; o mesmo com `--declaracao=` num caminho com espaco). Cada
 * argumento vazio, com espaco ou com caractere que o cmd interpreta vai entre
 * aspas duplas; a barra invertida no fim e dobrada, senao ela escaparia a
 * aspa que fecha. Aspa dupla e `%` dentro do argumento nao tem forma segura no
 * cmd: recusa em vez de adivinhar. O resto passa como sempre passou.
 */
export function argumentosParaShellDoWindows(args) {
  return args.map((arg) => {
    const texto = String(arg);
    if (/["%]/u.test(texto)) {
      throw new Error(
        `argumento com aspa dupla ou % nao passa pelo shell do Windows: ${texto}`,
      );
    }
    if (texto !== "" && !/[\s&|<>^()!]/u.test(texto)) return texto;
    return `"${texto.replace(/\\+$/u, (barras) => barras + barras)}"`;
  });
}

function executar(log, comando, args, opcoes = {}) {
  const linha = `$ ${comando} ${args.join(" ")}`;
  console.log(linha);
  appendFileSync(log, `${linha}\n`);
  const peloShell =
    process.platform === "win32" &&
    ["pnpm", "npx", "railway"].includes(comando);
  const resultado = spawnSync(
    comando,
    peloShell ? argumentosParaShellDoWindows(args) : args,
    {
      cwd: opcoes.cwd ?? ROOT,
      env: { ...process.env, ...(opcoes.env ?? {}) },
      encoding: "utf8",
      shell: peloShell,
      maxBuffer: 256 * 1024 * 1024,
      input: opcoes.input,
    },
  );
  const saida = `${resultado.stdout ?? ""}${resultado.stderr ?? ""}`;
  appendFileSync(log, saida);
  if (!opcoes.silencioso) process.stdout.write(saida);
  if (resultado.error) {
    appendFileSync(log, `ERRO: ${resultado.error.message}\n`);
  }
  return {
    status: resultado.status ?? 1,
    stdout: resultado.stdout ?? "",
    saida,
  };
}

function exigirAmbiente(nomes) {
  const faltando = nomes.filter((nome) => !process.env[nome]);
  if (faltando.length > 0) {
    throw new Error(
      `Defina no terminal (nunca no chat): ${faltando.join(", ")}. Veja o CONTINUAR.`,
    );
  }
}

async function confirmar(pergunta, palavra) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const resposta = await rl.question(
      `${pergunta}\nDigite ${palavra} para seguir: `,
    );
    return resposta.trim() === palavra;
  } finally {
    rl.close();
  }
}

async function perguntar(pergunta) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await rl.question(pergunta)).trim();
  } finally {
    rl.close();
  }
}

async function getJson(url, token) {
  const resposta = await fetch(url, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    signal: AbortSignal.timeout(15_000),
  });
  const texto = await resposta.text();
  let corpo = null;
  try {
    corpo = JSON.parse(texto);
  } catch {
    corpo = null;
  }
  return { status: resposta.status, corpo };
}

/** POST anonimo com corpo JSON (as sondas publicas do escopo W1). */
async function postJson(url, corpo) {
  const resposta = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(corpo),
    signal: AbortSignal.timeout(15_000),
  });
  const texto = await resposta.text();
  let lido = null;
  try {
    lido = JSON.parse(texto);
  } catch {
    lido = null;
  }
  return { status: resposta.status, corpo: lido };
}

/**
 * Consultas ao banco de producao numa sessao somente leitura imposta pelo
 * servidor; a URL (com a senha) so passa pelo ambiente do processo filho.
 */
function consultaSomenteLeitura(log, url) {
  const env = ambientePsql(url);
  const temPsqlLocal =
    spawnSync("psql", ["--version"], { encoding: "utf8" }).status === 0;
  return (sql) => {
    const { comando, args } = comandoPsql(sql, Object.keys(env), temPsqlLocal);
    return executar(log, comando, args, { env, silencioso: true });
  };
}

/**
 * A saida do `railway variables --kv` de um servico de producao. Ela TEM
 * segredos: nao passa por `executar` (que espelha no log), e quem chama so
 * tira dela a allowlist ou a presenca. `null` quando a CLI falha.
 */
function lerKvDoServico(log, nomeRailway) {
  appendFileSync(
    log,
    `$ railway variables --service ${nomeRailway} --kv (saida nao registrada; so a allowlist)\n`,
  );
  const vars = spawnSync(
    "railway",
    [
      "variables",
      "--service",
      nomeRailway,
      "--environment",
      RAILWAY_PRODUCTION_ENVIRONMENT_ID,
      "--project",
      RAILWAY_RELEASE_PROJECT_ID,
      "--kv",
    ],
    { cwd: ROOT, encoding: "utf8", shell: process.platform === "win32" },
  );
  return vars.status === 0 ? vars.stdout : null;
}

function codigoDeSaida(processo) {
  return new Promise((resolver) => {
    processo.on("error", () => resolver(127));
    processo.on("close", (codigo) => resolver(codigo ?? 1));
  });
}

/** Um Transform que so olha o texto que passa (para o leitor do dump). */
function espiao(leitor) {
  return new Transform({
    transform(pedaco, _codificacao, pronto) {
      leitor.push(pedaco);
      pronto(null, pedaco);
    },
  });
}

/**
 * pg_dumpall -> gzip -> age -r <destinatario> -o <arquivo>. O texto do dump
 * so existe em memoria, de passagem; o disco recebe so o cifrado. A URL do
 * banco vai para o processo filho pelas variaveis PG*, nunca por argv.
 */
async function copiarVolumeCifrado({
  log,
  url,
  dumpall,
  destinatario,
  arquivo,
}) {
  const env = ambientePsql(url);
  const args =
    dumpall.comando === "docker"
      ? [
          "run",
          "--rm",
          "-i",
          ...Object.keys(env).flatMap((nome) => ["--env", nome]),
          dumpall.imagem,
          "pg_dumpall",
          "--no-role-passwords",
        ]
      : ["--no-role-passwords"];
  appendFileSync(
    log,
    `$ ${dumpall.comando} ${args.join(" ")} | gzip | age -r <destinatario> -o ${arquivo}\n`,
  );
  const dump = spawn(dumpall.comando, args, {
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const age = spawn("age", ["-r", destinatario, "-o", arquivo], {
    stdio: ["pipe", "ignore", "pipe"],
  });
  dump.stderr.on("data", (pedaco) => appendFileSync(log, pedaco));
  age.stderr.on("data", (pedaco) => appendFileSync(log, pedaco));
  const saidaDoDump = codigoDeSaida(dump);
  const saidaDoAge = codigoDeSaida(age);
  const leitor = novoLeitorDeDump();
  try {
    await pipeline(dump.stdout, espiao(leitor), createGzip(), age.stdin);
  } catch (erro) {
    appendFileSync(log, `ERRO no encadeamento: ${erro.message}\n`);
  }
  return {
    dump: { ...leitor.resultado(), codigoDeSaida: await saidaDoDump },
    cifrado: { codigoDeSaida: await saidaDoAge },
  };
}

async function sha256DoArquivo(caminho) {
  const hash = createHash("sha256");
  let bytes = 0;
  for await (const pedaco of createReadStream(caminho)) {
    hash.update(pedaco);
    bytes += pedaco.length;
  }
  return { sha256: hash.digest("hex"), bytes };
}

function primeiraLinhaDoArquivo(caminho) {
  const descritor = openSync(caminho, "r");
  try {
    const buffer = Buffer.alloc(64);
    const lidos = readSync(descritor, buffer, 0, 64, 0);
    return buffer.subarray(0, lidos).toString("utf8").split("\n")[0];
  } finally {
    closeSync(descritor);
  }
}

/** Decifra com a identidade do dono e le o dump de novo, sem gravar nada. */
async function conferirComIdentidade({ log, arquivo, identidade }) {
  appendFileSync(log, `$ age -d -i ${identidade} ${arquivo} | gunzip\n`);
  const age = spawn("age", ["-d", "-i", identidade, arquivo], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  age.stderr.on("data", (pedaco) => appendFileSync(log, pedaco));
  const saida = codigoDeSaida(age);
  const leitor = novoLeitorDeDump();
  try {
    await pipeline(
      age.stdout,
      createGunzip(),
      espiao(leitor),
      async (fonte) => {
        for await (const _pedaco of fonte) {
          // so o leitor importa; o texto decifrado nao vai a lugar nenhum
        }
      },
    );
  } catch (erro) {
    appendFileSync(log, `ERRO ao decifrar: ${erro.message}\n`);
  }
  return { ...leitor.resultado(), codigoDeSaida: await saida };
}

/** O id da arvore git de `caminho` no commit `sha` (null se nao existe). */
function arvoreNoCommit(sha, caminho) {
  const r = spawnSync("git", ["rev-parse", `${sha}:${caminho}`], {
    cwd: REPO,
    encoding: "utf8",
  });
  const id = r.stdout.trim();
  return r.status === 0 && /^[0-9a-f]{40}$/.test(id) ? id : null;
}

function opcao(nome) {
  const prefixo = `--${nome}=`;
  const valor = process.argv.find((arg) => arg.startsWith(prefixo));
  return valor ? valor.slice(prefixo.length) : undefined;
}

function headAtual() {
  return spawnSync("git", ["rev-parse", "HEAD"], {
    cwd: REPO,
    encoding: "utf8",
  }).stdout.trim();
}

function branchAtual() {
  return spawnSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
    cwd: REPO,
    encoding: "utf8",
  }).stdout.trim();
}

function ultimoArquivo(pasta, prefixo) {
  if (!existsSync(pasta)) return null;
  const nomes = readdirSync(pasta)
    .filter((nome) => nome.startsWith(prefixo))
    .sort();
  return nomes.length ? join(pasta, nomes.at(-1)) : null;
}

// ---------------------------------------------------------------------------
// Etapas
// ---------------------------------------------------------------------------

/**
 * Cada etapa: id, fase, titulo, `escreve` (o que muda), `manual` (o script so
 * orienta e valida), e `rodar(pasta, log)` que devolve { ok, detalhe, evidencias }.
 */
const ETAPAS = [
  {
    id: "preparar",
    fase: "A",
    titulo: "Toolchain fixado, arvore limpa, dependencias e hook de pre-push",
    escreve: "instala dependencias e configura core.hooksPath neste clone",
    async rodar(_pasta, log) {
      const problemas = [];
      if (process.version !== TOOLCHAIN.node) {
        problemas.push(`Node ${process.version} != ${TOOLCHAIN.node}`);
      }
      const pnpm = executar(log, "pnpm", ["-v"], { silencioso: true });
      if (pnpm.stdout.trim() !== TOOLCHAIN.pnpm) {
        problemas.push(`pnpm ${pnpm.stdout.trim()} != ${TOOLCHAIN.pnpm}`);
      }
      const status = spawnSync("git", ["status", "--porcelain"], {
        cwd: REPO,
        encoding: "utf8",
      }).stdout.trim();
      if (status) problemas.push("arvore com mudancas: rode num clone limpo");
      const docker = executar(
        log,
        "docker",
        ["version", "--format", "{{.Server.Version}}"],
        {
          silencioso: true,
        },
      );
      if (docker.status !== 0) {
        problemas.push(
          "Docker nao responde (o gate e o backup:check precisam dele)",
        );
      }
      if (problemas.length) return { ok: false, detalhe: problemas };
      for (const [comando, args] of [
        ["pnpm", ["install", "--frozen-lockfile"]],
        ["pnpm", ["build:packages"]],
        ["pnpm", ["hooks:install"]],
      ]) {
        if (executar(log, comando, args).status !== 0) {
          return {
            ok: false,
            detalhe: [`falhou: ${comando} ${args.join(" ")}`],
          };
        }
      }
      return {
        ok: true,
        detalhe: [
          `HEAD ${headAtual()} (${branchAtual()})`,
          `Docker ${docker.stdout.trim()}`,
        ],
      };
    },
  },
  {
    id: "gate",
    fase: "A",
    titulo:
      "Gate 53/53 + seguranca local, atestado no commit exato (pnpm gate:attest)",
    escreve:
      "com --commitar-atestacao, commita a atestacao PASS em docs/releases/evidence/gate/",
    async rodar(_pasta, log) {
      exigirAmbiente(["TEST_DATABASE_URL", "REDIS_URL"]);
      const args = ["gate:attest"];
      if (process.argv.includes("--commitar-atestacao"))
        args.push("--", "--commit");
      // No Windows o actionlint nativo congela na etapa 11 e o gate nao tem
      // prazo para ela. O proprio check-workflow-lint.mjs oferece a saida: as
      // mesmas ferramentas, nas mesmas versoes, dentro do Docker.
      const env =
        process.platform === "win32" && !process.env.WORKFLOW_LINT_DOCKER
          ? { WORKFLOW_LINT_DOCKER: "1" }
          : {};
      const resultado = executar(log, "pnpm", args, { env });
      return {
        ok: resultado.status === 0,
        detalhe: [
          resultado.status === 0
            ? "atestacao PASS gravada (docs/releases/evidence/gate/)"
            : "FAIL: a atestacao e o log ficam em artifacts/gate-attest/<sha>/ — mande os dois",
        ],
      };
    },
  },
  {
    id: "navegador",
    fase: "A",
    titulo:
      "Matriz de navegador no container Linux do CI (painel claro e escuro), so VERIFICA baselines",
    async rodar(_pasta, log) {
      // O gate required avisa: "Layout exige a matriz de navegador no container
      // Linux". As baselines visuais foram gravadas na imagem
      // scripts/Dockerfile.browser-gate; rodar fora dela compara fontes e
      // geometria de outro sistema. Esta etapa NUNCA passa --update-baseline.
      const imagem = "mawall-gate:latest";
      // O CI faz este build num checkout limpo. Nesta maquina, um
      // `apps/web/.env.local` de desenvolvimento (VITE_API_URL em localhost)
      // entra no bundle e, dentro do container, toda tela cai no login com
      // conexao recusada. No Vite a variavel do processo vence o arquivo .env,
      // e vazio e o valor que os perfis de release usam para "a propria origem".
      const buildLimpo = Object.fromEntries(
        WEB_PUBLIC_CONFIG_KEYS.map((chave) => [chave, ""]),
      );
      const passos = [
        [
          "pnpm",
          ["--filter", "@restaurant-os/web", "build"],
          { env: buildLimpo },
        ],
        [
          "docker",
          [
            "build",
            "--tag",
            imagem,
            "--file",
            "scripts/Dockerfile.browser-gate",
            ".",
          ],
        ],
      ];
      for (const [comando, args, opcoes] of passos) {
        if (executar(log, comando, args, opcoes).status !== 0) {
          return { ok: false, detalhe: [`falhou: ${comando} ${args[0]}`] };
        }
      }
      const resultados = [];
      for (const extra of [[], ["--theme=dark"]]) {
        const r = executar(log, "docker", [
          "run",
          "--rm",
          "--volume",
          `${ROOT}:/repo`,
          "--workdir",
          "/repo",
          imagem,
          "node",
          "scripts/check-web-browser-quality.mjs",
          ...extra,
        ]);
        resultados.push(`painel ${extra[0] ?? "claro"}: saida ${r.status}`);
      }
      return {
        ok: resultados.every((linha) => linha.endsWith("saida 0")),
        detalhe: [
          ...resultados,
          "o cardapio: pnpm check:menu:browser (Chromium local) — as frentes ja rodaram os estados de mensagem",
        ],
      };
    },
  },
  {
    id: "producao-identidade",
    fase: "B",
    prova: { id: "identidade-api", kind: "api-identity" },
    titulo:
      "CHECK-PROD-API-IDENTITY: a API serve o SHA, o head e o fingerprint de PRODUCAO",
    async rodar(pasta) {
      exigirAmbiente(["METRICS_TOKEN"]);
      const origem = process.env.API_ORIGIN ?? PRODUCAO.apiOrigin;
      const { status, corpo } = await getJson(
        `${origem}/api/health/version`,
        process.env.METRICS_TOKEN,
      );
      const resumo = corpo
        ? {
            commit: corpo.commit,
            migrationHead: corpo.migrationHead,
            schemaFingerprint: corpo.schemaFingerprint,
          }
        : null;
      const leitura = { lidoEm: agora(), status, ...resumo };
      writeFileSync(
        join(pasta, "api-health-version.json"),
        `${JSON.stringify(leitura, null, 2)}\n`,
      );
      const problemas =
        status === 200 ? validarIdentidadeApi(corpo) : [`HTTP ${status}`];
      return {
        ok: problemas.length === 0,
        detalhe: problemas.length ? problemas : [JSON.stringify(resumo)],
        payload: leitura,
        observadoEm: leitura.lidoEm,
      };
    },
  },
  {
    id: "producao-migrations",
    fase: "B",
    prova: { id: "ledger-migrations", kind: "migration-ledger" },
    titulo:
      "CHECK-PROD-LEDGER: o banco de producao aplicou todas as migrations de PRODUCAO",
    async rodar(pasta, log) {
      const sqlAplicadas =
        "SELECT count(*) || '|' || max(migration_name) FROM \"_prisma_migrations\" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL;";
      // falhadas sem resolucao | nomes sem aplicacao | revertidas (historico)
      const sqlPendentes =
        "SELECT count(*) FILTER (WHERE finished_at IS NULL AND rolled_back_at IS NULL) || '|' || (count(DISTINCT migration_name) - count(DISTINCT migration_name) FILTER (WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL)) || '|' || count(*) FILTER (WHERE rolled_back_at IS NOT NULL) FROM \"_prisma_migrations\";";
      const separar = (texto) => texto.split("|").map((parte) => parte.trim());
      let leitura;
      if (process.env.PROD_DATABASE_URL) {
        // A URL vai so pelo ambiente do processo filho: `executar` grava a
        // linha de comando no terminal e no log, e ela tem a senha do banco.
        const env = ambientePsql(process.env.PROD_DATABASE_URL);
        const temPsqlLocal =
          spawnSync("psql", ["--version"], { encoding: "utf8" }).status === 0;
        const consultar = (sql) => {
          const { comando, args } = comandoPsql(
            sql,
            Object.keys(env),
            temPsqlLocal,
          );
          return executar(log, comando, args, { env, silencioso: true });
        };
        const a = consultar(sqlAplicadas);
        const p = consultar(sqlPendentes);
        if (a.status !== 0 || p.status !== 0) {
          return { ok: false, detalhe: ["psql falhou; veja o log da etapa"] };
        }
        const [aplicadas, head] = separar(a.stdout);
        const [pendentes, semAplicacao, revertidasHistoricas] = separar(
          p.stdout,
        );
        leitura = {
          aplicadas,
          head,
          pendentes,
          semAplicacao,
          revertidasHistoricas,
          via: temPsqlLocal
            ? "psql read-only"
            : `psql read-only (imagem ${IMAGEM_PSQL})`,
        };
      } else {
        console.log(
          "\nSem PROD_DATABASE_URL: abra `railway connect Postgres` em outro terminal e rode:\n",
        );
        console.log(`  ${sqlAplicadas}\n  ${sqlPendentes}\n`);
        const [aplicadas, head] = separar(
          await perguntar("Cole a saida da 1a consulta (ex.: 298|2026...): "),
        );
        const [pendentes, semAplicacao, revertidasHistoricas] = separar(
          await perguntar("Cole a saida da 2a consulta (ex.: 0|0|2): "),
        );
        leitura = {
          aplicadas,
          head,
          pendentes,
          semAplicacao,
          revertidasHistoricas,
          via: "railway connect (digitado)",
        };
      }
      leitura = { lidoEm: agora(), ...leitura };
      writeFileSync(
        join(pasta, "prisma-migrations-producao.json"),
        `${JSON.stringify(leitura, null, 2)}\n`,
      );
      const problemas = validarLedgerMigrations(leitura);
      return {
        ok: problemas.length === 0,
        detalhe: problemas.length
          ? [
              ...problemas,
              "PARE: a base e o alvo de rollback nao descrevem a producao",
            ]
          : [
              `${leitura.aplicadas} aplicadas, head ${leitura.head}, 0 falhadas, 0 sem aplicacao (${leitura.revertidasHistoricas} revertida(s) no historico)`,
            ],
        payload: leitura,
        observadoEm: leitura.lidoEm,
      };
    },
  },
  {
    id: "estornos-leitura",
    fase: "B",
    prova: { id: "estornos-disposicao", kind: "refund-disposition-closed" },
    titulo:
      "Estornos mortos: leitura e classificacao (so GET no Mercado Pago, nada gravado)",
    async rodar(pasta, log) {
      exigirAmbiente([
        "DATABASE_URL",
        "SECRETS_MASTER_KEY",
        "SECRETS_MASTER_KEY_VERSION",
      ]);
      const saida = join(pasta, "disposicao.json");
      const r = executar(log, "pnpm", [
        "--filter",
        "api",
        "refunds:dead-letter-disposition",
        `--output=${saida}`,
      ]);
      if (!existsSync(saida))
        return { ok: false, detalhe: [`sem relatorio (saida ${r.status})`] };
      const resumo = resumirDisposicao(JSON.parse(readFileSync(saida, "utf8")));
      const lidoEm = agora();
      writeFileSync(
        join(pasta, "resumo.json"),
        `${JSON.stringify(resumo, null, 2)}\n`,
      );
      return {
        ok: true,
        payload: { lidoEm, resumo },
        observadoEm: lidoEm,
        detalhe: [
          `total ${resumo.total}; por classe ${JSON.stringify(resumo.porClasse)}`,
          `conciliaveis pela prova do PSP: ${resumo.conciliaveisPeloPsp.length}`,
          `encerraveis pela sua declaracao: ${resumo.encerraveisPorDeclaracao.length}`,
          `exigem decisao: ${resumo.exigemDecisao.length}`,
        ],
      };
    },
  },
  {
    id: "estornos-pix-real",
    fase: "B",
    prova: { id: "pix-estorno-real", kind: "pix-refund-confirmed" },
    titulo:
      "Pix real 180817615060: confirmar que a devolucao saiu UMA vez (so leitura)",
    async rodar(pasta, log) {
      exigirAmbiente([
        "DATABASE_URL",
        "SECRETS_MASTER_KEY",
        "SECRETS_MASTER_KEY_VERSION",
      ]);
      const saida = join(
        pasta,
        `verificacao-pix-${PRODUCAO.pixRealPaymentId}.json`,
      );
      executar(log, "pnpm", [
        "--filter",
        "api",
        "refunds:dead-letter-disposition",
        `--verify-payment=${PRODUCAO.pixRealPaymentId}`,
        `--output=${saida}`,
      ]);
      if (!existsSync(saida)) return { ok: false, detalhe: ["sem relatorio"] };
      const relatorio = JSON.parse(readFileSync(saida, "utf8"));
      const verdict = relatorio.verdict ?? relatorio.result?.verdict;
      const aceitos = [
        "CONFIRMED_REFUNDED_ONCE",
        "PSP_REFUNDED_RECORDED_OUTSIDE_INTENT",
      ];
      const lidoEm = agora();
      return {
        ok: aceitos.includes(verdict),
        detalhe: [`veredito ${verdict} (ver tabela no runbook de estornos)`],
        payload: { lidoEm, paymentId: PRODUCAO.pixRealPaymentId, verdict },
        observadoEm: lidoEm,
      };
    },
  },
  {
    id: "super-admin",
    fase: "B",
    prova: { id: "super-admin-seguro", kind: "super-admin-safe" },
    titulo:
      "Super-admin de producao: senha que nao e de semente e MFA ativo (so leitura)",
    async rodar(pasta, log) {
      // Decisao do dono de 11/10/2026: `admin@demo.com` fica como super-admin
      // (docs/releases/super-admin-decisao-do-dono-2026-10-11.md). O que
      // precisa ser verdade e que a conta e dele de verdade: senha propria e
      // segundo fator. Sessao do banco somente leitura; nada e impresso alem
      // do veredito.
      exigirAmbiente(["DATABASE_URL", "SUPER_ADMIN_EMAILS"]);
      const r = executar(
        log,
        "node",
        ["scripts/check-super-admin-production-state.mjs"],
        { cwd: join(ROOT, "services", "api"), silencioso: true },
      );
      const inicio = r.stdout.indexOf("{");
      let veredito = null;
      try {
        veredito = JSON.parse(r.stdout.slice(inicio));
      } catch {
        veredito = null;
      }
      writeFileSync(
        join(pasta, "super-admin.json"),
        `${JSON.stringify(veredito, null, 2)}\n`,
      );
      const problemas = (veredito?.contas ?? []).flatMap((conta) =>
        conta.problemas.map((problema) => `${conta.email}: ${problema}`),
      );
      return {
        ok: r.status === 0 && veredito?.veredito === "SEGURO",
        detalhe: veredito
          ? problemas.length
            ? [
                ...problemas,
                "SENHA_DE_SEMENTE: troque a senha AGORA; SEM_MFA: ative o segundo fator no perfil",
              ]
            : ["SEGURO: senha propria e MFA ativo"]
          : ["saida ilegivel; veja o log da etapa"],
        payload: veredito ? { lidoEm: agora(), ...veredito } : null,
        observadoEm: agora(),
      };
    },
  },
  {
    id: "estornos-conciliar-psp",
    fase: "C",
    titulo:
      "Conciliar os estornos que o PSP provou (NEVER_CHARGED / ALREADY_REFUNDED_AT_PSP)",
    escreve:
      "grava a conciliacao auditada no banco de producao (nenhum dinheiro se move)",
    async rodar(pasta, log) {
      exigirAmbiente([
        "DATABASE_URL",
        "SECRETS_MASTER_KEY",
        "SECRETS_MASTER_KEY_VERSION",
      ]);
      const leitura = ultimoResumo("estornos-leitura");
      if (!leitura)
        return { ok: false, detalhe: ["rode antes --etapa=estornos-leitura"] };
      const ids = leitura.conciliaveisPeloPsp;
      if (!ids.length)
        return { ok: true, detalhe: ["nada conciliavel pelo PSP"] };
      const ator = opcao("ator");
      if (!ator) return { ok: false, detalhe: ['passe --ator="<seu nome>"'] };
      const banco = nomeDoBanco(process.env.DATABASE_URL);
      const ok = await confirmar(
        `Vai conciliar ${ids.length} estorno(s) no banco "${banco}" sem mover dinheiro:\n  ${ids.join("\n  ")}`,
        "CONCILIAR",
      );
      if (!ok) return { ok: false, detalhe: ["cancelado por voce"] };
      const saida = join(pasta, "conciliacao.json");
      const r = executar(log, "pnpm", [
        "--filter",
        "api",
        "refunds:dead-letter-disposition",
        "--apply",
        `--output=${saida}`,
        `--intent=${ids.join(",")}`,
        `--actor=${ator}`,
        `--reason=Disposicao conferida no PSP em ${agora().slice(0, 10)}`,
        `--confirm-db=${banco}`,
      ]);
      return {
        ok: r.status === 0,
        detalhe: [`saida ${r.status}; relatorio ${saida}`],
      };
    },
  },
  {
    id: "estornos-declaracao",
    fase: "C",
    titulo:
      "Encerrar os 6 cartoes sem credencial pela SUA declaracao (OWNER_ATTESTED_NO_CHARGE)",
    escreve:
      "grava o encerramento auditado (sha256 da declaracao) no banco de producao; nada vai ao PSP",
    async rodar(pasta, log) {
      exigirAmbiente([
        "DATABASE_URL",
        "SECRETS_MASTER_KEY",
        "SECRETS_MASTER_KEY_VERSION",
      ]);
      const arquivo = opcao("declaracao");
      const ator = opcao("ator");
      if (!arquivo || !ator) {
        return {
          ok: false,
          detalhe: [
            'passe --declaracao=<arquivo.txt> --ator="<seu nome>"',
            "modelo da declaracao: docs/runbooks/refund-dead-letter-disposition.md (secao OWNER_ATTESTED_NO_CHARGE)",
          ],
        };
      }
      const leitura = ultimoResumo("estornos-leitura");
      if (!leitura)
        return { ok: false, detalhe: ["rode antes --etapa=estornos-leitura"] };
      const ids = leitura.encerraveisPorDeclaracao;
      if (!ids.length)
        return {
          ok: true,
          detalhe: ["nenhum estorno encerravel por declaracao"],
        };
      const ausentes = idsAusentesNaDeclaracao(
        readFileSync(arquivo, "utf8"),
        ids,
      );
      if (ausentes.length) {
        return {
          ok: false,
          detalhe: ["a declaracao nao cita estes ids completos:", ...ausentes],
        };
      }
      const previa = join(pasta, "previa.json");
      const previaFeita = executar(log, "pnpm", [
        "--filter",
        "api",
        "refunds:dead-letter-disposition",
        `--owner-statement-file=${resolve(arquivo)}`,
        `--output=${previa}`,
      ]);
      // Sem previa nao ha o que confirmar: em 11/10/2026 a previa reprovou
      // (caminho com espaco) e a etapa perguntou ENCERRAR assim mesmo.
      if (previaFeita.status !== 0 || !existsSync(previa)) {
        return {
          ok: false,
          detalhe: [
            `a previa falhou (saida ${previaFeita.status}); nada foi perguntado nem gravado`,
          ],
        };
      }
      const banco = nomeDoBanco(process.env.DATABASE_URL);
      const ok = await confirmar(
        `Previa gravada em ${previa}. Encerrar ${ids.length} estorno(s) no banco "${banco}" pela sua declaracao?`,
        "ENCERRAR",
      );
      if (!ok) return { ok: false, detalhe: ["cancelado por voce"] };
      const saida = join(pasta, "declaracao-aplicada.json");
      const r = executar(log, "pnpm", [
        "--filter",
        "api",
        "refunds:dead-letter-disposition",
        "--apply",
        `--owner-statement-file=${resolve(arquivo)}`,
        `--intent=${ids.join(",")}`,
        `--actor=${ator}`,
        `--reason=Declaracao do titular de ${agora().slice(0, 10)}`,
        `--confirm-db=${banco}`,
        `--output=${saida}`,
      ]);
      return {
        ok: r.status === 0,
        detalhe: [
          `saida ${r.status}; guarde a declaracao EXATAMENTE como usada (o sha256 confere byte a byte)`,
        ],
      };
    },
  },
  {
    id: "backups-manifestos",
    fase: "B",
    prova: { id: "backups-tres-naturais", kind: "backups-three" },
    titulo: `Tres backups diarios naturais no schema ${PRODUCAO.migrationCount} (manifestos e head, so leitura)`,
    async rodar(_pasta, log) {
      const evid = join(ROOT, "docs", "releases", "evidence");
      const antes = ultimoArquivo(evid, "recovery-backups-readonly-");
      const r = executar(log, "node", [
        "scripts/verify-recovery-backups-readonly.mjs",
      ]);
      const depois = ultimoArquivo(evid, "recovery-backups-readonly-");
      if (!depois || depois === antes)
        return {
          ok: false,
          detalhe: [`sem evidencia nova (saida ${r.status})`],
        };
      const e = JSON.parse(readFileSync(depois, "utf8"));
      const backups = e.backups ?? [];
      const problemas = [];
      if (e.status !== "VERIFIED_THREE_MANIFESTS_AND_HEAD_ONLY")
        problemas.push(`status ${e.status}`);
      for (const b of backups) {
        if (
          b.migrationHead !== PRODUCAO.migrationHead ||
          Number(b.migrationCountDeclared) !== PRODUCAO.migrationCount
        ) {
          problemas.push(
            `backup ${b.backupId}: head ${b.migrationHead} / ${b.migrationCountDeclared}`,
          );
        }
      }
      if (
        new Set(
          backups.map((b) =>
            String(b.backupStartedAt ?? b.createdAt ?? b.backupId).slice(0, 10),
          ),
        ).size < 3
      ) {
        problemas.push(
          `menos de tres dias distintos — espere o cron de mais dias no schema ${PRODUCAO.migrationCount}`,
        );
      }
      return {
        ok: problemas.length === 0,
        detalhe: problemas.length
          ? problemas
          : [`evidencia ${depois} (commite-a)`],
        payload: e,
        observadoEm: e.finishedAt,
      };
    },
  },
  {
    id: "backups-check",
    fase: "B",
    prova: { id: "backup-verify", kind: "backup-verify" },
    titulo:
      "backup:check --latest daily com a credencial de LEITURA do watchdog (imagem Docker)",
    async rodar(pasta, log) {
      const envFile = join(pasta, "check.env");
      // A saida do `railway variables` tem credenciais: NUNCA passa pelo log
      // nem pelo terminal; vai direto para um env-file 0600 que e zerado no fim.
      appendFileSync(
        log,
        "$ railway variables --service db-backup-watchdog --environment <production> --project <release> --kv (saida nao registrada)\n",
      );
      // Projeto e ambiente explicitos: o `railway link` desta pasta pode estar
      // em outro ambiente (homologacao), e ai o comando leria as variaveis
      // erradas ou nenhuma, sem avisar.
      const vars = spawnSync(
        "railway",
        [
          "variables",
          "--service",
          "db-backup-watchdog",
          "--environment",
          RAILWAY_PRODUCTION_ENVIRONMENT_ID,
          "--project",
          RAILWAY_RELEASE_PROJECT_ID,
          "--kv",
        ],
        {
          cwd: ROOT,
          encoding: "utf8",
          shell: process.platform === "win32",
        },
      );
      if (vars.status !== 0)
        return {
          ok: false,
          detalhe: ["railway variables falhou (railway login?)"],
        };
      const permitidas =
        /^(BACKUP_ENVIRONMENT|BACKUP_PREFIX|R2_ENDPOINT|R2_BUCKET|R2_REGION|R2_ACCESS_KEY_ID|R2_SECRET_ACCESS_KEY)=/;
      writeFileSync(
        envFile,
        vars.stdout
          .split(/\r?\n/)
          .filter((linha) => permitidas.test(linha))
          .join("\n"),
        { mode: 0o600 },
      );
      try {
        const passos = [
          [
            "docker",
            [
              "build",
              "-t",
              "mawall-db-backup:drill",
              "-f",
              "deploy/railway/db-backup/Dockerfile",
              ".",
            ],
          ],
          ["docker", ["volume", "create", "mawall_check_work"]],
          [
            "docker",
            [
              "run",
              "--rm",
              "--user",
              "0:0",
              "--entrypoint",
              "/bin/sh",
              "-v",
              "mawall_check_work:/work",
              "mawall-db-backup:drill",
              "-c",
              "install -d -o 10001 -g 10001 -m 0700 /work/evidencias",
            ],
          ],
          [
            "docker",
            [
              "run",
              "--rm",
              "--env-file",
              envFile,
              "-v",
              "mawall_check_work:/work",
              "mawall-db-backup:drill",
              "verify",
              "--latest",
              "daily",
              "--report",
              "/work/evidencias/backup-check-latest-daily.json",
            ],
          ],
        ];
        for (const [comando, args] of passos) {
          if (executar(log, comando, args).status !== 0) {
            return {
              ok: false,
              detalhe: [`falhou: ${comando} ${args.slice(0, 3).join(" ")}`],
            };
          }
        }
        const copia = join(pasta, "backup-check-latest-daily.json");
        const leitura = spawnSync(
          "docker",
          [
            "run",
            "--rm",
            "-v",
            "mawall_check_work:/work",
            "--entrypoint",
            "cat",
            "mawall-db-backup:drill",
            "/work/evidencias/backup-check-latest-daily.json",
          ],
          { encoding: "utf8" },
        );
        writeFileSync(copia, leitura.stdout);
        const relatorio = JSON.parse(leitura.stdout);
        const problemas = [];
        if (relatorio.status !== "VERIFIED")
          problemas.push(`status ${relatorio.status}`);
        if (
          !String(JSON.stringify(relatorio.migration ?? "")).includes(
            PRODUCAO.migrationHead,
          )
        ) {
          problemas.push(
            `migration do backup nao e o head ${PRODUCAO.migrationHead}`,
          );
        }
        if (Number(relatorio.ageHours) > 30)
          problemas.push(`ageHours ${relatorio.ageHours} > 30`);
        return {
          ok: problemas.length === 0,
          detalhe: problemas.length
            ? problemas
            : [
                `VERIFIED; copie ${copia} para docs/releases/evidence/backup-verify-production-<AAAA-MM-DD>.json`,
              ],
          payload: relatorio,
          observadoEm: relatorio.finishedAt,
        };
      } finally {
        writeFileSync(envFile, "");
        spawnSync("docker", ["volume", "rm", "mawall_check_work"]);
      }
    },
  },
  {
    id: "backups-restore",
    fase: "B",
    manual: true,
    prova: { id: "restore-producao", kind: "restore" },
    titulo: `Restore de um dos tres backups no schema ${PRODUCAO.migrationCount} (docs/runbooks/backup-r2.md, caminho padrao)`,
    async rodar() {
      const relatorio = opcao("relatorio");
      if (!relatorio) {
        return {
          ok: false,
          detalhe: [
            "1) siga docs/runbooks/blk-backup-001-fechamento.md §3 (anote a hora de inicio)",
            "2) rode de novo com --relatorio=<mawall-restore-<backupId>.json>",
          ],
        };
      }
      const r = JSON.parse(readFileSync(relatorio, "utf8"));
      const problemas = [];
      if (r.status !== "VERIFIED") problemas.push(`status ${r.status}`);
      if (r.environment !== "production")
        problemas.push(`environment ${r.environment}`);
      if (r.migration !== PRODUCAO.migrationHead)
        problemas.push(`migration ${r.migration}`);
      for (const campo of [
        "migrationsMatch",
        "sentinelsMatch",
        "financialFingerprintMatch",
      ]) {
        if (r[campo] !== true) problemas.push(`${campo} ${r[campo]}`);
      }
      return {
        ok: problemas.length === 0,
        detalhe: problemas.length
          ? problemas
          : [
              `VERIFIED; rpoHours ${r.rpoHours}, rtoSeconds ${r.rtoSeconds}`,
              `guarde os bytes em docs/releases/evidence/restore-schema${PRODUCAO.migrationCount}-production-<AAAA-MM-DD>.json e rode pnpm db:drill:audit`,
            ],
        payload: r,
        observadoEm: r.finishedAt,
      };
    },
  },
  {
    id: "volume-copia",
    fase: "B",
    // Fora do `--fase=B`: depende do servico temporario que o dono monta na
    // Railway, e roda uma vez, por `--etapa=volume-copia`.
    manual: true,
    titulo:
      "Copia cifrada do volume desanexado postgres-volume-gYAq, fora da Railway (decisao do dono de 11/10: copia e apagar)",
    escreve:
      "grava a copia cifrada FORA do repositorio (--destino, padrao ~/mawall-copias); com --registrar, o recibo sem segredo em docs/releases/evidence/ (commit seu). Nao apaga nada.",
    async rodar(pasta, log) {
      // Pre-requisitos (passos 1 a 4 em docs/runbooks/railway-inventory.md,
      // "Volume desanexado"): servico temporario com o volume montado, senha
      // trocada pelo `railway ssh`, TCP Proxy ligado e a URL dele no
      // ambiente deste terminal (nunca no chat).
      exigirAmbiente(["VOLUME_COPIA_DATABASE_URL"]);
      const destinatario = (opcao("destinatario") ?? "").trim();
      if (!destinatarioValido(destinatario)) {
        return {
          ok: false,
          detalhe: [
            "informe --destinatario=age1... (age-keygen) ou a sua chave publica ssh-ed25519",
          ],
        };
      }
      const destino = resolve(
        opcao("destino") ?? join(homedir(), "mawall-copias"),
      );
      if (!destinoForaDoRepositorio(destino, REPO)) {
        return {
          ok: false,
          detalhe: [
            `${destino} esta dentro do repositorio: a copia cifrada fica FORA dele`,
          ],
        };
      }
      if (spawnSync("age", ["--version"], { encoding: "utf8" }).status !== 0) {
        return {
          ok: false,
          detalhe: [
            "instale o age (https://age-encryption.org) e rode de novo",
          ],
        };
      }
      const url = process.env.VOLUME_COPIA_DATABASE_URL;
      const versao = consultaSomenteLeitura(
        log,
        url,
      )("SHOW server_version_num;");
      const dumpall = escolherDumpall({
        servidorNum: versao.stdout.trim(),
        versaoLocal: spawnSync("pg_dumpall", ["--version"], {
          encoding: "utf8",
        }).stdout,
      });
      if (versao.status !== 0 || !dumpall) {
        return {
          ok: false,
          detalhe: [
            "nao conectou no Postgres temporario (TCP Proxy ligado? senha trocada?); veja o log",
          ],
        };
      }
      mkdirSync(destino, { recursive: true });
      const arquivo = join(
        destino,
        `${VOLUME_DESANEXADO.nome}-${carimboCompacto(agora())}.sql.gz.age`,
      );
      const ok = await confirmar(
        `Vai ler o volume ${VOLUME_DESANEXADO.nome} pelo Postgres ${dumpall.servidor} temporario (sessao somente leitura) e gravar ${arquivo}, cifrado para ${destinatario.slice(0, 24)}...`,
        "COPIAR",
      );
      if (!ok) return { ok: false, detalhe: ["cancelado por voce"] };
      const copia = await copiarVolumeCifrado({
        log,
        url,
        dumpall,
        destinatario,
        arquivo,
      });
      const recibo = {
        volumeId: VOLUME_DESANEXADO.id,
        volumeNome: VOLUME_DESANEXADO.nome,
        feitoEm: agora(),
        servidorPostgres: dumpall.servidor,
        dumpall: dumpall.imagem ?? "pg_dumpall local",
        dump: copia.dump,
        cifrado: {
          codigoDeSaida: copia.cifrado.codigoDeSaida,
          arquivo: basename(arquivo),
          destinatario,
          ...(existsSync(arquivo)
            ? {
                cabecalho: primeiraLinhaDoArquivo(arquivo),
                ...(await sha256DoArquivo(arquivo)),
              }
            : { cabecalho: null, sha256: null, bytes: 0 }),
        },
      };
      const identidade = opcao("identidade");
      if (identidade && existsSync(arquivo)) {
        const conferencia = await conferirComIdentidade({
          log,
          arquivo,
          identidade,
        });
        recibo.conferencia = {
          bytes: conferencia.bytes,
          rodape: conferencia.rodape,
          codigoDeSaida: conferencia.codigoDeSaida,
        };
      }
      const problemas = validarReciboDaCopia(recibo);
      if (problemas.length > 0 && existsSync(arquivo)) {
        rmSync(arquivo);
        recibo.cifrado.arquivo = null;
      }
      writeFileSync(
        join(pasta, "volume-copia.json"),
        `${JSON.stringify(recibo, null, 2)}\n`,
      );
      if (problemas.length === 0 && process.argv.includes("--registrar")) {
        const caminho = join(
          ROOT,
          "docs",
          "releases",
          "evidence",
          `${PREFIXO_DO_RECIBO_DA_COPIA}${carimboCompacto(recibo.feitoEm)}.json`,
        );
        writeFileSync(caminho, `${JSON.stringify(recibo, null, 2)}\n`);
      }
      return {
        ok: problemas.length === 0,
        detalhe: problemas.length
          ? [
              ...problemas,
              "a copia incompleta foi apagada; nada mudou na Railway",
            ]
          : [
              `copia cifrada em ${arquivo} (${recibo.cifrado.bytes} bytes, sha256 ${recibo.cifrado.sha256.slice(0, 16)}...; ${recibo.dump.bancos} banco(s))`,
              recibo.conferencia
                ? "conferida: decifrou com a sua identidade e devolveu o mesmo dump"
                : "dica: rode de novo com --identidade=<arquivo da chave> para conferir que voce consegue decifrar",
              "guarde a copia num segundo lugar fora da Railway; depois apague o servico temporario e o volume no painel e rode --etapa=volume-desanexado --apagado",
            ],
      };
    },
  },
  {
    id: "volume-desanexado",
    fase: "B",
    manual: true,
    titulo:
      "Apagar o volume desanexado postgres-volume-gYAq no painel, depois da copia cifrada (decisao do dono de 11/10)",
    async rodar() {
      // Decisao do dono de 11/10/2026: "Copia e apagar". Apagar e manual (no
      // painel da Railway); este passo confere que a copia existe ANTES e
      // diz o que provar DEPOIS.
      const pasta = join(ROOT, "docs", "releases", "evidence");
      const recibos = existsSync(pasta)
        ? readdirSync(pasta)
            .filter((nome) => nome.startsWith(PREFIXO_DO_RECIBO_DA_COPIA))
            .sort()
        : [];
      const ultimo = recibos.at(-1);
      if (!ultimo) {
        return {
          ok: false,
          detalhe: [
            "ainda nao ha recibo da copia cifrada: rode --etapa=volume-copia --destinatario=... --registrar (passos em docs/runbooks/railway-inventory.md, Volume desanexado)",
          ],
        };
      }
      const problemas = validarReciboDaCopia(
        JSON.parse(readFileSync(join(pasta, ultimo), "utf8")),
      );
      if (problemas.length > 0) {
        return { ok: false, detalhe: [`recibo ${ultimo}:`, ...problemas] };
      }
      if (!process.argv.includes("--apagado")) {
        return {
          ok: false,
          detalhe: [
            `copia conferida (${ultimo}). Agora, no painel da Railway: apague o servico temporario e o volume ${VOLUME_DESANEXADO.nome} (${VOLUME_DESANEXADO.id})`,
            "depois rode de novo com --apagado",
          ],
        };
      }
      return {
        ok: true,
        detalhe: [
          `copia ${ultimo} e volume apagado por voce`,
          "prova: --etapa=inventario SEM --volume-retido; se o volume ainda existir, a captura recusa com RAILWAY_INVENTORY_PROJECTION_INVALID",
        ],
      };
    },
  },
  {
    id: "inventario",
    fase: "B",
    titulo:
      "Inventario autenticado da frota ANTES de promover, e manifesto religado",
    escreve:
      "regrava docs/releases/rel-00-railway-inventory-2026-08-20.json e o manifesto (commit seu)",
    async rodar(pasta, log) {
      const volume = opcao("volume-retido");
      const recusa = recusaDoVolumeRetido(volume);
      if (recusa) return { ok: false, detalhe: recusa };
      const ok = await confirmar(
        "Vai capturar o inventario (le a Railway, imprime so nomes) e regravar o inventario versionado e o manifesto.",
        "CAPTURAR",
      );
      if (!ok) return { ok: false, detalhe: ["cancelado por voce"] };
      const args = [
        "release:railway-inventory",
        `--expected-deployment-sha=${PRODUCAO.sha}`,
        "--output=docs/releases/rel-00-railway-inventory-2026-08-20.json",
        "--replace-versioned",
      ];
      if (volume) args.push(`--retained-volume=${volume}`);
      if (executar(log, "pnpm", args).status !== 0)
        return { ok: false, detalhe: ["captura falhou"] };
      const dia = agora().slice(0, 10);
      writeFileSync(
        join(
          ROOT,
          "docs",
          "releases",
          "evidence",
          `railway-inventory-${PRODUCAO.sha.slice(0, 8)}-${dia}.json`,
        ),
        readFileSync(
          join(
            ROOT,
            "docs",
            "releases",
            "rel-00-railway-inventory-2026-08-20.json",
          ),
        ),
      );
      for (const sub of [["inventory-binding", "--write"], ["schema-actual"]]) {
        if (executar(log, "pnpm", ["release:manifest", ...sub]).status !== 0) {
          return {
            ok: false,
            detalhe: [`release:manifest ${sub.join(" ")} falhou`],
          };
        }
      }
      writeFileSync(
        join(pasta, "proximo-passo.txt"),
        "git add docs/releases && git commit; depois --etapa=program-truth e --etapa=preflight\n",
      );
      return {
        ok: true,
        detalhe: ["inventario e manifesto regravados: revise o diff e commite"],
      };
    },
  },
  {
    id: "program-truth",
    fase: "B",
    titulo: "Reprojetar o Program Truth no HEAD (a projecao de 29/09 venceu)",
    escreve: "regrava docs/program/ pela ferramenta do projeto (commit seu)",
    async rodar(_pasta, log) {
      const sha = headAtual();
      if (
        executar(log, "node", [
          "scripts/project-program-truth.mjs",
          `--sha=${sha}`,
        ]).status !== 0
      ) {
        return { ok: false, detalhe: ["projecao falhou"] };
      }
      const check = executar(log, "node", ["scripts/check-program-truth.mjs"]);
      return {
        ok: check.status === 0,
        detalhe: [`projetado em ${sha}; revise o diff e commite`],
      };
    },
  },
  {
    id: "preflight",
    fase: "B",
    titulo: "release:preflight e release:verify no candidato",
    async rodar(_pasta, log) {
      const sha = headAtual();
      const branch = branchAtual();
      const pre = executar(log, "pnpm", [
        "release:preflight",
        `--candidate-sha=${sha}`,
        `--candidate-branch=${branch}`,
      ]);
      const ver = executar(log, "pnpm", [
        "release:verify",
        `--candidate-sha=${sha}`,
        `--candidate-branch=${branch}`,
      ]);
      return {
        ok: pre.status === 0 && ver.status === 0,
        detalhe: [
          `preflight ${pre.status}, verify ${ver.status} (o log diz a fase onde parou)`,
        ],
      };
    },
  },
  {
    id: "liberacoes-previa",
    fase: "C",
    prova: { id: "conciliacao-d1", kind: "settlement-d1-preview" },
    titulo:
      "Conciliacao D+1: previa do relatorio de liberacoes (sem banco, sem rede)",
    async rodar(pasta, log) {
      const csv = opcao("csv");
      if (!csv)
        return {
          ok: false,
          detalhe: [
            "passe --csv=<relatorio de liberacoes .csv> (nao abra no Excel)",
          ],
        };
      const r = executar(
        log,
        "npx",
        ["tsx", "scripts/previa-relatorio-liberacoes.ts", resolve(csv)],
        {
          cwd: join(ROOT, "services", "api"),
        },
      );
      const inicio = r.stdout.indexOf("{");
      let previa = null;
      try {
        previa = JSON.parse(r.stdout.slice(inicio));
      } catch {
        previa = null;
      }
      writeFileSync(
        join(pasta, "previa.json"),
        `${JSON.stringify(previa, null, 2)}\n`,
      );
      const problemas = previa
        ? validarPreviaLiberacoes(previa)
        : ["saida da previa ilegivel; veja o log"];
      return {
        ok: problemas.length === 0,
        detalhe: problemas.length
          ? problemas
          : [
              "aceito; importe pelo painel (Configuracoes > Recebimento > Liberacoes) e anote o recibo — docs/runbooks/conciliacao-d1-mercadopago.md §4-§7",
            ],
        payload: { lidoEm: agora(), previa },
        observadoEm: agora(),
      };
    },
  },
  {
    id: "publicar",
    fase: "D",
    manual: true,
    titulo:
      "Publicar: merge da PR, ordem de deploy e flags dos workers na MESMA janela",
    async rodar() {
      return {
        ok: false,
        detalhe: [
          "0) Os commits da fase B (inventario, Program Truth) mudam a arvore: ateste de novo no HEAD final (--etapa=gate --commitar-atestacao) e confira com `pnpm gate:verify-attestation HEAD`.",
          "1) Merge da PR #422 SO com essa atestacao PASS e o preflight acima.",
          "2) Backups: deploy do db-backup-watchdog ANTES do mawall-backup (catalogo financeiro v2).",
          "3) Na mesma janela: PUBLIC_DELIVERY, PUBLIC_ADDRESS_MAP, PUBLIC_CARD_ONLINE, PUBLIC_PIX_ONLINE = true nos 4 workers (docs/runbooks/railway-inventory.md, 'Alinhar as capacidades').",
          "4) Depois rode --etapa=frota e confirme um ciclo NOVO do canario HEALTHY.",
        ],
      };
    },
  },
  {
    id: "frota",
    fase: "D",
    prova: { id: "frota", kind: "fleet" },
    titulo:
      "Frota coerente: /api/health/fleet sem capability-drift (depois de publicar)",
    async rodar(pasta) {
      exigirAmbiente(["METRICS_TOKEN"]);
      const origem = process.env.API_ORIGIN ?? PRODUCAO.apiOrigin;
      const { status, corpo } = await getJson(
        `${origem}/api/health/fleet`,
        process.env.METRICS_TOKEN,
      );
      // Membros so com identidade e modo do guarda: nada de configuracao.
      const leitura = {
        lidoEm: agora(),
        status,
        ok: corpo?.ok,
        capabilityDrift: corpo?.capabilityDrift,
        problems: corpo?.problems,
        members: (corpo?.members ?? []).map((membro) => ({
          component: membro.component,
          commit: membro.commit,
          migrationHead: membro.migrationHead,
          tenantGuardMode: membro.tenantGuardMode,
        })),
      };
      writeFileSync(
        join(pasta, "fleet.json"),
        `${JSON.stringify(leitura, null, 2)}\n`,
      );
      const problemas = corpo ? validarFrota(corpo) : [`HTTP ${status}`];
      return {
        ok: status === 200 && problemas.length === 0,
        detalhe: problemas.length ? problemas : ["frota coerente"],
        payload: leitura,
        observadoEm: leitura.lidoEm,
      };
    },
  },
  {
    id: "rollback-ensaio",
    fase: "E",
    manual: true,
    titulo:
      "Ensaio de rollback na Railway e RTO (janela de 30 min, baixo movimento)",
    async rodar() {
      return {
        ok: false,
        detalhe: [
          "siga docs/runbooks/blk-backup-001-fechamento.md §4 (ida e volta, dois terminais, release:smoke)",
          "a medida que vira prova: --etapa=rollback-medir --direcao=ida --sha=<alvo> ANTES de clicar Redeploy; depois --direcao=volta --sha=<producao> --registrar",
        ],
      };
    },
  },
  {
    id: "escopo-producao",
    fase: "B",
    prova: { id: "escopo-producao", kind: "scope-production" },
    titulo:
      "Producao dentro do escopo W1: capacidades resolvidas, flags por conta, grants do iFood e variaveis dos 5 servicos (so leitura)",
    async rodar(pasta, log) {
      exigirAmbiente(["METRICS_TOKEN", "PROD_DATABASE_URL"]);
      const escopo = JSON.parse(
        readFileSync(
          join(ROOT, "docs", "releases", "release-scope-w1.json"),
          "utf8",
        ),
      );
      const origem = process.env.API_ORIGIN ?? PRODUCAO.apiOrigin;
      const versao = await getJson(
        `${origem}/api/health/version`,
        process.env.METRICS_TOKEN,
      );
      const frota = await getJson(
        `${origem}/api/health/fleet`,
        process.env.METRICS_TOKEN,
      );
      // Banco: sessao somente leitura imposta pelo servidor, URL so no ambiente.
      const env = ambientePsql(process.env.PROD_DATABASE_URL);
      const temPsqlLocal =
        spawnSync("psql", ["--version"], { encoding: "utf8" }).status === 0;
      const consultar = (sql) => {
        const { comando, args } = comandoPsql(
          sql,
          Object.keys(env),
          temPsqlLocal,
        );
        return executar(log, comando, args, { env, silencioso: true });
      };
      const chavesPorConta = Object.keys(escopo.tenantFlags);
      const flags = consultar(
        'SELECT s.key::text || \'=\' || count(*) FILTER (WHERE s."afterEnabled") FROM (SELECT DISTINCT ON ("tenantId", key) "tenantId", key, "afterEnabled" FROM "TenantFeatureFlagEvent" ORDER BY "tenantId", key, revision DESC) s GROUP BY s.key;',
      );
      const grants = consultar(
        'SELECT count(*) FROM "IntegrationProductionGrant" WHERE "revokedAt" IS NULL AND "expiresAt" > now();',
      );
      if (flags.status !== 0 || grants.status !== 0) {
        return { ok: false, detalhe: ["psql falhou; veja o log da etapa"] };
      }
      // Railway: a saida do `--kv` tem segredos; so a allowlist sai daqui.
      const nomes = Object.keys(escopo.environmentFlags.flags);
      const ambiente = {};
      for (const servico of escopo.environmentFlags.services) {
        const nome = RAILWAY_RELEASE_SERVICE_DEFINITIONS[servico].railwayName;
        const kv = lerKvDoServico(log, nome);
        if (kv === null) {
          return {
            ok: false,
            detalhe: [`railway variables falhou em ${nome} (railway login?)`],
          };
        }
        ambiente[servico] = lerVariaveisPermitidas(kv, nomes);
      }
      const leitura = {
        lidoEm: agora(),
        version: {
          status: versao.status,
          commit: versao.corpo?.commit ?? null,
          featureFlags: versao.corpo?.featureFlags ?? null,
        },
        fleet: {
          status: frota.status,
          capabilityDrift: frota.corpo?.capabilityDrift ?? null,
        },
        tenantFlags: contarFlagsPorConta(flags.stdout, chavesPorConta),
        productionGrants: {
          IntegrationProductionGrant: Number(grants.stdout.trim()),
        },
        environment: ambiente,
      };
      writeFileSync(
        join(pasta, "escopo-producao.json"),
        `${JSON.stringify(leitura, null, 2)}\n`,
      );
      const problemas = scopeProductionReadingProblems(escopo, leitura, {
        productionSha: PRODUCAO.sha,
      });
      return {
        ok: problemas.length === 0,
        detalhe: problemas.length
          ? [
              ...problemas,
              "cada linha acima e uma capacidade fora do escopo W1 ligada, ou dentro dele desligada: decida (ver a decisao do escopo)",
            ]
          : ["producao dentro do escopo W1"],
        payload: leitura,
        observadoEm: leitura.lidoEm,
      };
    },
  },
  {
    id: "conta-cliente-senha",
    fase: "B",
    prova: { id: "conta-cliente-senha", kind: "customer-password-production" },
    titulo:
      "Conta do cliente por senha: entrada sem captcha recusada pela producao e senhas so em Argon2id (so leitura)",
    async rodar(pasta, log) {
      exigirAmbiente(["PROD_DATABASE_URL"]);
      const consultar = consultaSomenteLeitura(
        log,
        process.env.PROD_DATABASE_URL,
      );
      const { loja, problema } = lojaDaSonda("conta-cliente-senha", consultar);
      if (!loja) return { ok: false, detalhe: [problema] };
      const origem = process.env.API_ORIGIN ?? PRODUCAO.apiOrigin;
      // Decisao do dono de 11/10/2026 ("Incluir no GO"). A sonda nao tem
      // captcha: a producao precisa recusar ANTES de olhar conta ou senha.
      const sonda = await postJson(
        `${origem}/api/public/v1/s/${encodeURIComponent(loja)}/auth/password/login`,
        SONDA_ENTRADA_POR_SENHA,
      );
      const contas = consultar(SQL_CONTA_CLIENTE_SENHA);
      if (contas.status !== 0) {
        return { ok: false, detalhe: ["psql falhou; veja o log da etapa"] };
      }
      const contagens = lerContagens(contas.stdout);
      const leitura = {
        lidoEm: agora(),
        loja,
        sonda: { status: sonda.status, code: sonda.corpo?.code ?? null },
        contas: {
          comSenha: contagens.comSenha ?? null,
          senhaForaDoArgon2id: contagens.senhaForaDoArgon2id ?? null,
          filiaisComContaDoCliente: contagens.filiaisComContaDoCliente ?? null,
        },
      };
      writeFileSync(
        join(pasta, "conta-cliente-senha.json"),
        `${JSON.stringify(leitura, null, 2)}\n`,
      );
      const problemas =
        PROOF_VALIDATORS["customer-password-production"](leitura);
      return {
        ok: problemas.length === 0,
        detalhe: problemas.length
          ? [
              ...problemas,
              sonda.status === 404
                ? "404: a filial dessa loja nao tem a conta do cliente ligada (ou o slug nao existe); escolha outra --loja"
                : "veja docs/releases/escopo-go-w1-decisao-do-dono-2026-10-11.md (mesa e conta por senha)",
            ]
          : [
              `entrada sem captcha recusada (400 CAPTCHA_FAILED); ${leitura.contas.comSenha} conta(s) com senha, todas em Argon2id`,
            ],
        payload: leitura,
        observadoEm: leitura.lidoEm,
      };
    },
  },
  {
    id: "mesa-qr",
    fase: "B",
    prova: { id: "mesa-qr", kind: "table-qr-production" },
    titulo:
      "Mesa pelo QR: um QR ativo por mesa, pedido de mesa sem aceite automatico, sem cupom e sem cobranca online (so leitura)",
    async rodar(pasta, log) {
      exigirAmbiente(["PROD_DATABASE_URL"]);
      const consultar = consultaSomenteLeitura(
        log,
        process.env.PROD_DATABASE_URL,
      );
      const { loja, problema } = lojaDaSonda("mesa-qr", consultar);
      if (!loja) return { ok: false, detalhe: [problema] };
      const origem = process.env.API_ORIGIN ?? PRODUCAO.apiOrigin;
      const sonda = await getJson(
        `${origem}/api/public/v1/s/${encodeURIComponent(loja)}/table/${tokenDeMesaInexistente()}`,
      );
      const mesas = consultar(SQL_MESA_QR);
      if (mesas.status !== 0) {
        return { ok: false, detalhe: ["psql falhou; veja o log da etapa"] };
      }
      const leitura = leituraDaMesa({
        lidoEm: agora(),
        loja,
        sonda,
        contagens: lerContagens(mesas.stdout),
      });
      writeFileSync(
        join(pasta, "mesa-qr.json"),
        `${JSON.stringify(leitura, null, 2)}\n`,
      );
      const problemas = PROOF_VALIDATORS["table-qr-production"](leitura);
      return {
        ok: problemas.length === 0,
        detalhe: problemas.length
          ? problemas
          : [
              `${leitura.mesas.filiaisComMesa} filial(is) com mesa, ${leitura.mesas.qrAtivos} QR ativo(s), ${leitura.mesas.ticketsDeMesa} pedido(s) de mesa, nenhum invariante quebrado`,
            ],
        payload: leitura,
        observadoEm: leitura.lidoEm,
      };
    },
  },
  {
    id: "ia-claude",
    fase: "B",
    prova: { id: "ia-claude-producao", kind: "claude-production" },
    titulo:
      "Claude somente leitura em producao: variaveis da API, canario por conta (custo, latencia do chat, falhas) e privacidade do registro de prompts (so leitura)",
    async rodar(pasta, log) {
      // Decisao do dono de 11/10/2026: "So leitura no GO". O canario precisa
      // de pelo menos 10 conversas de chat em 7 dias numa conta com o Claude.
      exigirAmbiente(["PROD_DATABASE_URL"]);
      const nome = RAILWAY_RELEASE_SERVICE_DEFINITIONS.api.railwayName;
      const kv = lerKvDoServico(log, nome);
      if (kv === null) {
        return {
          ok: false,
          detalhe: [`railway variables falhou em ${nome} (railway login?)`],
        };
      }
      const valores = lerVariaveisPermitidas(kv, VARIAVEIS_DO_CLAUDE);
      const presentes = lerPresencaDeVariaveis(kv, CHAVES_DO_CLAUDE);
      const consultar = consultaSomenteLeitura(
        log,
        process.env.PROD_DATABASE_URL,
      );
      const r = consultar(SQL_CLAUDE);
      if (r.status !== 0) {
        return { ok: false, detalhe: ["psql falhou; veja o log da etapa"] };
      }
      const leitura = leituraDoClaude({
        lidoEm: agora(),
        valores,
        presentes,
        saida: r.stdout,
      });
      writeFileSync(
        join(pasta, "ia-claude.json"),
        `${JSON.stringify(leitura, null, 2)}\n`,
      );
      const problemas = PROOF_VALIDATORS["claude-production"](leitura);
      return {
        ok: problemas.length === 0,
        detalhe: problemas.length
          ? problemas
          : [
              `${leitura.contasComClaude} conta(s) com o Claude; ${leitura.chamadas.chat} conversa(s) de chat em ${CLAUDE_CANARY_WINDOW_DAYS} dias, p95 ${leitura.latenciaChatP95Ms} ms; nenhum dia de conta acima do teto; registro de prompts so com metadados e dentro da retencao`,
            ],
        payload: leitura,
        observadoEm: leitura.lidoEm,
      };
    },
  },
  {
    id: "ia-claude-eval",
    fase: "B",
    prova: { id: "ia-claude-avaliacao", kind: "claude-eval" },
    titulo:
      "Eval e teste ao vivo do Claude com a sua chave, no codigo de IA igual ao de producao (dataset sintetico; custo de centavos)",
    async rodar(pasta, log) {
      exigirAmbiente(["ANTHROPIC_API_KEY"]);
      const head = headAtual();
      const arvores = Object.fromEntries(
        CLAUDE_EVAL_CODE_PATHS.map((caminho) => [
          caminho,
          {
            head: arvoreNoCommit(head, caminho),
            producao: arvoreNoCommit(PRODUCAO.sha, caminho),
          },
        ]),
      );
      const diferentes = Object.entries(arvores)
        .filter(([, par]) => !par.head || par.head !== par.producao)
        .map(([caminho]) => caminho);
      if (diferentes.length > 0) {
        return {
          ok: false,
          detalhe: [
            `o codigo de IA do HEAD difere do de producao em ${diferentes.join(", ")}`,
            "rode no checkout da main que esta publicada (git fetch; PRODUCAO.sha atualizado)",
          ],
        };
      }
      const ok = await confirmar(
        "Vai chamar o Claude de verdade com a SUA chave: eval com duas rodadas do dataset sintetico e o teste ao vivo (custo tipico abaixo de R$ 1).",
        "AVALIAR",
      );
      if (!ok) return { ok: false, detalhe: ["cancelado por voce"] };
      const avaliacao = executar(
        log,
        "pnpm",
        ["--filter", "api", "ai:claude:eval", "--repeat=2", "--json"],
        { silencioso: true },
      );
      const smoke = executar(
        log,
        "pnpm",
        ["--filter", "api", "ai:claude:smoke"],
        { silencioso: true },
      );
      const leitura = {
        lidoEm: agora(),
        codigo: { headSha: head, productionSha: PRODUCAO.sha, arvores },
        eval: relatorioDoEval(avaliacao.stdout),
        smoke: resumoDoSmoke(smoke.saida, smoke.status),
      };
      writeFileSync(
        join(pasta, "ia-claude-eval.json"),
        `${JSON.stringify(leitura, null, 2)}\n`,
      );
      const problemas = PROOF_VALIDATORS["claude-eval"](leitura, {
        productionSha: PRODUCAO.sha,
      });
      return {
        ok: problemas.length === 0,
        detalhe: problemas.length
          ? problemas
          : [
              `eval ${leitura.eval.runs} casos, passRate ${leitura.eval.passRate}, 0 falha de seguranca, p95 ${leitura.eval.p95LatencyMs} ms; teste ao vivo ${leitura.smoke.ok}/${leitura.smoke.verificacoes}`,
            ],
        payload: leitura,
        observadoEm: leitura.lidoEm,
      };
    },
  },
  {
    id: "smoke",
    fase: "D",
    prova: { id: "smoke-producao", kind: "release-smoke" },
    titulo: "release:smoke em producao no SHA de PRODUCAO (API, painel e loja)",
    async rodar(_pasta, log) {
      exigirAmbiente(["METRICS_TOKEN"]);
      const pastaSmoke = join(ROOT, "artifacts", "release", "smoke");
      const antes = ultimoArquivo(pastaSmoke, "smoke-production-");
      executar(log, "pnpm", [
        "release:smoke",
        "--env",
        "production",
        "--base-url",
        ORIGENS.menu,
        "--admin-url",
        ORIGENS.web,
        "--api-url",
        process.env.API_ORIGIN ?? PRODUCAO.apiOrigin,
        "--expected-sha",
        PRODUCAO.sha,
      ]);
      const depois = ultimoArquivo(pastaSmoke, "smoke-production-");
      if (!depois || depois === antes)
        return { ok: false, detalhe: ["smoke sem evidencia nova"] };
      const relatorio = JSON.parse(readFileSync(depois, "utf8"));
      return {
        ok: relatorio.result === "PASS",
        detalhe: [`smoke ${relatorio.result} (${depois})`],
        payload: relatorio,
        observadoEm: relatorio.finishedAt,
      };
    },
  },
  {
    id: "canario",
    fase: "D",
    prova: { id: "canario-sintetico", kind: "synthetic-canary" },
    titulo:
      "Monitor sintetico: duas jornadas naturais HEALTHY depois do deployment atual (so leitura de log)",
    async rodar(_pasta, log) {
      const evid = join(ROOT, "docs", "releases", "evidence");
      const antes = ultimoArquivo(evid, "synthetic-recovery-natural-");
      executar(log, "node", ["scripts/observe-recovery-synthetic.mjs"]);
      const depois = ultimoArquivo(evid, "synthetic-recovery-natural-");
      if (!depois || depois === antes)
        return { ok: false, detalhe: ["sem leitura nova do sintetico"] };
      const relatorio = JSON.parse(readFileSync(depois, "utf8"));
      return {
        ok: relatorio.status === "VERIFIED_TWO_RECENT_NATURAL_JOURNEYS",
        detalhe: [`${relatorio.status} (${depois})`],
        payload: relatorio,
        observadoEm: relatorio.finishedAt,
      };
    },
  },
  {
    id: "vigia",
    fase: "D",
    prova: { id: "vigia-pos-release", kind: "watchdog-after-grace" },
    titulo:
      "Vigia externo: os checks da producao saudaveis e na identidade do release, depois da tolerancia (so leitura do KV)",
    async rodar(_pasta, log) {
      const evid = join(ROOT, "docs", "releases", "evidence");
      const prefixo = `watchdog-recovery-after-grace-${PRODUCAO.sha.slice(0, 8)}-`;
      const antes = ultimoArquivo(evid, prefixo);
      executar(log, "node", [
        "scripts/observe-recovery-watchdog.mjs",
        PRODUCAO.sha,
      ]);
      const depois = ultimoArquivo(evid, prefixo);
      if (!depois || depois === antes)
        return { ok: false, detalhe: ["sem leitura nova do vigia"] };
      const relatorio = JSON.parse(readFileSync(depois, "utf8"));
      return {
        ok:
          relatorio.outcome === "HEALTHY_EXACT_RELEASE_STATES_READ_AFTER_GRACE",
        detalhe: [
          `${relatorio.outcome} (${depois}); OBSERVED_NOT_YET_FINAL = espere a tolerancia de 20 min e rode de novo`,
        ],
        payload: relatorio,
        observadoEm: relatorio.finishedAt,
      };
    },
  },
  {
    id: "rollback-medir",
    fase: "E",
    prova: { id: "ensaio-rollback", kind: "rollback-rehearsal" },
    titulo:
      "Cronometro do ensaio de rollback: rode ANTES de clicar Redeploy (--direcao=ida|volta --sha=<alvo>)",
    async rodar(pasta, log) {
      exigirAmbiente(["METRICS_TOKEN"]);
      const direcao = opcao("direcao");
      const alvo = opcao("sha");
      if (
        !["ida", "volta"].includes(direcao ?? "") ||
        !/^[0-9a-f]{40}$/.test(alvo ?? "")
      ) {
        return {
          ok: false,
          detalhe: [
            "passe --direcao=ida --sha=<alvo de rollback do manifesto> (e depois --direcao=volta --sha=<PRODUCAO>)",
            "o cronometro comeca AGORA: so entao clique Redeploy na Railway (API, 4 workers, consumidor, painel e loja)",
          ],
        };
      }
      const origem = process.env.API_ORIGIN ?? PRODUCAO.apiOrigin;
      const inicio = agora();
      console.log(
        `Cronometro ${direcao} iniciado em ${inicio}. Clique Redeploy agora; espero a API servir ${alvo.slice(0, 12)} (ate 15 min).`,
      );
      let corpo = null;
      const limite = Date.now() + 15 * 60_000;
      while (Date.now() < limite) {
        try {
          corpo = (
            await getJson(
              `${origem}/api/health/version`,
              process.env.METRICS_TOKEN,
            )
          ).corpo;
        } catch {
          corpo = null;
        }
        if (corpo?.commit === alvo) break;
        await new Promise((resolver) => setTimeout(resolver, 5_000));
      }
      const fim = agora();
      if (corpo?.commit !== alvo)
        return { ok: false, detalhe: [`a API nao serviu ${alvo} em 15 min`] };
      const pastaSmoke = join(ROOT, "artifacts", "release", "smoke");
      const antes = ultimoArquivo(pastaSmoke, "smoke-production-");
      executar(log, "pnpm", [
        "release:smoke",
        "--env",
        "production",
        "--base-url",
        ORIGENS.menu,
        "--admin-url",
        ORIGENS.web,
        "--api-url",
        origem,
        "--expected-sha",
        alvo,
      ]);
      const depois = ultimoArquivo(pastaSmoke, "smoke-production-");
      const smoke =
        depois && depois !== antes
          ? JSON.parse(readFileSync(depois, "utf8"))
          : null;
      const perna = {
        direction: direcao,
        target: alvo,
        startedAt: inicio,
        finishedAt: fim,
        rtoSeconds: Number(
          ((Date.parse(fim) - Date.parse(inicio)) / 1000).toFixed(1),
        ),
        observedCommit: corpo.commit,
        migrationHead: corpo.migrationHead ?? null,
        smoke: smoke
          ? {
              result: smoke.result,
              expectedSha: smoke.expectedSha,
              finishedAt: smoke.finishedAt,
            }
          : null,
      };
      const pastaPernas = join(ARTIFACTS, "rollback-pernas");
      mkdirSync(pastaPernas, { recursive: true });
      writeFileSync(
        join(pastaPernas, `${direcao}.json`),
        `${JSON.stringify(perna, null, 2)}\n`,
      );
      writeFileSync(
        join(pasta, `${direcao}.json`),
        `${JSON.stringify(perna, null, 2)}\n`,
      );
      if (direcao === "ida") {
        return {
          ok: perna.smoke?.result === "PASS",
          detalhe: [
            `ida em ${perna.rtoSeconds} s; smoke ${perna.smoke?.result ?? "ausente"}. Agora: --direcao=volta --sha=${PRODUCAO.sha} e Redeploy do deployment atual`,
          ],
        };
      }
      const idaArquivo = join(pastaPernas, "ida.json");
      if (!existsSync(idaArquivo))
        return { ok: false, detalhe: ["rode a ida antes da volta"] };
      const payload = {
        legs: [JSON.parse(readFileSync(idaArquivo, "utf8")), perna],
      };
      const manifesto = JSON.parse(
        readFileSync(
          join(ROOT, "docs", "releases", "rel-00-beta-candidate.json"),
          "utf8",
        ),
      );
      const problemas = PROOF_VALIDATORS["rollback-rehearsal"](
        payload,
        contextoLocalDasProvas(manifesto),
      );
      return {
        ok: problemas.length === 0,
        detalhe: problemas.length
          ? problemas
          : [
              `ida ${payload.legs[0].rtoSeconds} s, volta ${perna.rtoSeconds} s, smoke PASS nas duas pontas`,
            ],
        payload,
        observadoEm: fim,
      };
    },
  },
  {
    id: "chave-dono",
    fase: "F",
    escreve:
      "acrescenta a sua chave PUBLICA em docs/releases/go-local-allowed-signers (a privada nunca sai da sua maquina)",
    titulo:
      "Registrar a chave publica que assina o recibo GO (--principal=luiz@mawall [--publica=<arquivo .pub>])",
    async rodar(_pasta, log) {
      // Sem o Actions nao existe terceiro que ateste quem promoveu: o recibo
      // GO e assinado pela chave do dono, e so as chaves deste arquivo valem.
      const principal = opcao("principal") ?? "luiz@mawall";
      const publica =
        opcao("publica") ?? join(homedir(), ".ssh", "mawall_go_ed25519.pub");
      if (!existsSync(publica)) {
        return {
          ok: false,
          detalhe: [
            `nao achei ${publica}`,
            'no SEU terminal (fora do chat, a senha e so sua): ssh-keygen -t ed25519 -C "mawall go" -f ~/.ssh/mawall_go_ed25519',
            "depois rode esta etapa de novo",
          ],
        };
      }
      const { linha, fingerprint, problemas } = linhaDoSignatario({
        principal,
        chavePublica: readFileSync(publica, "utf8"),
      });
      if (!linha) return { ok: false, detalhe: problemas };
      const arquivo = join(
        ROOT,
        "docs",
        "releases",
        "go-local-allowed-signers",
      );
      const atual = readFileSync(arquivo, "utf8");
      const registradas = parseAllowedSigners(atual).entries;
      if (registradas.some((entrada) => entrada.fingerprint === fingerprint)) {
        return {
          ok: true,
          detalhe: [`chave ${fingerprint} ja registrada; nada mudou`],
        };
      }
      writeFileSync(arquivo, `${atual.replace(/\n*$/, "\n")}${linha}\n`);
      appendFileSync(log, `chave-dono: ${principal} ${fingerprint}\n`);
      return {
        ok: true,
        detalhe: [
          `${principal} ${fingerprint} registrada`,
          "commite docs/releases/go-local-allowed-signers com as provas (o arquivo entra no sujeito do candidato)",
        ],
      };
    },
  },
  {
    id: "status-go",
    fase: "F",
    titulo:
      "O que ainda falta para o GO (release:promote --status, nao escreve nada)",
    async rodar(_pasta, log) {
      const r = executar(log, "node", [
        "scripts/release-promote.mjs",
        "--status",
      ]);
      return {
        ok: r.status === 0,
        detalhe: [
          r.status === 0
            ? "todas as condicoes do GO passam no HEAD"
            : "veja a lista acima: cada linha e uma condicao faltando",
        ],
      };
    },
  },
  {
    id: "promover-go",
    fase: "F",
    escreve:
      "escreve docs/releases/evidence/go/<HEAD>/ (recibo e copias das evidencias) e, com --assinar, a assinatura",
    titulo:
      "Promover o GO: recibo canonico assinado pela chave do dono (--principal=<id> --assinar=<chave>)",
    async rodar(_pasta, log) {
      const principal = opcao("principal");
      const chave = opcao("assinar");
      if (!principal) {
        return {
          ok: false,
          detalhe: [
            "passe --principal=<id em docs/releases/go-local-allowed-signers> [--assinar=<chave privada ed25519>]",
          ],
        };
      }
      const ok = await confirmar(
        "Vai escrever o recibo GO deste HEAD e, com --assinar, assinar com a sua chave.",
        "PROMOVER",
      );
      if (!ok) return { ok: false, detalhe: ["cancelado por voce"] };
      const args = ["scripts/release-promote.mjs", `--principal=${principal}`];
      if (chave) args.push(`--assinar=${chave}`);
      // A senha da chave e pedida no terminal pelo ssh-keygen.
      const r = spawnSync("node", args, { cwd: ROOT, stdio: "inherit" });
      appendFileSync(log, `$ node ${args.join(" ")} -> ${r.status}\n`);
      return {
        ok: r.status === 0,
        detalhe: [
          r.status === 0
            ? "recibo escrito: commite docs/releases/evidence/go/, rode gate:attest -- --commit e --etapa=verificar-go"
            : "recusado: rode --etapa=status-go",
        ],
      };
    },
  },
  {
    id: "verificar-go",
    fase: "F",
    titulo: "Conferir o GO assinado no HEAD (release:verify-go)",
    async rodar(_pasta, log) {
      const r = executar(log, "node", [
        "scripts/release-verify-go.mjs",
        "HEAD",
      ]);
      return {
        ok: r.status === 0,
        detalhe: [
          r.status === 0 ? "GO VERIFICADO" : "nao verificado: veja o log",
        ],
      };
    },
  },
];

/**
 * Grava o envelope da prova em docs/releases/evidence/go-w1/ SO se o validador
 * do escopo aceita a leitura com o contexto local (PRODUCAO e o alvo de
 * rollback versionado). O frescor contra o inventario e conferido depois, no
 * preflight e na promocao.
 */
function registrarProva(etapa, resultado) {
  if (!resultado.payload || !resultado.observadoEm) {
    console.log(
      `    prova ${etapa.prova.id} NAO registrada: a etapa nao devolveu leitura`,
    );
    return;
  }
  const manifesto = JSON.parse(
    readFileSync(
      join(ROOT, "docs", "releases", "rel-00-beta-candidate.json"),
      "utf8",
    ),
  );
  const escopo = JSON.parse(
    readFileSync(
      join(ROOT, "docs", "releases", "release-scope-w1.json"),
      "utf8",
    ),
  );
  const problemas = PROOF_VALIDATORS[etapa.prova.kind](
    resultado.payload,
    contextoLocalDasProvas(manifesto),
    escopo,
  );
  if (problemas.length > 0) {
    console.log(
      `    prova ${etapa.prova.id} NAO registrada: ${problemas.join("; ")}`,
    );
    return;
  }
  const registradoEm = agora();
  const envelope = envelopeDeProva({
    prova: etapa.prova,
    etapa: etapa.id,
    payload: resultado.payload,
    observadoEm: resultado.observadoEm,
    head: headAtual(),
    registradoEm,
  });
  const relativo = caminhoDaProva(etapa.prova, registradoEm);
  mkdirSync(dirname(join(ROOT, relativo)), { recursive: true });
  writeFileSync(join(ROOT, relativo), `${JSON.stringify(envelope, null, 2)}\n`);
  console.log(`    prova ${etapa.prova.id} registrada: ${relativo} (commite)`);
}

function ultimoResumo(etapa) {
  if (!existsSync(ARTIFACTS)) return null;
  const pastas = readdirSync(ARTIFACTS)
    .filter((nome) => nome.endsWith(`-${etapa}`))
    .sort();
  for (const pasta of pastas.reverse()) {
    const arquivo = join(ARTIFACTS, pasta, "resumo.json");
    if (existsSync(arquivo)) return JSON.parse(readFileSync(arquivo, "utf8"));
  }
  return null;
}

async function rodarEtapa(etapa) {
  console.log(`\n=== [${etapa.fase}] ${etapa.id}: ${etapa.titulo}`);
  if (etapa.escreve) console.log(`    ESCREVE: ${etapa.escreve}`);
  const pasta = pastaDaEtapa(etapa.id);
  const log = join(pasta, "etapa.log");
  writeFileSync(log, `# ${etapa.id} @ ${agora()} HEAD ${headAtual()}\n`);
  let resultado;
  try {
    resultado = await etapa.rodar(pasta, log);
  } catch (erro) {
    resultado = {
      ok: false,
      detalhe: [erro instanceof Error ? erro.message : String(erro)],
    };
  }
  const status = resultado.ok ? "PASS" : etapa.manual ? "PENDENTE" : "FAIL";
  registrar(etapa.id, { status, detalhe: resultado.detalhe, pasta });
  if (resultado.ok && etapa.prova && process.argv.includes("--registrar")) {
    registrarProva(etapa, resultado);
  }
  console.log(`--- ${etapa.id}: ${status}`);
  for (const linha of resultado.detalhe ?? []) console.log(`    ${linha}`);
  return resultado.ok;
}

function listar() {
  const estado = lerEstado();
  console.log(`Sessao local do GO — HEAD ${headAtual()} (${branchAtual()})\n`);
  for (const fase of ["A", "B", "C", "D", "E", "F"]) {
    console.log(`Fase ${fase}`);
    for (const etapa of ETAPAS.filter((e) => e.fase === fase)) {
      const feito = estado.etapas[etapa.id];
      console.log(
        `  ${(feito?.status ?? "—").padEnd(8)} ${etapa.id.padEnd(24)} ${etapa.titulo}${etapa.escreve ? " [escreve]" : ""}${etapa.manual ? " [manual]" : ""}${etapa.prova ? ` [prova ${etapa.prova.id}]` : ""}`,
      );
    }
  }
  console.log(
    "\nRode: node scripts/sessao-local-go.mjs --etapa=<id>  (ou --fase=A)",
  );
}

function resumir() {
  const estado = lerEstado();
  const resumo = {
    geradoEm: agora(),
    head: headAtual(),
    branch: branchAtual(),
    node: process.version,
    etapas: ETAPAS.map((etapa) => ({
      id: etapa.id,
      fase: etapa.fase,
      status: estado.etapas[etapa.id]?.status ?? "NAO_RODADA",
      em: estado.etapas[etapa.id]?.em ?? null,
      detalhe: estado.etapas[etapa.id]?.detalhe ?? [],
    })),
  };
  const arquivo = join(ARTIFACTS, `resumo-${carimbo()}.json`);
  mkdirSync(ARTIFACTS, { recursive: true });
  writeFileSync(arquivo, `${JSON.stringify(resumo, null, 2)}\n`);
  console.log(
    `Resumo gravado: ${arquivo}\nMande este arquivo (nao tem segredo) para a proxima sessao.`,
  );
}

async function main() {
  const id = opcao("etapa");
  const fase = opcao("fase");
  if (process.argv.includes("--resumo")) return resumir();
  if (id) {
    const etapa = ETAPAS.find((e) => e.id === id);
    if (!etapa) {
      console.error(`Etapa desconhecida: ${id}`);
      process.exitCode = 2;
      return;
    }
    process.exitCode = (await rodarEtapa(etapa)) ? 0 : 1;
    return;
  }
  if (fase) {
    for (const etapa of ETAPAS.filter((e) => e.fase === fase && !e.manual)) {
      if (!(await rodarEtapa(etapa))) {
        console.log(`\nParou em ${etapa.id}. Corrija e rode de novo.`);
        process.exitCode = 1;
        return;
      }
    }
    return;
  }
  listar();
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  await main();
}
