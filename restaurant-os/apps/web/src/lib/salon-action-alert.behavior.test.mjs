import assert from "node:assert/strict";
import test from "node:test";
import {
  initPtBrI18n,
  registerTsxHooks,
  staticMarkup,
} from "./testing/mount-tsx.mjs";

/**
 * Falha de escrita no salao (aplicar/descartar sugestao) MONTADA: a arvore
 * precisa ser um alerta, nunca o cinza de "nenhum item", e a string interna
 * `assistant_authority_unconfirmed` nunca pode chegar ao operador.
 */
registerTsxHooks();

const { createElement } = await import("react");
const { SalonActionAlert } =
  await import("../components/floor-map/SalonActionAlert.tsx");
const { ApiError } = await import("./api-error.ts");
await initPtBrI18n();

const mount = (error, fallbackKey) =>
  staticMarkup(createElement(SalonActionAlert, { error, fallbackKey }));

test("string interna vira frase do catalogo, com role=alert e sem classe de vazio", async () => {
  const markup = await mount(
    new Error("assistant_authority_unconfirmed"),
    "floor.brain.applyError",
  );
  assert.match(markup, /role="alert"/);
  assert.match(markup, /salon-action-alert/);
  assert.match(markup, /A Sinapse ainda não confirmou os dados desta sugestão/);
  assert.doesNotMatch(markup, /assistant_authority_unconfirmed/);
  assert.doesNotMatch(markup, /salon-card-empty/);
});

test("descartar que falha tem feedback proprio; Error generico nunca vaza a mensagem", async () => {
  const markup = await mount(
    new TypeError("segredo interno do fetch"),
    "floor.brain.dismissError",
  );
  assert.match(markup, /Não foi possível descartar a sugestão/);
  assert.doesNotMatch(markup, /segredo interno/);
});

test("frase do servidor (ApiError) e a unica que atravessa", async () => {
  const markup = await mount(
    new ApiError("Mesa 12 já foi liberada por outro operador.", 409, null),
    "floor.brain.applyError",
  );
  assert.match(markup, /Mesa 12 já foi liberada/);
  assert.doesNotMatch(markup, /Não foi possível aplicar/);
});
