import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("bootstrap trata falha de initI18n em tela segura", async () => {
  const main = await read("../main.tsx");
  assert.match(main, /initI18n\(\)[\s\S]*\.catch\(\(error: unknown\)/);
  assert.match(main, /SafeErrorBoundary surface="i18n-bootstrap"/);
  assert.match(main, /BootstrapFailure error=\{error\}/);
  const boundary = await read("../components/errors/SafeErrorBoundary.tsx");
  assert.match(boundary, /reportClientError\(error, this\.props\.surface\)/);
});

test("boundary global e lazy-route impedem branco por render ou chunk", async () => {
  const [main, app, boundary, ptBr, enUs] = await Promise.all([
    read("../main.tsx"),
    read("../app/App.tsx"),
    read("../components/errors/SafeErrorBoundary.tsx"),
    read("../i18n/locales/pt-BR.ts"),
    read("../i18n/locales/en-US.ts"),
  ]);
  assert.match(main, /SafeErrorBoundary surface="application"/);
  assert.match(app, /<SafeErrorBoundary\s+surface="lazy-route"/);
  assert.match(app, /retryLazyState\(current, loader\)/);
  assert.doesNotMatch(app, /location\.reload/);
  assert.match(boundary, /componentDidCatch/);
  assert.match(boundary, /t\("safeError\.body"/);
  assert.match(
    ptBr,
    /body: "[^"]*confirmados no servidor permanecem preservados; revise rascunhos locais[^"]*"/,
  );
  assert.match(
    enUs,
    /body: "[^"]*Server-confirmed data remains preserved; review local drafts[^"]*"/,
  );
  assert.match(boundary, /diagnostic\?\.fingerprint/);
});

test("cliente envia Accept em GET e Content-Type somente quando há body", async () => {
  const api = await read("api.ts");
  assert.match(api, /Accept: "application\/json"/);
  assert.match(api, /options\.body === undefined[\s\S]*"Content-Type"/);
  const headerBlock = api.slice(
    api.indexOf("const headers: Record<string, string>"),
    api.indexOf("let data: T"),
  );
  assert.doesNotMatch(
    headerBlock,
    /Accept: "application\/json",\s*"Content-Type":/,
  );
});
