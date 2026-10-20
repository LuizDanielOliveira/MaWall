import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";

/**
 * CONTRATO DE EXPOSICAO DO REACT ROUTER.
 *
 * react-router 7.18.4 preserva a correcao de GHSA-qwww-vcr4-c8h2 entregue em
 * 7.18.2 e a validacao de origens/URLs de 7.18.3, sem excecao de auditoria.
 * Tambem corrige escapes de redirects RSC e transicoes indevidas durante
 * hydration/revalidate. Patch revisado em 20/10/2026 nas fontes oficiais:
 * https://github.com/remix-run/react-router/releases/tag/react-router@7.18.4
 * https://github.com/remix-run/react-router/security/advisories/GHSA-qwww-vcr4-c8h2
 * Este projeto continua sendo uma SPA pura, sem
 * RSC/SSR/framework mode; as guardas abaixo preservam esse limite arquitetural
 * como defesa em profundidade, nao como justificativa para suprimir advisory.
 *
 * Se alguem introduzir RSC, SSR ou framework mode, este teste obriga a revisar
 * explicitamente a superficie e os cenarios de seguranca do roteador.
 */

const webRoot = new URL("../", import.meta.url);
const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

async function walk(directory, out = []) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const child = new URL(
      `${entry.name}${entry.isDirectory() ? "/" : ""}`,
      directory,
    );
    if (entry.isDirectory()) await walk(child, out);
    else if (
      /\.(tsx?|jsx?)$/.test(entry.name) &&
      !/\.(test|spec)\./.test(entry.name)
    ) {
      out.push(child);
    }
  }
  return out;
}

const sources = await walk(webRoot);
const contents = await Promise.all(
  sources.map(async (url) => ({ url, text: await readFile(url, "utf8") })),
);

const label = (url) => decodeURIComponent(url.pathname).split("/src/").pop();

test("a dependencia corrigida esta fixada sem excecao de auditoria", async () => {
  const workspace = await read("../../../../pnpm-workspace.yaml");
  const manifest = JSON.parse(await read("../../package.json"));

  assert.equal(
    manifest.dependencies["react-router-dom"],
    "7.18.4",
    "react-router-dom precisa permanecer no patch 7.18.4 revisado ou ser atualizado conscientemente",
  );
  assert.doesNotMatch(
    workspace,
    /GHSA-qwww-vcr4-c8h2/,
    "o advisory corrigido nao pode voltar como excecao de auditoria",
  );
});

test("o projeto nao usa RSC do react-router", () => {
  const offenders = contents.filter(({ text }) =>
    /react-router\/rsc|unstable_RSC|RSCHydratedRouter|createCallServer|@vitejs\/plugin-rsc/.test(
      text,
    ),
  );
  assert.deepEqual(
    offenders.map(({ url }) => label(url)),
    [],
    "RSC detectado — revisar a superficie e os cenarios de seguranca do react-router",
  );
});

test("o projeto nao usa SSR nem framework mode do react-router", () => {
  const offenders = contents.filter(({ text }) =>
    /StaticRouterProvider|createStaticHandler|createStaticRouter|renderToPipeableStream|renderToReadableStream|react-router\/dom\/server|@react-router\/(node|express|serve|dev)/.test(
      text,
    ),
  );
  assert.deepEqual(
    offenders.map(({ url }) => label(url)),
    [],
    "SSR/framework mode detectado — revisar a superficie e os cenarios de seguranca do react-router",
  );
});

test("a navegacao roteada continua confinada ao subtree /waiter", () => {
  const routerConsumers = contents
    .filter(({ text }) => /from "react-router(-dom)?"/.test(text))
    .map(({ url }) => label(url))
    .sort();

  for (const consumer of routerConsumers) {
    assert.ok(
      consumer.startsWith("waiter/"),
      `react-router fora de /waiter: ${consumer}. O contrato pressupoe SPA cliente no subtree do garcom`,
    );
  }
  assert.ok(
    routerConsumers.length > 0,
    "se ninguem mais usa react-router, remova a dependencia",
  );
});
