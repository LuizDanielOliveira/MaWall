#!/usr/bin/env node
/** Export committed API code, never a checkout; reuse installed dependencies. */
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import {
  mkdir,
  readFile,
  realpath,
  symlink,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { childEnvironment, runProcess } from "./drill-restore-fixture.mjs";
import {
  compiledIdentity,
  compileArtifact,
  hashProcessOutput,
} from "./drill-artifact-rollback-local.mjs";
import { schemaIdentity } from "./lib/schema-identity.mjs";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repo = resolve(root, "..");
const sha = process.argv[2];
if (!/^[a-f0-9]{40}$/.test(sha ?? ""))
  throw new Error("FULL_COMMITTED_SHA_REQUIRED");
const target = join(root, ".tmp", `recovery-api-source-${sha.slice(0, 8)}`);
const require = createRequire(join(root, "services/api/package.json"));
const environment = childEnvironment();
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
async function run(bin, args) {
  const r = await runProcess(bin, args, { env: environment, timeoutMs: 60000 });
  if (r.exitCode !== 0) throw new Error("BUILD_TOOL_FAILED");
  return r.stdout;
}
await run("git", ["-C", repo, "cat-file", "-e", `${sha}^{commit}`]);
await mkdir(target); // Existing export must not be overwritten.
const archive = join(target, "source.tar");
await run("git", [
  "-C",
  repo,
  "archive",
  "--format=tar",
  `--output=${archive}`,
  sha,
  ...[
    "src",
    "prisma",
    "tsconfig.json",
    "tsconfig.build.json",
    "package.json",
  ].map((p) => `restaurant-os/services/api/${p}`),
]);
await run("tar", ["-xf", archive, "-C", target]);
const source = join(target, "restaurant-os/services/api");
for (const [destination, origin] of [
  [join(source, "node_modules"), join(root, "services/api/node_modules")],
  [join(target, "restaurant-os/node_modules"), join(root, "node_modules")],
])
  await symlink(
    await realpath(origin),
    destination,
    process.platform === "win32" ? "junction" : "dir",
  );
const compilation = await compileArtifact(
  process.execPath,
  [
    require.resolve("typescript/bin/tsc"),
    "-p",
    join(source, "tsconfig.build.json"),
    "--incremental",
    "false",
  ],
  environment,
);
const report = {
  schema: "mawall-recovery-artifact/1",
  sourceSha: sha,
  sourceExport: source,
  exportOnly: true,
  repositoryBranchUnchanged: true,
  sourceArchiveSha256: hash(await readFile(archive)),
  node: process.version,
  typescript: require("typescript/package.json").version,
  compilation,
  schemaIdentity: schemaIdentity(join(source, "prisma/migrations")),
  lockfileSha256: await hashProcessOutput(
    "git",
    ["-C", repo, "show", `${sha}:restaurant-os/pnpm-lock.yaml`],
    environment,
  ),
  limitations: [
    "Reuses installed local dependencies; not a Railway container image",
    "Export compiles committed source; working-tree changes are not included",
  ],
};
if (compilation.exitCode === 0)
  Object.assign(report, await compiledIdentity(join(source, "dist")));
const output = join(
  root,
  "docs/releases/evidence",
  `recovery-artifact-${sha.slice(0, 8)}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`,
);
await writeFile(output, JSON.stringify(report, null, 2) + "\n", { flag: "wx" });
console.log(
  JSON.stringify({
    output,
    source,
    compilerExitCode: compilation.exitCode,
    compiledJsFiles: report.compiledJsFiles,
  }),
);
process.exitCode = compilation.exitCode === 0 ? 0 : 1;
