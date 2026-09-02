#!/usr/bin/env node
/**
 * VALIDADOR DO EVIDENCE PACK DA PROVA AO VIVO — `payments-live.json`.
 *
 * Uso, a partir de `restaurant-os/`:
 *
 *   pnpm check:payment-live-evidence
 *   pnpm check:payment-live-evidence -- --file=docs/releases/evidence/payments-live-2026-09-05.json
 *   pnpm check:payment-live-evidence -- --expect-sha=<SHA40 publicado> --expect-branch=<Branch.id>
 *
 * FAIL-CLOSED: arquivo ausente, ilegivel, grande demais, JSON com chave
 * duplicada, schema fora do contrato, caso obrigatorio faltando, id no formato
 * errado, segredo/PAN/CPF em qualquer string — tudo termina em exit 1 com a
 * lista completa de problemas. Exit 0 so quando a lista esta vazia, e ai a
 * saida e um resumo curto do que foi aceito (SHA, filial, quantos casos).
 *
 * As regras moram em `scripts/lib/payment-live-evidence.mjs`; o roteiro que
 * produz o arquivo e `docs/runbooks/mercadopago-go.md`. Este arquivo so cuida
 * de argumento, disco e exit code.
 */
import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  PAYMENT_LIVE_EVIDENCE_MAX_BYTES,
  paymentLiveEvidenceProblems,
} from "./lib/payment-live-evidence.mjs";
import { parseStrictJson } from "./lib/strict-json.mjs";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const DEFAULT_FILE = "docs/releases/evidence/payments-live.json";

function argumentValue(name) {
  const prefix = `--${name}=`;
  const found = process.argv
    .slice(2)
    .find((argument) => argument.startsWith(prefix));
  return found ? found.slice(prefix.length).trim() : undefined;
}

const filePath = resolve(root, argumentValue("file") ?? DEFAULT_FILE);
const expectedSha = argumentValue("expect-sha");
const expectedBranchId = argumentValue("expect-branch");
const failures = [];

let document = null;
try {
  const info = await stat(filePath);
  if (info.size > PAYMENT_LIVE_EVIDENCE_MAX_BYTES) {
    failures.push(
      `${filePath}: ${info.size} bytes excede o teto de ${PAYMENT_LIVE_EVIDENCE_MAX_BYTES}; um pack real tem poucos KB`,
    );
  } else {
    const text = await readFile(filePath, "utf8");
    try {
      document = parseStrictJson(text);
    } catch (error) {
      failures.push(
        `${filePath}: JSON invalido ou com chave duplicada (${error?.code ?? "STRICT_JSON_INVALID"})`,
      );
    }
  }
} catch (error) {
  failures.push(
    `${filePath}: arquivo ausente ou ilegivel (${error instanceof Error ? error.message : String(error)})`,
  );
}

if (document !== null) {
  failures.push(
    ...paymentLiveEvidenceProblems(document, {
      expectedSha,
      expectedBranchId,
    }),
  );
}

if (failures.length > 0) {
  console.error("PAYMENT_LIVE_EVIDENCE_REJECTED");
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}

console.log(
  JSON.stringify(
    {
      gate: "payment-live-evidence",
      status: "accepted",
      file: filePath,
      candidateSha: document.candidateSha,
      branchId: document.branchId,
      environment: document.environment,
      executedAt: document.executedAt,
      cases: document.cases.map((entry) => `${entry.id}:${entry.outcome}`),
    },
    null,
    2,
  ),
);
