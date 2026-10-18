import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  createRetryableLazySource,
  createRetryableLazyState,
  retryLazyState,
} from "./retryable-lazy.ts";

async function initializeLazy(component) {
  try {
    return component._init(component._payload);
  } catch (thrown) {
    if (thrown && typeof thrown.then === "function") {
      await thrown;
      return component._init(component._payload);
    }
    throw thrown;
  }
}

test("retry creates a fresh React.lazy payload after a cached rejection", async () => {
  let loads = 0;
  const Screen = () => null;
  const loader = async () => {
    loads += 1;
    if (loads === 1) throw new Error("chunk_unavailable");
    return { default: Screen };
  };

  const first = createRetryableLazyState(loader);
  await assert.rejects(initializeLazy(first.Component), /chunk_unavailable/);
  assert.throws(
    () => first.Component._init(first.Component._payload),
    /chunk_unavailable/,
    "React.lazy keeps the rejected first payload",
  );

  const retried = retryLazyState(first, loader);
  assert.notEqual(retried.Component, first.Component);
  assert.equal(retried.generation, 1);
  assert.equal(await initializeLazy(retried.Component), Screen);
  assert.equal(loads, 2);
});

test("shared source keeps ONE lazy identity across mounts while the loader succeeds", async () => {
  // Regressao do loop infinito de Suspense: um lazy() novo por montagem nunca
  // converge quando a tentativa suspensa e descartada antes do commit — cada
  // remontagem recriava um payload pendente (medido no gate de navegador: 101
  // payloads em 12s, fallback para sempre). Enquanto o carregador resolve, a
  // identidade tem de ser a MESMA em todas as aquisicoes.
  let loads = 0;
  const Screen = () => null;
  const source = createRetryableLazySource(async () => {
    loads += 1;
    return { default: Screen };
  });

  const first = source.acquire();
  source.retry();
  assert.equal(
    source.acquire(),
    first,
    "retry nao invalida um payload ainda nao rejeitado",
  );
  assert.equal(await initializeLazy(first), Screen);
  source.retry();
  assert.equal(
    source.acquire(),
    first,
    "identidade estavel depois de resolver",
  );
  assert.equal(loads, 1, "um unico carregamento serve todas as montagens");
});

test("shared source retains a rejection until explicit retry", async () => {
  let loads = 0;
  const Screen = () => null;
  const source = createRetryableLazySource(async () => {
    loads += 1;
    if (loads === 1) throw new Error("chunk_unavailable");
    return { default: Screen };
  });

  const first = source.acquire();
  await assert.rejects(initializeLazy(first), /chunk_unavailable/);
  assert.equal(
    source.acquire(),
    first,
    "rejeicao permanece para o boundary captura-la",
  );
  source.retry();
  const retried = source.acquire();
  assert.notEqual(retried, first, "tentativa explicita descarta a rejeicao");
  assert.equal(await initializeLazy(retried), Screen);
  assert.equal(source.acquire(), retried, "sucesso volta a estabilizar");
  assert.equal(loads, 2);
});

test("route retry recreates the lazy payload without reload or draft-preservation lies", async () => {
  const [app, lazyScreen, boundary, ptBr, enUs] = await Promise.all([
    readFile(new URL("../app/App.tsx", import.meta.url), "utf8"),
    readFile(new URL("./retryable-lazy.ts", import.meta.url), "utf8"),
    readFile(
      new URL("../components/errors/SafeErrorBoundary.tsx", import.meta.url),
      "utf8",
    ),
    readFile(new URL("../i18n/locales/pt-BR.ts", import.meta.url), "utf8"),
    readFile(new URL("../i18n/locales/en-US.ts", import.meta.url), "utf8"),
  ]);

  assert.match(
    app,
    /const \{ screen, retry \} = useSettledLazyScreen\(loader\)/,
  );
  assert.match(app, /onRetry=\{retry\}/);
  assert.match(
    lazyScreen,
    /settledLazyStates\.delete\(loader\);\s*return retryLazyState\(current, loader\)/,
  );
  assert.match(app, /resetKey=\{`\$\{routePath\}:\$\{screen\.generation\}`\}/);
  assert.doesNotMatch(app, /window\.location\.reload|location\.reload/);
  assert.match(boundary, /t\("safeError\.body"/);
  assert.match(
    ptBr,
    /body: "[^"]*confirmados no servidor permanecem preservados; revise rascunhos locais[^"]*"/,
  );
  assert.match(
    enUs,
    /body: "[^"]*Server-confirmed data remains preserved; review local drafts[^"]*"/,
  );
  assert.doesNotMatch(boundary, /dados já digitados não foram apagados/i);
});
