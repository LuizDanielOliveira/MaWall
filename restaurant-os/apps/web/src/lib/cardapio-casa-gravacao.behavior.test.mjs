import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * O SELO DE GRAVACAO DO CAMPO (Cardapio novo, `casa/use-gravacao.ts`): o
 * campo diz "Salvando", "Salvo" ou "Nao foi salvo" com a frase do servidor;
 * espera a vez quando o produto ja grava outra coisa; "Tentar de novo" repete
 * o ultimo envio; e duas gravacoes seguidas no mesmo campo nao deixam a
 * primeira (mais lenta) pintar "Salvo" por cima da ultima. E a recusa do
 * Desfazer no lugar (`useTextosDoDesfazer`) diz o nome curto, com a frase do
 * catalogo pt-BR real, receba o gancho o nome inteiro ou o ja encurtado.
 * So texto e numero nos asserts (nunca elemento React).
 */
registerTsxHooks({
  stubs: {
    "/lib/api.ts": "export const api = {}; export class ApiError extends Error {}",
    // O envio de foto nao entra nestes casos (e a classe de erro dele usa
    // propriedade de parametro, que o carregador sem tipos nao le).
    "/lib/product-media-upload.ts":
      "export const PRODUCT_PHOTO_ACCEPT = 'image/jpeg'; export function validateProductMediaFile() {} export async function uploadProductMedia() { return ''; } export function productUploadErrorKey() { return 'upload'; }",
  },
});
const React = await import("react");
const { useGravacao, useTextosDoDesfazer } = await import("../features/cardapio/casa/use-gravacao.ts");
const { nomeCurto } = await import("../features/cardapio/casa/coluna/alcance.ts");

async function montar(t) {
  const dom = new JSDOM('<div id="root"></div>', { url: "https://mawall.test/app/menu", pretendToBeVisual: true });
  const globais = {
    window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true,
  };
  const antes = new Map(Object.keys(globais).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  for (const [k, v] of Object.entries(globais)) Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  const { createRoot } = await import("react-dom/client");
  const raiz = createRoot(dom.window.document.getElementById("root"));
  const sonda = { atual: null };
  function Sonda({ erro }) {
    sonda.atual = useGravacao(erro);
    return null;
  }
  const desenhar = (erro = null) => React.act(async () => raiz.render(React.createElement(Sonda, { erro })));
  t.after(async () => {
    await React.act(async () => raiz.unmount());
    dom.window.close();
    for (const [k, v] of antes) {
      if (v) Object.defineProperty(globalThis, k, v);
      else delete globalThis[k];
    }
  });
  await desenhar();
  return { sonda, desenhar };
}

const estadoDe = (sonda) => sonda.atual.gravacao?.estado ?? "nenhum";

test("gravar: Salvando, depois Salvo; recusa vira Nao foi salvo com a frase do servidor", async (t) => {
  const { sonda, desenhar } = await montar(t);
  assert.equal(estadoDe(sonda), "nenhum");
  let soltar;
  const pendente = new Promise((resolver) => (soltar = resolver));
  let promessa;
  await React.act(async () => {
    promessa = sonda.atual.gravar(() => pendente);
  });
  assert.equal(estadoDe(sonda), "gravando");
  await React.act(async () => {
    soltar(true);
    await promessa;
  });
  assert.equal(estadoDe(sonda), "salvo");

  await desenhar("O nome ja existe nesta loja.");
  await React.act(async () => {
    await sonda.atual.gravar(async () => false);
  });
  assert.equal(estadoDe(sonda), "erro");
  assert.equal(sonda.atual.gravacao.mensagem, "O nome ja existe nesta loja.");
});

test("tentar de novo repete o ultimo envio", async (t) => {
  const { sonda } = await montar(t);
  let chamadas = 0;
  await React.act(async () => {
    await sonda.atual.gravar(async () => {
      chamadas += 1;
      return chamadas > 1;
    });
  });
  assert.equal(estadoDe(sonda), "erro");
  await React.act(async () => {
    sonda.atual.tentar();
    await new Promise((fim) => setTimeout(fim, 10));
  });
  assert.equal(chamadas, 2);
  assert.equal(estadoDe(sonda), "salvo");
});

test("espera a vez quando o produto ja esta gravando outra coisa", async (t) => {
  const { sonda } = await montar(t);
  let livre = false;
  let gravou = false;
  let promessa;
  await React.act(async () => {
    promessa = sonda.atual.gravar(async () => {
      gravou = true;
      return true;
    }, () => livre);
  });
  await new Promise((fim) => setTimeout(fim, 200));
  assert.equal(gravou, false, "gravou antes da vez");
  livre = true;
  await React.act(async () => {
    await promessa;
  });
  assert.equal(gravou, true);
  assert.equal(estadoDe(sonda), "salvo");
});

test("duas gravacoes seguidas: a ultima decide o selo", async (t) => {
  const { sonda } = await montar(t);
  let soltarPrimeira;
  const primeira = new Promise((resolver) => (soltarPrimeira = resolver));
  let p1;
  let p2;
  await React.act(async () => {
    p1 = sonda.atual.gravar(() => primeira);
  });
  await React.act(async () => {
    p2 = sonda.atual.gravar(async () => false);
    await p2;
  });
  assert.equal(estadoDe(sonda), "erro");
  await React.act(async () => {
    soltarPrimeira(true);
    await p1;
  });
  assert.equal(estadoDe(sonda), "erro", "a primeira, mais lenta, pintou Salvo por cima da ultima");
});

/* O i18next com a parte "cardapio" REAL do pt-BR: o teste le a frase que o dono le. */
async function iniciarCatalogo() {
  const { default: i18next } = await import("i18next");
  const { initReactI18next } = await import("react-i18next");
  const { default: cardapio } = await import("../i18n/locales/parts/pt-BR.cardapio.ts");
  if (!i18next.isInitialized) {
    await i18next.use(initReactI18next).init({
      lng: "pt-BR",
      fallbackLng: false,
      resources: { "pt-BR": { translation: {} } },
      interpolation: { escapeValue: false },
      react: { useSuspense: false },
    });
  }
  i18next.addResourceBundle("pt-BR", "translation", cardapio, true, true);
  await i18next.changeLanguage("pt-BR");
}

/** A frase da recusa do Desfazer para `nome`, lida pelo gancho de verdade. */
async function recusaPara(nome) {
  const { renderToString } = await import("react-dom/server");
  let recusado;
  function Sonda() {
    recusado = useTextosDoDesfazer(nome).recusado;
    return null;
  }
  renderToString(React.createElement(Sonda));
  return recusado;
}

/* O nome entre "desfazer: " e " mudou depois" (a frase tem acento; o teste fica em ASCII). */
const nomeDaRecusa = (frase) => /: (.+) mudou depois\./.exec(frase ?? "")?.[1] ?? null;

test("a recusa do Desfazer diz o nome curto, sem cada area lembrar de encurtar", async () => {
  await iniciarCatalogo();
  const inteiro = "Pizza Tradicional Grande (8 pedacos) - 1 ou 2 sabores";
  const frase = await recusaPara(inteiro);
  assert.ok(typeof frase === "string" && frase.endsWith("mudou depois. Confira e mude de novo."), `a frase real do catalogo: ${frase}`);
  assert.equal(nomeDaRecusa(frase), "Pizza Tradicional Grande", "a recusa mostra so o nome curto");
  assert.ok(!frase.includes("8 pedacos") && !frase.includes("sabores"), "nem os parenteses nem o detalhe depois do traco");

  /* Quem ja passa nomeCurto(nome) continua certo: o mesmo nome, nas duas portas. */
  assert.equal(await recusaPara(nomeCurto(inteiro)), frase);
  /* O "por 5" antes dos parenteses sai de uma vez (nomeCurto e idempotente; o gancho chama uma vez so). */
  const comPreco = "Coca por 5 (lata)";
  assert.equal(nomeDaRecusa(await recusaPara(comPreco)), "Coca");
  assert.equal(await recusaPara(nomeCurto(comPreco)), await recusaPara(comPreco));
  /* Dois precos no fim ficam os dois, nas duas portas (nunca so "X"). */
  const doisPrecos = "Esfiha a 2 por 5";
  assert.equal(nomeDaRecusa(await recusaPara(doisPrecos)), doisPrecos);
  assert.equal(await recusaPara(nomeCurto(doisPrecos)), await recusaPara(doisPrecos));

  /* Sem nome (o lote), nao ha frase de recusa. */
  assert.equal(await recusaPara(undefined), undefined);
});
