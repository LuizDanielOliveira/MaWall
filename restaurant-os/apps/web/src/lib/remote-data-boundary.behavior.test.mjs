import assert from "node:assert/strict";
import test from "node:test";
import {
  initPtBrI18n,
  registerTsxHooks,
  staticMarkup,
} from "./testing/mount-tsx.mjs";

/**
 * Teste de componente MONTADO do RemoteDataBoundary (o primeiro do painel).
 *
 * Os contratos por regex (`ui-01-honest-remote-contract.test.mjs`) provam que
 * o codigo-fonte tem os ramos; este prova o que o operador VE: a arvore
 * renderizada de cada estado. Sem DOM — ver `testing/mount-tsx.mjs`.
 */
registerTsxHooks();

const { createElement } = await import("react");
const { RemoteDataBoundary } =
  await import("../components/remote-data/RemoteDataBoundary.tsx");
const { deriveRemoteDataState } = await import("./remote-data-state.ts");
await initPtBrI18n();

const EMPTY_TEXT = "nenhum-registro-por-aqui";
const CHILD_TEXT = "conteudo-do-filho";

function mount(state, props = {}) {
  return staticMarkup(
    createElement(
      RemoteDataBoundary,
      {
        state,
        onRetry: () => undefined,
        empty: createElement("p", { className: "is-empty" }, EMPTY_TEXT),
        ...props,
      },
      createElement("section", null, CHILD_TEXT),
    ),
  );
}

test("403 vira estado proprio: texto de permissao, sem botao de tentar de novo", async () => {
  const markup = await mount("forbidden");
  assert.match(markup, /data-remote-state="forbidden"/);
  assert.match(markup, /role="alert"/);
  assert.match(markup, /Você não tem permissão para ver esta área/);
  assert.match(markup, /Peça a quem administra a conta/);
  // Repetir um 403 e um laco sem saida: o botao NAO existe neste estado.
  assert.doesNotMatch(markup, /<button/);
  assert.doesNotMatch(markup, /Tentar novamente/);
  // E nunca com a cara de servidor caido nem de vazio.
  assert.doesNotMatch(markup, /Não foi possível carregar os dados/);
  assert.doesNotMatch(markup, new RegExp(EMPTY_TEXT));
  assert.doesNotMatch(markup, /is-empty/);
});

test("erro nunca renderiza com a classe nem com o texto de vazio", async () => {
  for (const state of ["failed", "unavailable", "forbidden"]) {
    const markup = await mount(state);
    assert.match(markup, /role="alert"/, state);
    assert.doesNotMatch(markup, new RegExp(EMPTY_TEXT), state);
    assert.doesNotMatch(markup, /is-empty|ready-empty|state-ready/, state);
    assert.doesNotMatch(markup, new RegExp(CHILD_TEXT), state);
  }
  const failed = await mount("failed");
  assert.match(failed, /Não foi possível carregar os dados/);
  assert.match(failed, /<button[^>]*>[\s\S]*Tentar novamente/);
});

test("vazio de verdade so aparece com autoridade confirmada", async () => {
  const markup = await mount("ready-empty");
  assert.match(markup, new RegExp(EMPTY_TEXT));
  assert.doesNotMatch(markup, /role="alert"/);
});

test("o kernel classifica 403 como forbidden, 400 como failed e 500 como unavailable", () => {
  const derive = (status) =>
    deriveRemoteDataState({
      signals: [{ isError: true, error: { status } }],
      hasData: false,
      isEmpty: true,
      online: true,
    });
  assert.equal(derive(403), "forbidden");
  assert.equal(derive(400), "failed");
  assert.equal(derive(401), "failed");
  assert.equal(derive(500), "unavailable");
  // Cache nao esconde permissao revogada.
  assert.equal(
    deriveRemoteDataState({
      signals: [{ isError: true, error: { status: 403 }, dataUpdatedAt: 1 }],
      hasData: true,
      isEmpty: false,
      online: true,
    }),
    "forbidden",
  );
});
