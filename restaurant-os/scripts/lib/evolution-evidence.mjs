import { createHash } from "node:crypto";
import { lstat, readFile, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";

const STATUSES = new Set([
  "pendente",
  "implementando",
  "implementado",
  "validado_local",
  "dependencia_externa",
]);
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

export function validateEvolutionPlan(plan) {
  if (plan.schemaVersion !== 1 || !/^[a-f0-9]{40}$/.test(plan.baseline ?? ""))
    throw new Error("Invalid evolution plan version/baseline");
  if (plan.fixes?.length !== 19 || plan.opportunities?.length !== 50)
    throw new Error(
      "Evolution scope must retain all 19 fixes and 50 proposals",
    );
  const numbers = plan.opportunities
    .map((item) => item.number)
    .sort((a, b) => a - b);
  if (numbers.some((number, index) => number !== index + 1))
    throw new Error("Proposal numbers must be unique and cover 1 through 50");
  const items = [
    ...plan.fixes,
    ...plan.opportunities,
    ...(plan.additionalScope ?? []),
  ];
  const ids = new Set();
  for (const item of items) {
    if (!item.id || ids.has(item.id))
      throw new Error("Duplicate or missing item ID");
    ids.add(item.id);
    if (!STATUSES.has(item.status))
      throw new Error(`Unknown status: ${item.id}`);
    if (
      !Array.isArray(item.evidence) ||
      item.evidence.some((entry) => typeof entry !== "string")
    )
      throw new Error(`Invalid evidence list: ${item.id}`);
    if (item.status === "validado_local" && item.evidence.length === 0)
      throw new Error(`Local validation requires an evidence file: ${item.id}`);
    if (item.status === "dependencia_externa" && !item.limits?.length)
      throw new Error(
        `External dependency requires explicit limits: ${item.id}`,
      );
  }
  return items;
}

/** Only hash files in this checkout. A receipt cannot import a private file via
 * an absolute path, traversal, symlink or Windows junction. Never embed content. */
export async function hashEvidenceFile(root, path) {
  if (
    typeof path !== "string" ||
    !path ||
    isAbsolute(path) ||
    /^[a-z]:/i.test(path) ||
    path.includes("\\") ||
    path.split("/").some((part) => !part || part === ".." || part === ".")
  )
    throw new Error(`Evidence path must be relative and normalized: ${path}`);
  const base = await realpath(root);
  const target = await realpath(resolve(base, path));
  const rel = relative(base, target);
  if (
    !rel ||
    rel === ".." ||
    rel.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`) ||
    isAbsolute(rel)
  )
    throw new Error(`Evidence escapes checkout: ${path}`);
  const before = await lstat(target);
  if (!before.isFile()) throw new Error(`Evidence must be a file: ${path}`);
  const bytes = await readFile(target);
  const after = await lstat(target);
  if (before.size !== after.size || before.mtimeMs !== after.mtimeMs)
    throw new Error(`File changed while hashing; retry: ${path}`);
  return { path, sha256: digest(bytes), bytes: bytes.length };
}

export function evidenceDrift(previous = [], current = []) {
  const old = new Map(previous.map((file) => [file.path, file.sha256]));
  const next = new Map(current.map((file) => [file.path, file.sha256]));
  return {
    added: [...next.keys()].filter((path) => !old.has(path)),
    changed: [...next.keys()].filter(
      (path) => old.has(path) && old.get(path) !== next.get(path),
    ),
    removed: [...old.keys()].filter((path) => !next.has(path)),
  };
}

export async function collectEvolutionEvidence({
  root,
  plan,
  sourcePaths,
  head,
  branch,
  dirty,
  previous,
}) {
  const items = validateEvolutionPlan(plan);
  const evidencePaths = [
    ...new Set(items.flatMap((item) => item.evidence)),
  ].sort();
  const evidence = [];
  for (const path of evidencePaths)
    evidence.push(await hashEvidenceFile(root, path));
  const sources = [];
  for (const path of [...new Set(sourcePaths)].sort())
    sources.push(await hashEvidenceFile(root, path));
  const sourceSnapshotSha256 = digest(JSON.stringify(sources));
  return {
    schemaVersion: 1,
    kind: "evolution_evidence_inventory",
    observedAt: new Date().toISOString(),
    observation: { head, branch, dirty, sourceSnapshotSha256 },
    assurance: "INVENTORY_ONLY_NOT_RELEASE_ATTESTATION",
    limits: [
      "Hashes identify files observed now, not the source revision against which each old test ran.",
      "Collection does not rerun tests, certify devices, approve content, or authorize deployment.",
      "A dirty or concurrently edited checkout requires final verification via the existing gate:attest contract.",
    ],
    counts: Object.fromEntries(
      [...STATUSES].map((status) => [
        status,
        items.filter((item) => item.status === status).length,
      ]),
    ),
    items: items.map((item) => ({
      id: item.id,
      number: item.number,
      status: item.status,
      evidence: item.evidence,
      limits: item.limits ?? [],
    })),
    evidence,
    sources,
    sincePreviousInventory: previous
      ? {
          sourceChanged:
            previous.observation?.sourceSnapshotSha256 !== sourceSnapshotSha256,
          sources: evidenceDrift(previous.sources, sources),
          evidence: evidenceDrift(previous.evidence, evidence),
        }
      : null,
  };
}
