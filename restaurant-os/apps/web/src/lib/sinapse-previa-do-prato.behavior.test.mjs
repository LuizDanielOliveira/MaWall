import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  React,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";
import { catalogValue, loadCatalogWithParts } from "./locale-catalog.mjs";

/*
 * A PREVIA DE PRATO NAO SE CONFIRMA (11/10/2026).
 *
 * Em modo so leitura a Sinapse monta o prato inteiro (`plan_dish`) e manda um
 * cartao com status PREVIEW: a ficha, o custo, o CMV e as porcoes, mas nada
 * foi criado e nao existe acao no servidor. O cartao real roda aqui com
 * react-query real: a previa nao tem botao nenhum (nem confirmar, nem
 * cancelar), diz que nada foi criado e leva ao Cardapio; o cartao de acao de
 * verdade continua com o confirmar. As frases existem nos dois idiomas.
 */
const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const h = React.createElement;
const translate = (key) => key;
const formatting = loadComponent("ui/formatters.ts", {
  "../i18n": { __esModule: true, default: { t: translate } },
});
formatting.configureFormatting({
  locale: "pt-BR",
  currency: "BRL",
  timeZone: "America/Sao_Paulo",
});

const requests = [];
const { ChatActionCards } = loadComponent(
  "components/brain/ChatActionCards.tsx",
  {
    "react-i18next": { useTranslation: () => ({ t: translate }) },
    "../../ui/formatters": formatting,
    "../../lib/api": {
      api: {
        request: (path, options) => {
          requests.push([path, options?.method]);
          return Promise.reject(new Error("nao deveria chamar o servidor"));
        },
      },
    },
    "../../lib/operator-error": {
      operatorErrorMessage: (_error, _t, fallback) => fallback,
    },
    "../../ui/press-ember": { emberPointerDown: () => undefined },
  },
);

const dish = {
  tipo: "prato",
  nome: "Lasanha bolonhesa",
  preco: "R$ 54,90",
  partes: ["Massas", "Cozinha"],
  itens: [
    {
      nome: "Massa de lasanha",
      quantidade: "150 g",
      situacao: "estoque",
      nota: "no estoque",
      custo: "R$ 3,60",
    },
  ],
  custo: "R$ 9,60",
  margem: "R$ 45,30",
  cmv: 17,
  porcoes: 25,
  etapas: ["Criando o prato Lasanha bolonhesa", "Salvando a ficha técnica"],
};

const card = (overrides) => ({
  id: "preview:6f1c0d5e-0000-4000-8000-000000000003",
  actionKey: "menu.create_dish",
  status: "PREVIEW",
  titulo: 'Prévia do prato "Lasanha bolonhesa"',
  linhas: ["Preço: R$ 54,90"],
  avisos: ["CMV baixo: confira as quantidades."],
  expiresAt: "2026-10-11T22:42:00.000Z",
  resultado: null,
  link: "/app/menu",
  detalhe: dish,
  ...overrides,
});

async function render(cards) {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  });
  return mount(
    ChatActionCards,
    { token: "token", cards, onChange: () => undefined },
    (child) => h(QueryClientProvider, { client }, child),
  );
}

test("a previa mostra o prato, diz que nada foi criado e nao tem botao", async () => {
  const view = await render([card({})]);
  try {
    const section = view.element.querySelector(".bchat-action");
    assert.equal(section.getAttribute("data-phase"), "preview");
    assert.match(section.textContent, /Lasanha bolonhesa/);
    assert.match(section.textContent, /brain\.chat\.action\.status\.PREVIEW/);
    assert.match(section.textContent, /brain\.chat\.preview\.note/);
    // Nada a confirmar nem a cancelar: nenhum botao no cartao.
    assert.equal(section.querySelectorAll("button").length, 0);
    const link = section.querySelector("a.bchat-action-link");
    assert.equal(link.getAttribute("href"), "/app/menu");
    assert.match(link.textContent, /brain\.chat\.preview\.open/);
    assert.deepEqual(requests, []);
  } finally {
    await view.unmount();
  }
});

test("o cartao de acao de verdade continua com o confirmar", async () => {
  const view = await render([
    card({
      id: "0b5a6c1e-1111-4111-8111-111111111111",
      status: "PROPOSED",
      titulo: 'Criar o prato "Lasanha bolonhesa"',
    }),
  ]);
  try {
    const section = view.element.querySelector(".bchat-action");
    assert.equal(section.getAttribute("data-phase"), "waiting");
    assert.ok(section.querySelector(".bchat-action-confirm"));
    assert.equal(section.querySelector(".bchat-action-preview"), null);
  } finally {
    await view.unmount();
  }
});

test("as frases da previa existem nos dois idiomas", async () => {
  const expected = {
    "pt-BR": { status: "Prévia", open: "Abrir o Cardápio" },
    "en-US": { status: "Preview", open: "Open the Menu" },
  };
  for (const [locale, values] of Object.entries(expected)) {
    const catalog = await loadCatalogWithParts(locale, ["brain"]);
    assert.equal(
      catalogValue(catalog, "brain.chat.action.status.PREVIEW"),
      values.status,
    );
    assert.equal(catalogValue(catalog, "brain.chat.preview.open"), values.open);
    assert.equal(
      typeof catalogValue(catalog, "brain.chat.preview.note"),
      "string",
    );
    for (const step of ["thinkMore", "planDish", "reservations"]) {
      assert.equal(
        typeof catalogValue(catalog, `brain.sinapse.step.${step}`),
        "string",
        `${locale} brain.sinapse.step.${step}`,
      );
    }
  }
});
