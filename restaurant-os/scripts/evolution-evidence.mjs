import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { runBounded } from "./lib/bounded-process.mjs";
import { collectEvolutionEvidence } from "./lib/evolution-evidence.mjs";

if (process.argv.slice(2).some((arg) => arg !== "--"))
  throw new Error("This command accepts no arguments");
const root = resolve(import.meta.dirname, "..");
const git = async (...args) => {
  const result = await runBounded("git", args, {
    cwd: root,
    timeoutMs: 10_000,
  });
  if (result.status !== 0)
    throw new Error(`Git observation failed: ${args[0]}`);
  return result.stdout;
};
const [head, branch, status, paths] = await Promise.all([
  git("rev-parse", "HEAD"),
  git("branch", "--show-current"),
  git("status", "--porcelain", "--untracked-files=all", "--", "."),
  git(
    "ls-files",
    "--cached",
    "--others",
    "--exclude-standard",
    "-z",
    "--",
    ".",
  ),
]);
const deleted = new Set((await git("ls-files", "--deleted", "-z")).split("\0"));
const sourcePaths = paths
  .split("\0")
  .filter(
    (path) =>
      path &&
      !deleted.has(path) &&
      !/(^|\/)(artifacts|node_modules|dist|coverage|\.cache|\.turbo)(\/|$)/.test(
        path,
      ) &&
      !/(^|\/)\.env($|\.)/.test(path),
  );
const plan = JSON.parse(
  await readFile(resolve(root, "docs/agency-evolution/execution.json"), "utf8"),
);
const output = resolve(
  root,
  "artifacts/agency-evolution/evidence-inventory.json",
);
let previous;
try {
  previous = JSON.parse(await readFile(output, "utf8"));
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
const inventory = await collectEvolutionEvidence({
  root,
  plan,
  sourcePaths,
  head: head.trim(),
  branch: branch.trim(),
  dirty: status.length > 0,
  previous,
});
await mkdir(resolve(root, "artifacts/agency-evolution"), { recursive: true });
await writeFile(output, JSON.stringify(inventory, null, 2) + "\n");
console.log(
  JSON.stringify(
    {
      output,
      assurance: inventory.assurance,
      counts: inventory.counts,
      sourceFiles: inventory.sources.length,
      evidenceFiles: inventory.evidence.length,
      sourceChanged: inventory.sincePreviousInventory?.sourceChanged ?? null,
    },
    null,
    2,
  ),
);
