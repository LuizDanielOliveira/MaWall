#!/usr/bin/env node
/**
 * Executor agregador dos gates de qualidade do frontend.
 *
 * POR QUE ISTO EXISTE. Antes, `check:web:quality` era uma cadeia com `&&`:
 *
 *   bundle && security && a11y && design && tokens && i18n && browser && browser:dark
 *
 * O `i18n` ocupa a sexta posição. Enquanto ele falha, os DOIS gates de browser
 * — que fazem 24 verificações de acessibilidade em ~26 rotas x 9 viewports x 2
 * temas, com Chromium de verdade — nunca executam. Um gate menor posicionado
 * antes apagava o sinal do maior.
 *
 * O custo disso foi medido, não suposto: com o i18n vermelho, quatro rotas que
 * NÃO renderizam (`kitchen`, `bar`, `alerts`, `delivery`), seis falhas de
 * interação na Sinapse, uma armadilha de foco e ao menos seis violações de
 * WCAG AA estavam no branch sem ninguém ver.
 *
 * Agora todos os gates rodam, o resumo mostra o estado de cada um, e a saída é
 * não-zero se qualquer um falhar. O CI continua vermelho quando deve — mas
 * vermelho INFORMATIVO.
 */

import { spawn } from "node:child_process";
import process from "node:process";

const GATES = [
  { id: "bundle", script: "check-web-bundle-budget.mjs" },
  { id: "security", script: "check-web-security-baseline.mjs" },
  // Cobre os DOIS bundles publicados. Os demais gates olham so `apps/web`, e a
  // loja publica e a unica que embute credencial em tempo de build.
  { id: "secrets", script: "check-frontend-secret-exposure.mjs" },
  { id: "a11y", script: "check-web-accessibility-contract.mjs" },
  { id: "design", script: "check-web-design-contract.mjs" },
  { id: "tokens", script: "check-token-adoption.mjs" },
  { id: "i18n", script: "check-i18n-adoption.mjs" },
  { id: "browser", script: "check-web-browser-quality.mjs", slow: true },
  {
    id: "browser:dark",
    script: "check-web-browser-quality.mjs",
    args: ["--theme=dark"],
    slow: true,
  },
];

// `--bail` restaura o comportamento antigo para depuração local: para no
// primeiro gate vermelho e poupa os ~20 minutos dos dois gates de browser.
const bail = process.argv.includes("--bail");
// `--only=a,b` roda um subconjunto, útil ao iterar num gate específico.
const onlyArgument = process.argv.find((value) => value.startsWith("--only="));
const only = onlyArgument
  ? new Set(onlyArgument.slice("--only=".length).split(",").filter(Boolean))
  : null;

const selected = only ? GATES.filter((gate) => only.has(gate.id)) : GATES;
if (selected.length === 0) {
  console.error(
    `WEB_QUALITY_UNKNOWN_GATE_FILTER: nenhum gate casa com --only. Disponíveis: ${GATES.map((gate) => gate.id).join(", ")}`,
  );
  process.exit(1);
}

function run(gate) {
  return new Promise((resolvePromise) => {
    const startedAt = Date.now();
    const child = spawn(
      process.execPath,
      [`./scripts/${gate.script}`, ...(gate.args ?? [])],
      { stdio: "inherit", env: process.env },
    );
    child.on("error", (error) => {
      resolvePromise({
        ...gate,
        code: 1,
        durationMs: Date.now() - startedAt,
        spawnError: error.message,
      });
    });
    child.on("close", (code) => {
      resolvePromise({
        ...gate,
        code: code ?? 1,
        durationMs: Date.now() - startedAt,
      });
    });
  });
}

const results = [];
for (const gate of selected) {
  console.log(`\n──────── gate: ${gate.id}${gate.slow ? " (lento)" : ""}`);
  const result = await run(gate);
  results.push(result);
  if (result.code !== 0 && bail) {
    console.log(`\n[--bail] parando no primeiro gate vermelho: ${gate.id}`);
    break;
  }
}

const failed = results.filter((result) => result.code !== 0);
const skipped = selected.length - results.length;

console.log("\n════════ resumo dos gates de qualidade do frontend");
for (const result of results) {
  const mark = result.code === 0 ? "PASS" : "FAIL";
  const seconds = (result.durationMs / 1000).toFixed(1);
  console.log(
    `  ${mark.padEnd(5)} ${result.id.padEnd(14)} ${seconds.padStart(7)}s${result.spawnError ? `  (${result.spawnError})` : ""}`,
  );
}
if (skipped > 0) {
  console.log(`  ----  ${skipped} gate(s) não executado(s) por --bail`);
}

if (failed.length === 0) {
  console.log(
    `\nPASS web quality: ${results.length} gate(s) verde(s), nenhum pulado.`,
  );
  process.exit(0);
}

console.error(
  `\nFAIL web quality: ${failed.length} de ${results.length} gate(s) vermelho(s) — ${failed
    .map((result) => result.id)
    .join(", ")}.`,
);
console.error(
  "Cada gate acima imprimiu o próprio diagnóstico. Nenhum foi mascarado por outro.",
);
process.exit(1);
