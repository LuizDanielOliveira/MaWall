import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdir, copyFile, readFile, writeFile, stat } from "node:fs/promises";
import { createHash } from "node:crypto";

const require = createRequire(new URL("../package.json", import.meta.url));
const target = fileURLToPath(
  new URL("../public/ocr/tesseract-7.0.0-por-1.0.0/", import.meta.url),
);
const sources = [
  ["tesseract.js", "7.0.0", "dist/worker.min.js", "worker.min.js"],
  [
    "tesseract.js-core",
    "7.0.0",
    "tesseract-core-lstm.js",
    "tesseract-core-lstm.js",
  ],
  [
    "tesseract.js-core",
    "7.0.0",
    "tesseract-core-lstm.wasm",
    "tesseract-core-lstm.wasm",
  ],
  [
    "@tesseract.js-data/por",
    "1.0.0",
    "4.0.0_best_int/por.traineddata.gz",
    "por.traineddata.gz",
  ],
];
await mkdir(target, { recursive: true });
const assets = [];
for (const [name, version, source, destination] of sources) {
  const packagePath = require.resolve(`${name}/package.json`);
  const metadata = JSON.parse(await readFile(packagePath, "utf8"));
  if (metadata.version !== version)
    throw new Error(`OCR dependency pin mismatch: ${name}`);
  const path = resolve(dirname(packagePath), source);
  await copyFile(path, resolve(target, destination));
  assets.push({
    file: destination,
    bytes: (await stat(path)).size,
    sha256: createHash("sha256")
      .update(await readFile(path))
      .digest("hex"),
  });
}
const licenses = [];
for (const [name, source, destination] of [
  ["tesseract.js", "LICENSE.md", "TESSERACT-LICENSE.txt"],
  ["tesseract.js-core", "LICENSE", "CORE-LICENSE.txt"],
]) {
  const metadataPath = require.resolve(`${name}/package.json`);
  const metadata = JSON.parse(await readFile(metadataPath, "utf8"));
  const path = resolve(dirname(metadataPath), source);
  await copyFile(path, resolve(target, destination));
  licenses.push({
    package: name,
    version: metadata.version,
    declaredLicense: metadata.license,
    file: destination,
    sha256: createHash("sha256")
      .update(await readFile(path))
      .digest("hex"),
  });
}
const notice =
  "OCR: tesseract.js 7.0.0 and tesseract.js-core 7.0.0 (Apache-2.0).\nPortuguese model: @tesseract.js-data/por 1.0.0, 4.0.0_best_int. Its npm package metadata declares MIT; the source repository publishes Apache-2.0.\nModel source and license: https://github.com/naptha/tessdata/tree/gh-pages and https://github.com/naptha/tessdata/blob/gh-pages/LICENSE\nThe Apache-2.0 license text is included in CORE-LICENSE.txt.\nAssets are copied without modification from integrity-pinned npm dependencies.\n";
await writeFile(resolve(target, "NOTICE.txt"), notice);
await writeFile(
  resolve(target, "manifest.json"),
  JSON.stringify(
    {
      schemaVersion: 1,
      assets,
      licenses,
      model: {
        package: "@tesseract.js-data/por",
        version: "1.0.0",
        variant: "4.0.0_best_int",
        packageDeclaredLicense: "MIT",
        upstreamLicense: "Apache-2.0",
        upstream: "https://github.com/naptha/tessdata",
      },
      totalBytes: assets.reduce((sum, asset) => sum + asset.bytes, 0),
    },
    null,
    2,
  ) + "\n",
);
console.log(
  `OCR same-origin assets: ${assets.length} files, ${assets.reduce((sum, asset) => sum + asset.bytes, 0)} bytes (only on first use).`,
);
