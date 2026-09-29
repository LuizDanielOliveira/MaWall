#!/usr/bin/env node
/** Validate both source matrices without merging their overlapping IDs. */
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const file = fileURLToPath(
  new URL(
    "../docs/reviews/entregas-v4-2026-09-29/criterios.json",
    import.meta.url,
  ),
);
// Match the inherited V3 matrix: evidence paths start at restaurant-os.
const projectRoot = fileURLToPath(new URL("..", import.meta.url));
const matrix = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
const expected = new Map([
  ["redesign-performance", 80],
  ["ux-fluidez", 64],
]);
const states = new Set([
  "pending",
  "passed",
  "failed",
  "blocked",
  "not_reexecuted",
]);
const errors = [];
const keys = new Set();
for (const item of matrix.criteria) {
  if (keys.has(item.key)) errors.push(`Duplicate key: ${item.key}`);
  keys.add(item.key);
  if (!expected.has(item.source) || item.key !== `${item.source}:${item.id}`)
    errors.push(`Unknown origin/key: ${item.key}`);
  if (!states.has(item.status)) errors.push(`Unknown status: ${item.key}`);
  if (!item.scenario || !item.requirement)
    errors.push(`Missing requirement: ${item.key}`);
  if (!Array.isArray(item.evidence))
    errors.push(`Missing evidence array: ${item.key}`);
  if (item.status === "passed" && !item.evidence?.length)
    errors.push(`Approval without evidence: ${item.key}`);
  for (const evidence of item.evidence ?? []) {
    const target = resolve(projectRoot, evidence);
    if (!existsSync(target))
      errors.push(`Evidence does not exist: ${item.key} -> ${evidence}`);
  }
  if (
    ["failed", "blocked", "not_reexecuted"].includes(item.status) &&
    !item.note?.trim()
  )
    errors.push(`Missing limitation: ${item.key}`);
}
for (const [source, count] of expected) {
  const actual = matrix.criteria.filter(
    (item) => item.source === source,
  ).length;
  if (actual !== count)
    errors.push(`${source}: expected ${count}, found ${actual}`);
}
const counts = Object.fromEntries(
  [...states].map((status) => [
    status,
    matrix.criteria.filter((item) => item.status === status).length,
  ]),
);
process.stdout.write(
  JSON.stringify(
    {
      total: matrix.criteria.length,
      counts,
      consistency: errors.length ? "failed" : "passed",
      acceptance:
        counts.passed === matrix.criteria.length ? "passed" : "incomplete",
    },
    null,
    2,
  ) + "\n",
);
for (const error of errors) process.stderr.write(`${error}\n`);
if (
  errors.length ||
  (process.argv.includes("--gate") && counts.passed !== matrix.criteria.length)
)
  process.exitCode = 1;
