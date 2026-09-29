#!/usr/bin/env node
/**
 * A MATRIZ DE CRITERIOS DA V3 DE ENTREGAS (27/09/2026).
 *
 * `docs/reviews/entregas-v3-2026-09-27/criterios.json` registra, por
 * requisito, quatro dimensoes SEPARADAS: implementacao, integracao,
 * verificacao e aceitacao. O roteiro exige que "medido" ou "implementado"
 * nunca contem como aprovado, que bloqueio externo e defeito nao sejam
 * pintados do mesmo verde e que o resumo agregado nao declare tudo concluido
 * quando um criterio reprovou ou nao rodou.
 *
 * Dois modos:
 * - sem flag: valida a CONSISTENCIA (vocabulario fechado, aprovacao so com
 *   prova) e imprime o resumo. Sai 1 so se a matriz mentir sobre si mesma.
 * - `--gate`: alem disso, sai 1 enquanto houver requisito nao aprovado —
 *   listando reprovados, bloqueados e nao executados em grupos distintos.
 *   E o gate DESTE escopo; nao entra no gate global de CI (o roteiro pede
 *   para nao alterar a politica global sem necessidade).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
export const CRITERIA_PATH = resolve(
  root,
  "docs/reviews/entregas-v3-2026-09-27/criterios.json",
);

const VOCABULARY = {
  implementation: ["not_started", "partial", "implemented", "unknown"],
  integration: ["not_integrated", "partial", "integrated", "unknown"],
  verification: ["not_run", "passed", "failed", "blocked"],
  acceptance: ["not_evaluated", "approved", "rejected"],
};

/**
 * ONDE UMA EVIDENCIA RODOU (opcional em cada evidencia; Entregas V3 inc. 9,
 * V3-MIG06). Vocabulario fechado: `mock` e o duble declarado; `local` e o
 * laboratorio desta casa (banco descartavel, navegador sem GPU); os quatro
 * ultimos sao o mundo de fora.
 */
export const EVIDENCE_ENVIRONMENTS = [
  "unit",
  "integration",
  "e2e",
  "browser",
  "local",
  "mock",
  "sandbox",
  "provider",
  "device",
  "production",
];

/**
 * AS FONTES EXTERNAS QUE ESTE ESCOPO PRECISA E NAO TEM AQUI (V3-MIG06).
 *
 * Um requisito que declara `external: { source }` so pode ser APROVADO (e so
 * pode ter a verificacao APROVADA) com ao menos uma evidencia completa que
 * rodou no ambiente que a fonte exige. Evidencia contra duble (`mock`), no
 * laboratorio ou sem ambiente declarado nunca conta: o transporte roteirizado
 * prova o adaptador, nao o provedor. Sem a fonte, o requisito fica
 * `blocked`, com o motivo, e o `--gate` imprime o que falta e como destravar.
 */
export const EXTERNAL_SOURCES = {
  "mapbox-matrix": {
    environment: "provider",
    label: "Mapbox Matrix de verdade (conta, perfil, taxa e cobranca)",
    unblock:
      "token de desenvolvimento no ambiente de teste, SINAPSE_MATRIX_MAX_ELEMENTS_PER_MINUTE > 0 e a filial de teste em MAPBOX; roteiro em sinapse-chegada-v3.md §10",
  },
  "mapbox-gl-gpu": {
    environment: "device",
    label: "Mapa com motor real e GPU numa maquina de referencia",
    unblock:
      "node scripts/bench-delivery-dock.mjs --profiles=operacao,pico,estresse --runs=5 --warmup=1 --out=<dir> numa maquina ociosa com GPU e token do Mapbox",
  },
  "ifood-sob-demanda-sandbox": {
    environment: "sandbox",
    label: "Sandbox do iFood Sob Demanda (pedido de entregador e eventos)",
    unblock:
      "credencial de sandbox do iFood Sob Demanda na conexao de teste; pedir entregador, perder a resposta de proposito e conferir REQUEST_DRIVER_* no polling",
  },
  "aparelho-fisico": {
    environment: "device",
    label:
      "Aparelho real (GPS, segundo plano, teclado virtual, leitor de tela)",
    unblock:
      "abrir o portal num celular Android e num iPhone de teste com o link emitido pela Central; roteiro de aparelho em performance.md",
  },
};

function externalProblems(item, complete) {
  const problems = [];
  const id = item?.id ?? "(sem id)";
  if (item.external === undefined) return problems;
  const source =
    item.external && typeof item.external === "object"
      ? EXTERNAL_SOURCES[item.external.source]
      : undefined;
  if (!source) {
    problems.push(
      `${id}: external.source fora das fontes conhecidas (${Object.keys(EXTERNAL_SOURCES).join(", ")})`,
    );
    return problems;
  }
  const real = complete.filter(
    (entry) => entry.environment === source.environment,
  );
  if (
    (item.verification === "passed" || item.acceptance === "approved") &&
    real.length === 0
  ) {
    problems.push(
      `${id}: depende de ${item.external.source} e nao tem evidencia em "${source.environment}" — duble, laboratorio ou ambiente nao declarado nao aprovam`,
    );
  }
  return problems;
}

export const TRACE_PATH = resolve(
  root,
  "docs/reviews/entregas-v3-2026-09-27/rastreabilidade.md",
);

/**
 * Campos opcionais de rastreabilidade por requisito: caminho real no codigo,
 * consumidores da mudanca e testes que a provam (listas de texto), e a
 * decisao tomada (texto). `rastreabilidade.md` e GERADO destes campos — a
 * tabela nunca e escrita a mao, para nao divergir da matriz.
 */
const TRACE_LISTS = ["paths", "consumers", "tests"];

/** Uma evidencia so conta com comando, SHA e resultado. */
function isCompleteEvidence(entry) {
  return (
    entry !== null &&
    typeof entry === "object" &&
    typeof entry.command === "string" &&
    entry.command.trim() !== "" &&
    typeof entry.sha === "string" &&
    /^[0-9a-f]{7,40}$/.test(entry.sha) &&
    typeof entry.result === "string" &&
    entry.result.trim() !== ""
  );
}

/**
 * As regras que impedem a matriz de mentir. Devolve a lista de problemas
 * (vazia = consistente).
 */
export function criteriaProblems(doc) {
  const problems = [];
  if (!doc || !Array.isArray(doc.requirements)) {
    return ["criterios.json sem a lista `requirements`"];
  }
  const seen = new Set();
  for (const item of doc.requirements) {
    const id = item?.id ?? "(sem id)";
    if (typeof item?.id !== "string" || !/^V[23]-[A-Z]+\d+$/.test(item.id)) {
      problems.push(`${id}: id fora do padrao V2-/V3-`);
    }
    if (seen.has(id)) problems.push(`${id}: id duplicado`);
    seen.add(id);
    for (const [field, allowed] of Object.entries(VOCABULARY)) {
      if (!allowed.includes(item?.[field])) {
        problems.push(
          `${id}: ${field}="${item?.[field]}" fora do vocabulario (${allowed.join(", ")})`,
        );
      }
    }
    const evidence = Array.isArray(item?.evidence) ? item.evidence : null;
    if (!evidence) {
      problems.push(`${id}: evidence precisa ser uma lista`);
      continue;
    }
    const complete = evidence.filter(isCompleteEvidence);
    if (complete.length !== evidence.length) {
      problems.push(`${id}: evidencia sem comando, sha ou resultado`);
    }
    if (
      evidence.some(
        (entry) =>
          entry?.environment !== undefined &&
          !EVIDENCE_ENVIRONMENTS.includes(entry.environment),
      )
    ) {
      problems.push(
        `${id}: evidence.environment fora do vocabulario (${EVIDENCE_ENVIRONMENTS.join(", ")})`,
      );
    }
    problems.push(...externalProblems(item, complete));
    if (item.verification === "passed" && complete.length === 0) {
      problems.push(`${id}: verification=passed sem evidencia`);
    }
    if (item.verification === "blocked" && !item.blockingReason) {
      problems.push(`${id}: verification=blocked sem blockingReason`);
    }
    for (const field of TRACE_LISTS) {
      if (
        item[field] !== undefined &&
        !(
          Array.isArray(item[field]) &&
          item[field].every(
            (entry) => typeof entry === "string" && entry.trim() !== "",
          )
        )
      ) {
        problems.push(`${id}: ${field} precisa ser uma lista de textos`);
      }
    }
    if (item.decision !== undefined && typeof item.decision !== "string") {
      problems.push(`${id}: decision precisa ser texto`);
    }
    if (item.acceptance === "approved") {
      if (item.verification !== "passed") {
        problems.push(`${id}: aprovado sem verificacao aprovada`);
      }
      if (item.implementation !== "implemented") {
        problems.push(`${id}: aprovado sem implementacao completa`);
      }
      if (item.integration !== "integrated") {
        problems.push(`${id}: aprovado sem integracao completa`);
      }
    }
  }
  return problems;
}

/** Contagens por dimensao e as listas do gate. */
export function criteriaSummary(doc) {
  const counts = {};
  for (const field of Object.keys(VOCABULARY)) {
    counts[field] = Object.fromEntries(
      VOCABULARY[field].map((value) => [value, 0]),
    );
  }
  const notApproved = { rejected: [], failed: [], blocked: [], pending: [] };
  // O MOTIVO DE CADA BLOQUEIO, e o que destrava a fonte externa (V3-MIG06):
  // o gate nao pinta bloqueio de verde nem o esconde num numero.
  const blockedDetails = [];
  for (const item of doc.requirements) {
    for (const field of Object.keys(VOCABULARY)) {
      if (item[field] in counts[field]) counts[field][item[field]] += 1;
    }
    if (item.acceptance === "approved") continue;
    if (item.acceptance === "rejected") notApproved.rejected.push(item.id);
    else if (item.verification === "failed") notApproved.failed.push(item.id);
    else if (item.verification === "blocked") {
      notApproved.blocked.push(item.id);
      const source = EXTERNAL_SOURCES[item.external?.source];
      blockedDetails.push({
        id: item.id,
        reason: item.blockingReason ?? null,
        source: source ? item.external.source : null,
        unblock: source ? source.unblock : null,
      });
    } else notApproved.pending.push(item.id);
  }
  return {
    total: doc.requirements.length,
    counts,
    notApproved,
    blockedDetails,
  };
}

const cell = (value) =>
  String(value ?? "")
    .replace(/\|/g, "\\|")
    .replace(/\s+/g, " ")
    .trim() || "—";

const GROUP_TITLES = {
  PHY: "Conclusão física",
  RUN: "Identidade de corrida e tentativa",
  SYN: "Sincronização do portal",
  CMD: "Comandos do portal",
  PAY: "Pagamento na porta",
  INC: "Ocorrências",
  UX: "Experiência do portal",
  FIN: "Recolhimento, recibo e histórico",
  PER: "Desempenho",
  AI: "Sinapse Chegada",
  MIG: "Migração e convivência de versões",
};

/** O documento de rastreabilidade, gerado da matriz (deterministico). */
export function traceMarkdown(doc) {
  const summary = criteriaSummary(doc);
  const groups = new Map();
  for (const item of doc.requirements) {
    const key = `${item.id.slice(0, 2)}-${item.group}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  const lines = [
    "# Entregas V3 — rastreabilidade por requisito",
    "",
    "Gerado por `node scripts/check-delivery-v3-criteria.mjs --write-trace` a partir de",
    "[`criterios.json`](criterios.json). Não edite à mão: mude a matriz e gere de novo",
    "(o teste `scripts/tests/delivery-v3-criteria.test.mjs` reprova quando divergem).",
    "",
    "Dimensões separadas: implementação · integração · verificação · aceite.",
    "`approved` só existe com verificação aprovada e evidência com comando, SHA e resultado.",
    "",
    "## Resumo",
    "",
    `- Requisitos: ${summary.total}`,
    ...Object.entries(summary.counts).map(
      ([field, values]) =>
        `- ${field}: ${Object.entries(values)
          .map(([value, count]) => `${value} ${count}`)
          .join(" · ")}`,
    ),
    "",
  ];
  for (const [key, items] of groups) {
    const [origin, group] = key.split("-");
    const title =
      origin === "V3"
        ? `${key} — ${GROUP_TITLES[group] ?? group}`
        : `${key} (herdados da V2)`;
    lines.push(`## ${title}`, "");
    lines.push(
      "| id | cenário | estado | caminho / decisão | testes e evidência | bloqueio / notas |",
      "| --- | --- | --- | --- | --- | --- |",
    );
    for (const item of items) {
      const state = `${item.implementation} · ${item.integration} · ${item.verification} · ${item.acceptance}`;
      const where = [
        ...(item.paths ?? []).map((path) => `\`${path}\``),
        item.decision ? `decisão: ${item.decision}` : "",
        ...(item.consumers?.length
          ? [`consumidores: ${item.consumers.join(", ")}`]
          : []),
      ]
        .filter(Boolean)
        .join("; ");
      const proof = [
        ...(item.tests ?? []).map((name) => `teste: ${name}`),
        ...item.evidence.map(
          (entry) =>
            `\`${entry.sha.slice(0, 9)}\` ${entry.command} → ${entry.result}`,
        ),
      ].join("; ");
      const notes = [
        item.blockingReason ? `bloqueio: ${item.blockingReason}` : "",
        item.external
          ? `fonte externa: ${item.external.source} (${EXTERNAL_SOURCES[item.external.source]?.environment ?? "?"})`
          : "",
        item.notes ?? "",
      ]
        .filter(Boolean)
        .join("; ");
      lines.push(
        `| ${item.id} | ${cell(item.scenario)} | ${state} | ${cell(where)} | ${cell(proof)} | ${cell(notes)} |`,
      );
    }
    lines.push("");
  }
  return `${lines.join("\n")}`;
}

function main() {
  const gate = process.argv.includes("--gate");
  const doc = JSON.parse(readFileSync(CRITERIA_PATH, "utf8"));
  if (process.argv.includes("--write-trace")) {
    writeFileSync(TRACE_PATH, traceMarkdown(doc));
    process.stdout.write(`[delivery-v3] ${TRACE_PATH} gerado\n`);
  }
  const problems = criteriaProblems(doc);
  const summary = criteriaSummary(doc);
  process.stdout.write(
    `[delivery-v3] ${summary.total} requisitos\n` +
      Object.entries(summary.counts)
        .map(
          ([field, values]) =>
            `  ${field}: ` +
            Object.entries(values)
              .map(([value, count]) => `${value}=${count}`)
              .join(" "),
        )
        .join("\n") +
      "\n",
  );
  if (problems.length > 0) {
    process.stderr.write(
      `[delivery-v3] matriz inconsistente:\n  ${problems.join("\n  ")}\n`,
    );
    process.exitCode = 1;
    return;
  }
  if (!gate) return;
  const { rejected, failed, blocked, pending } = summary.notApproved;
  const open =
    rejected.length + failed.length + blocked.length + pending.length;
  if (open === 0) {
    process.stdout.write("[delivery-v3] gate: todos os requisitos aprovados\n");
    return;
  }
  process.stderr.write(
    `[delivery-v3] gate REPROVADO: ${open} de ${summary.total} sem aprovacao\n` +
      `  rejeitados (${rejected.length}): ${rejected.join(" ") || "-"}\n` +
      `  verificacao reprovada (${failed.length}): ${failed.join(" ") || "-"}\n` +
      `  bloqueados (${blocked.length}): ${blocked.join(" ") || "-"}\n` +
      blockedLines(summary.blockedDetails) +
      `  nao executados/avaliados (${pending.length})\n`,
  );
  process.exitCode = 1;
}

/** Uma linha por bloqueio: o motivo e, na fonte externa, como destravar. */
export function blockedLines(details) {
  return details
    .map(
      (entry) =>
        `    ${entry.id}: ${entry.reason ?? "(sem motivo)"}` +
        (entry.source
          ? `\n      fonte externa ${entry.source} — destravar: ${entry.unblock}`
          : "") +
        "\n",
    )
    .join("");
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
)
  main();
