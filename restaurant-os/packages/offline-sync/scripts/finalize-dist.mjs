import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = resolve(packageRoot, "dist");
const cjsDir = resolve(dist, "cjs");
const source = await readFile(resolve(packageRoot, "src/index.ts"));
const sourceSha256 = createHash("sha256").update(source).digest("hex");

await mkdir(cjsDir, { recursive: true });
await writeFile(
  resolve(cjsDir, "package.json"),
  `${JSON.stringify({ type: "commonjs" }, null, 2)}\n`,
  "utf8",
);
await writeFile(
  resolve(dist, "build-manifest.json"),
  `${JSON.stringify({ sourceSha256 }, null, 2)}\n`,
  "utf8",
);
