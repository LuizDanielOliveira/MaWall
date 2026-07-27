import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";

/**
 * GUARDA DA EXCECAO DE AUDITORIA.
 *
 * pnpm-workspace.yaml ignora GHSA-qwww-vcr4-c8h2 (react-router, "RSC Mode CSRF
 * Bypass") porque o advisory e especifico do modo RSC e este projeto e uma SPA
 * pura. A correcao do advisory exige a major 8.3.0.
 *
 * Este teste existe para que a excecao NAO sobreviva a justificativa. Se alguem
 * introduzir RSC, SSR ou framework mode do react-router, ele falha e obriga a
 * revisar a decisao — em vez de a excecao virar tapete permanente.
 */

const webRoot = new URL("../", import.meta.url);
const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

async function walk(directory, out = []) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const child = new URL(`${entry.name}${entry.isDirectory() ? "/" : ""}`, directory);
    if (entry.isDirectory()) await walk(child, out);
    else if (/\.(tsx?|jsx?)$/.test(entry.name) && !/\.(test|spec)\./.test(entry.name)) {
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

test("a excecao esta declarada com o GHSA e a justificativa", async () => {
  const workspace = await read("../../../../pnpm-workspace.yaml");
  assert.match(workspace, /auditConfig:/);
  assert.match(workspace, /GHSA-qwww-vcr4-c8h2/);
  assert.match(
    workspace,
    /react-router-exposure-contract\.test\.mjs/,
    "a excecao precisa apontar para a guarda que a valida",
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
    "RSC detectado — a excecao de auditoria deixou de valer e a major 8.3.0 precisa ser avaliada",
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
    "SSR/framework mode detectado — reavaliar a excecao de auditoria",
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
      `react-router fora de /waiter: ${consumer}. O escopo da excecao pressupoe SPA cliente no subtree do garcom`,
    );
  }
  assert.ok(
    routerConsumers.length > 0,
    "se ninguem mais usa react-router, remova a dependencia e a excecao",
  );
});
