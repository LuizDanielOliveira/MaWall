#!/usr/bin/env node
/**
 * O carimbo de release dos DOIS frontends publicados, verificado no ARTEFATO.
 *
 * POR QUE NO ARTEFATO E NAO NO CODIGO. Um contrato que le `vite.config.ts` e
 * afirma "a linha existe" passa mesmo quando o plugin nao roda — `apply:
 * 'build'`, ordem de plugins, um `emitFile` que perdeu o nome do arquivo. O
 * unico jeito de provar que o carimbo chega ao cliente e abrir o `dist` que
 * seria publicado e ler o que ha dentro dele. Por isso este gate roda DEPOIS do
 * `pnpm build`, junto dos outros gates de qualidade do frontend.
 *
 * O QUE ELE AFIRMA, por artefato:
 *  1. `dist/version.json` existe e tem exatamente `{service, commit, builtAt,
 *     configFingerprint}` — nem uma chave a mais, nem a menos;
 *  2. `configFingerprint` esta no formato publicado (`sha256:<16 hex>`). Ate
 *     07/08/2026 este campo simplesmente NAO EXISTIA nos dois manifestos, e
 *     trocar `VITE_API_URL` ou a CSP no painel sem rebuild passava
 *     despercebido: o commit continuava o mesmo porque o commit realmente nao
 *     mudava;
 *  3. o `index.html` carrega as MESMAS tres marcas em `<meta>` (`app-commit`,
 *     `app-built-at`, `app-config-fingerprint`) e elas batem com o JSON. Sao
 *     dois caminhos independentes de emissao no mesmo plugin: se um deles
 *     quebrar, este cruzamento e quem conta.
 *
 * O gate NAO opina sobre QUAL commit deveria estar ali — isso e trabalho da
 * sonda `check-published-sha.mjs`, que fala com producao e nao pode derrubar o
 * CI por um fato sobre a nuvem.
 */

import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { versionManifestProblems } from "./lib/release-identity.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const ARTIFACTS = [
  {
    id: "admin",
    service: "restaurant-os-web",
    dist: "apps/web/dist",
  },
  {
    id: "storefront",
    service: "restaurant-os-menu",
    dist: "apps/menu/dist",
  },
];

const failures = [];

for (const artifact of ARTIFACTS) {
  const manifestPath = `${artifact.dist}/version.json`;
  let manifest;
  try {
    manifest = JSON.parse(await readFile(resolve(root, manifestPath), "utf8"));
  } catch (error) {
    failures.push(
      `${artifact.id}: ${manifestPath} ausente ou ilegivel (${message(error)}). ` +
        "Rode `pnpm build` antes deste gate — um gate que passa sem artefato nao prova nada.",
    );
    continue;
  }

  for (const problem of versionManifestProblems(manifest, {
    expectedService: artifact.service,
  })) {
    failures.push(`${artifact.id}: ${manifestPath}: ${problem}`);
  }

  let html;
  try {
    html = await readFile(resolve(root, `${artifact.dist}/index.html`), "utf8");
  } catch (error) {
    failures.push(
      `${artifact.id}: ${artifact.dist}/index.html ausente (${message(error)})`,
    );
    continue;
  }

  for (const [metaName, manifestKey] of [
    ["app-commit", "commit"],
    ["app-built-at", "builtAt"],
    ["app-config-fingerprint", "configFingerprint"],
  ]) {
    const meta = metaContent(html, metaName);
    if (meta === null) {
      failures.push(
        `${artifact.id}: index.html nao carrega <meta name="${metaName}">`,
      );
      continue;
    }
    // `commit: null` vira string vazia na meta tag — o HTML nao tem null.
    const expected = manifest[manifestKey] ?? "";
    if (meta !== String(expected)) {
      failures.push(
        `${artifact.id}: <meta name="${metaName}"> = ${JSON.stringify(meta)} ` +
          `diverge de version.json.${manifestKey} = ${JSON.stringify(expected)}`,
      );
    }
  }
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL ${failure}`);
  console.error(
    `\nFAIL release identity: ${failures.length} problema(s). ` +
      "Sem carimbo integro nenhuma sonda consegue dizer o que esta publicado.",
  );
  process.exit(1);
}

console.log(
  `PASS release identity: ${ARTIFACTS.map((artifact) => artifact.id).join(" e ")} ` +
    "carimbam service, commit, builtAt e configFingerprint em version.json e no index.html.",
);

function metaContent(html, name) {
  const pattern = new RegExp(
    `<meta\\s+name="${name}"\\s+content="([^"]*)"\\s*/?>`,
    "i",
  );
  const match = html.match(pattern);
  return match ? match[1] : null;
}

function message(error) {
  return error instanceof Error ? error.message : String(error);
}
