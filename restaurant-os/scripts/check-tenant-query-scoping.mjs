#!/usr/bin/env node
/**
 * S1 fase 1 (plano: docs/plano-apex-total.md) — gate de escopo de tenant nas
 * queries Prisma.
 *
 * O contrato de schema (tenant-isolation.contract.json) garante a FORMA do
 * banco; este gate cobre o RUNTIME: varre o AST de services/api/src e conta
 * chamadas `*.{prisma|tx}.<modelo>.<operação>(args)` sobre modelos
 * tenant-scoped cujo argumento não contém `tenantId`. Catraca via baseline
 * (scripts/baselines/tenant-query-scoping.json): o estoque atual é dívida
 * conhecida; ele nunca pode CRESCER. Query nova sem tenantId = CI vermelho.
 *
 * Fase 2 (planejada): injeção runtime via Prisma $extends + AsyncLocalStorage.
 */

import { readdirSync, readFileSync, statSync, writeFileSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import process from "node:process";
import ts from "typescript";
import { systemQueryException } from "./lib/tenant-system-query-exceptions.mjs";

// `decodeURIComponent` antes do replace: `URL#pathname` vem percent-encoded, e
// sem isto um checkout debaixo de "C:\Users\Joao Silva\" vira ".../Joao%20Silva"
// e o gate morre com ENOENT apontando para um caminho que existe.
const ROOT = decodeURIComponent(new URL("..", import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, "$1");
const API_SRC = join(ROOT, "services", "api", "src");
const CONTRACT_PATH = join(ROOT, "services", "api", "prisma", "tenant-isolation.contract.json");
const BASELINE_PATH = join(ROOT, "scripts", "baselines", "tenant-query-scoping.json");

const UPDATE_BASELINE = process.argv.includes("--update-baseline");
const ALLOW_REGRESSION = process.argv.includes("--allow-regression");
const VERBOSE = process.argv.includes("--verbose");

/** Classes do contrato cujos modelos exigem tenantId na própria query. */
const SCOPED_CLASSES = ["tenant", "branchRequired", "branchOptional"];

/** Operações Prisma auditadas (leitura e escrita). */
const OPERATIONS = new Set([
  "findMany",
  "findFirst",
  "findFirstOrThrow",
  "findUnique",
  "findUniqueOrThrow",
  "create",
  "createMany",
  "createManyAndReturn",
  "update",
  "updateMany",
  "upsert",
  "delete",
  "deleteMany",
  "count",
  "aggregate",
  "groupBy",
]);

/** O receptor precisa parecer um client Prisma (this.prisma, tx, client…). */
const RECEIVER_RE = /(prisma|tx|client|database|db)/i;

function lowerFirst(name) {
  return name.charAt(0).toLowerCase() + name.slice(1);
}

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else if (
      full.endsWith(".ts") &&
      !full.endsWith(".d.ts") &&
      !/\.(spec|test)\.ts$/.test(full)
    ) {
      out.push(full);
    }
  }
  return out;
}

function main() {
  const contract = JSON.parse(readFileSync(CONTRACT_PATH, "utf8"));
  const scopedDelegates = new Map(); // delegate -> Model
  for (const klass of SCOPED_CLASSES) {
    for (const model of contract.scopeClasses?.[klass] ?? []) {
      scopedDelegates.set(lowerFirst(model), model);
    }
  }

  /** @type {Map<string, Array<{line:number, model:string, op:string}>>} */
  const violationsByFile = new Map();
  let scannedCalls = 0;
  const systemQueries = new Set();

  for (const file of walk(API_SRC)) {
    const text = readFileSync(file, "utf8");
    if (!/(prisma|tx|client|database|db)/i.test(text)) continue;
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    const rel = relative(ROOT, file).replaceAll("\\", "/");

    const visit = (node) => {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
        const op = node.expression.name.text;
        const modelAccess = node.expression.expression;
        if (
          OPERATIONS.has(op) &&
          ts.isPropertyAccessExpression(modelAccess) &&
          scopedDelegates.has(modelAccess.name.text) &&
          RECEIVER_RE.test(modelAccess.expression.getText(source))
        ) {
          scannedCalls += 1;
          const argsText = node.arguments.map((a) => a.getText(source)).join(",");
          if (!argsText.includes("tenantId")) {
            let owner = node.parent;
            while (owner && !ts.isMethodDeclaration(owner)) owner = owner.parent;
            const exception = systemQueryException({ file: rel,
              owner: owner?.name?.getText(source) ?? "",
              model: scopedDelegates.get(modelAccess.name.text), op,
              call: node.getText(source),
            }, systemQueries);
            if (exception) {
              console.log(`[tenant-scoping] system query ${exception.id}: ${exception.reason}`);
              return;
            }
            const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
            if (!violationsByFile.has(rel)) violationsByFile.set(rel, []);
            violationsByFile.get(rel).push({
              line: line + 1,
              model: scopedDelegates.get(modelAccess.name.text),
              op,
            });
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }

  const totalViolations = [...violationsByFile.values()].reduce((n, v) => n + v.length, 0);
  console.log(
    `\n[tenant-scoping] ${scannedCalls} queries tenant-scoped analisadas, ${totalViolations} sem tenantId em ${violationsByFile.size} arquivos.`,
  );

  if (VERBOSE) {
    for (const [file, list] of [...violationsByFile.entries()].sort((a, b) => b[1].length - a[1].length)) {
      for (const v of list) console.log(`  ${file}:${v.line} ${v.model}.${v.op}`);
    }
  }

  const current = {
    generatedBy: "scripts/check-tenant-query-scoping.mjs",
    files: Object.fromEntries(
      [...violationsByFile.entries()]
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([file, list]) => [file, list.length]),
    ),
  };

  if (!existsSync(BASELINE_PATH)) {
    writeFileSync(BASELINE_PATH, JSON.stringify(current, null, 2) + "\n");
    console.log(`[tenant-scoping] baseline inicial gravada (dívida conhecida: ${totalViolations}).`);
    return;
  }

  const baseline = JSON.parse(readFileSync(BASELINE_PATH, "utf8"));
  const failures = [];
  const improvements = [];

  for (const [file, count] of Object.entries(current.files)) {
    const base = baseline.files?.[file];
    if (base === undefined) {
      failures.push(`arquivo novo com query sem tenantId: ${file} (${count}). Toda query nova em modelo tenant-scoped filtra por tenantId.`);
      continue;
    }
    if (count > base) {
      const list = violationsByFile.get(file) ?? [];
      const detail = list
        .slice(0, 5)
        .map((v) => `${v.model}.${v.op}@L${v.line}`)
        .join(", ");
      failures.push(`${file}: ${base} → ${count} queries sem tenantId (${detail}).`);
    } else if (count < base) {
      improvements.push(`${file}: ${base} → ${count}`);
    }
  }
  for (const [file, base] of Object.entries(baseline.files ?? {})) {
    if (current.files[file] === undefined && base > 0) improvements.push(`${file}: ${base} → 0`);
  }

  if (UPDATE_BASELINE) {
    if (failures.length > 0 && !ALLOW_REGRESSION) {
      console.error("[tenant-scoping] recuso apertar a catraca com regressões (use --allow-regression se intencional):");
      for (const f of failures) console.error(`  ✗ ${f}`);
      process.exit(1);
    }
    writeFileSync(BASELINE_PATH, JSON.stringify(current, null, 2) + "\n");
    console.log(`[tenant-scoping] baseline atualizada (${improvements.length} melhorias consolidadas).`);
    return;
  }

  if (improvements.length > 0) {
    console.log(`[tenant-scoping] ${improvements.length} melhorias — rode check:tenant-query-scoping:update para apertar a catraca.`);
  }

  if (failures.length > 0) {
    console.error("\n[tenant-scoping] FALHA — regressão de escopo de tenant:");
    for (const f of failures) console.error(`  ✗ ${f}`);
    console.error("\nCorrija adicionando tenantId ao where/data (ou escopo via relação com tenantId).");
    process.exit(1);
  }

  console.log("[tenant-scoping] OK — nenhuma query nova sem tenantId.");
}

main();
