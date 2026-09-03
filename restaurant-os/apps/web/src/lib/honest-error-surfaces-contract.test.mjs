import assert from "node:assert/strict";
import { readFileSync as bytesDoArquivo } from "node:fs";
import test from "node:test";

/**
 * Contrato de fonte das "telas honestas" (E3, 02/09/2026): erro nunca com a
 * classe de vazio; 403 com estado proprio; descartar com feedback. Os testes
 * montados (`*.behavior.test.mjs`) provam a arvore; este prova que as telas
 * grandes demais para montar usam o mesmo caminho.
 */
const readFileSync = (alvo, opcoes) => {
  const bruto = bytesDoArquivo(alvo, opcoes);
  return typeof bruto === "string" ? bruto.replace(/\r\n/g, "\n") : bruto;
};
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("SalonView: aplicar E descartar falham em voz alta, sem a classe de vazio", () => {
  const salon = read("../components/floor-map/SalonView.tsx");
  assert.match(salon, /applyMutation\.isError && \(\s*<SalonActionAlert/);
  assert.match(salon, /dismissMutation\.isError && \(\s*<SalonActionAlert/);
  assert.doesNotMatch(
    salon,
    /isError && \(\s*<div className="salon-card-empty"/,
    "erro de escrita nunca usa o estilo de lista vazia",
  );
  assert.doesNotMatch(
    salon,
    /throw new Error\("assistant_authority_unconfirmed"\)/,
  );
});

test("WaiterTables: falha de carga leva o tom de erro, nao o de vazio", () => {
  const tables = read("../waiter/routes/WaiterTables.tsx");
  assert.match(
    tables,
    /<div className="wt-empty wt-empty-error" role="alert">\s*\{t\("waiter\.tables\.loadError"\)\}/,
  );
  assert.doesNotMatch(
    tables,
    /<div className="wt-empty" role="alert">/,
    "o alerta nunca pode ser visualmente identico a 'nenhuma mesa'",
  );
});

test("kernel + boundary: forbidden existe, e no boundary nao tem retry", () => {
  const kernel = read("./remote-data-state.ts");
  const boundary = read("../components/remote-data/RemoteDataBoundary.tsx");
  const strip = read("../components/layout/ShellSignalStrip.tsx");
  assert.match(kernel, /\|\s*"forbidden";/);
  assert.match(kernel, /if \(forbiddenFailure\) return "forbidden";/);
  const forbiddenBranch = boundary.slice(
    boundary.indexOf('if (state === "forbidden")'),
    boundary.indexOf('if (state === "failed" || state === "unavailable")'),
  );
  assert.ok(forbiddenBranch.length > 0, "ramo forbidden vem antes de failed");
  assert.doesNotMatch(forbiddenBranch, /retryButton/);
  assert.match(forbiddenBranch, /remoteData\.forbiddenBody/);
  assert.match(strip, /forbidden: t\("shell\.signals\.dataForbidden"\)/);
  /*
   * O CHIP TAMBEM PRECISA DE TOM PROPRIO, E NAO SO DE ROTULO.
   *
   * ShellSignalStrip monta `shell-signal is-${state}` e vive no `.app-topbar`,
   * FORA de qualquer RemoteDataBoundary: nada o substitui quando a leitura
   * falha. Ate 03/09/2026 este contrato afirmava so o rotulo no TSX, e a folha
   * do chip nao tinha regra para `is-forbidden` — a lasquinha ficava com a
   * borda neutra, byte a byte igual a de "Dados confirmados", no lugar exato
   * onde o operador olha para saber se o numero vale. Antes do estado novo, um
   * 403 caia em `failed` e pintava vermelho: era perda estrita.
   */
  const stripCss = read("../components/layout/shell-signal-strip.css");
  assert.match(stripCss, /\.shell-signal\.is-forbidden\b/);
});

test("catalogos pt-BR e en-US carregam as chaves novas", () => {
  for (const locale of ["pt-BR", "en-US"]) {
    const catalog = read(`../i18n/locales/${locale}.ts`);
    for (const key of [
      "forbidden:",
      "forbiddenBody:",
      "dataForbidden:",
      "dismissError:",
      "authorityUnconfirmed:",
    ]) {
      assert.ok(catalog.includes(key), `${locale} sem ${key}`);
    }
  }
});
