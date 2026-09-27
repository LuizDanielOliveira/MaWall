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
import { readFileSync } from "node:fs";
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
    if (item.verification === "passed" && complete.length === 0) {
      problems.push(`${id}: verification=passed sem evidencia`);
    }
    if (item.verification === "blocked" && !item.blockingReason) {
      problems.push(`${id}: verification=blocked sem blockingReason`);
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
  for (const item of doc.requirements) {
    for (const field of Object.keys(VOCABULARY)) {
      if (item[field] in counts[field]) counts[field][item[field]] += 1;
    }
    if (item.acceptance === "approved") continue;
    if (item.acceptance === "rejected") notApproved.rejected.push(item.id);
    else if (item.verification === "failed") notApproved.failed.push(item.id);
    else if (item.verification === "blocked") notApproved.blocked.push(item.id);
    else notApproved.pending.push(item.id);
  }
  return { total: doc.requirements.length, counts, notApproved };
}

function main() {
  const gate = process.argv.includes("--gate");
  const doc = JSON.parse(readFileSync(CRITERIA_PATH, "utf8"));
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
  const open = rejected.length + failed.length + blocked.length + pending.length;
  if (open === 0) {
    process.stdout.write("[delivery-v3] gate: todos os requisitos aprovados\n");
    return;
  }
  process.stderr.write(
    `[delivery-v3] gate REPROVADO: ${open} de ${summary.total} sem aprovacao\n` +
      `  rejeitados (${rejected.length}): ${rejected.join(" ") || "-"}\n` +
      `  verificacao reprovada (${failed.length}): ${failed.join(" ") || "-"}\n` +
      `  bloqueados (${blocked.length}): ${blocked.join(" ") || "-"}\n` +
      `  nao executados/avaliados (${pending.length})\n`,
  );
  process.exitCode = 1;
}

if (import.meta.url === `file://${process.argv[1]}`) main();
