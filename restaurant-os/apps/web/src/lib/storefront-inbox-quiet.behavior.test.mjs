import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { JSDOM } from "jsdom";
import { initPtBrI18n, registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * A CAIXA DOS PEDIDOS DO LINK, QUIETA, VIRA UMA LINHA — e nao perde nada.
 *
 * Vazia, a caixa era um cartao de 190 px no alto de /app/orders e fazia a tela
 * de operacao rolar. Agora, sem nada esperando AGORA, ela e uma linha. Montada
 * de verdade (React + jsdom + react-query + catalogo pt-BR real), com a API e a
 * sessao como dubles, este arquivo prova:
 *  - SEM NADA NAS DUAS LISTAS ela nao desenha nada (Onda 1, acabamento): a
 *    linha quieta repetia "Agora / Agendados" logo abaixo das abas da Central
 *    e gastava ~65 px da fila. Saber que a loja esta recebendo continua a um
 *    olhar, agora pela pilula da loja no cabecalho (store-status-pill.behavior),
 *    e o leitor de tela continua ouvindo a chegada pela regiao de anuncio;
 *  - quieta com agendado: titulo, as duas abas e o vazio CURTO (a frase
 *    inteira no `title`), nessa ordem no DOM, sem cartao nenhum;
 *  - agendado com pedido fica a UM toque: a aba mostra a contagem, o toque
 *    abre o cartao com os pedidos, e o botao da aba e o MESMO no (foco fica);
 *  - pedido esperando agora abre o cartao inteiro (selo, cartao, aceitar);
 *  - falha dura abre o cartao com o bloco de falha, e nunca o vazio;
 *  - carregando, nada aparece (e nada afirma fila vazia);
 *  - aceite sem corrida esvazia a fila e mesmo assim abre o cartao (o aviso
 *    precisa de espaco), com o vazio longo; "Entendi" some com tudo.
 */

registerTsxHooks({
  stubs: {
    "/lib/api.ts":
      "export const api = { storefront: new Proxy({}, { get: (_, method) => (...args) => globalThis.__inboxApi(String(method), args) }) };",
    "/auth/use-auth.ts":
      "export function useAuth() { return { user: { permissions: globalThis.__inboxPermissions } }; }",
    "/components/remote-data/use-online-status.ts":
      "export function useOnlineStatus() { return true; }",
  },
});
// Os fatos do ticket (`public-ticket-facts.ts`, extraidos da caixa na Onda 2)
// leem a origem publica do Vite no topo do modulo.
registerHooks({
  load(url, context, nextLoad) {
    const result = nextLoad(url, context);
    if (
      !url.endsWith("/features/commerce/StorefrontInbox.tsx") &&
      !url.endsWith("/features/commerce/public-ticket-facts.ts")
    ) {
      return result;
    }
    return {
      ...result,
      source: String(result.source)
        .replaceAll("import.meta.env.VITE_STOREFRONT_ORIGIN", '"https://loja.test"')
        .replaceAll("import.meta.env.DEV", "false"),
    };
  },
});

const React = await import("react");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { configureFormatting } = await import("../ui/formatters.ts");
await initPtBrI18n();
configureFormatting({ locale: "pt-BR", currency: "BRL", timeZone: "America/Sao_Paulo" });
const { StorefrontInbox } = await import("../features/commerce/StorefrontInbox.tsx");

const PODE_PAUSAR = ["order.view", "branch.manage"];

function ticket(id, extra = {}) {
  const criado = Date.now() - 3 * 60_000;
  return {
    id,
    status: "PENDING",
    customerName: `Cliente ${id}`,
    customerPhone: "11999990000",
    customerNote: null,
    itemsSnapshot: [{ productId: "p1", name: "X-Burger", quantity: 1, note: null }],
    subtotalCents: 3000,
    totalCents: 3000,
    createdAt: new Date(criado).toISOString(),
    expiresAt: new Date(criado + 60 * 60_000).toISOString(),
    channel: "TAKEAWAY",
    ...extra,
  };
}

async function montar(t, { agora, agendados = async () => [], horario = async () => ({ pause: null }), acoes = {} }) {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', {
    url: "https://mawall.test/app/orders",
    pretendToBeVisual: true,
  });
  const chamadas = [];
  const globals = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    Node: dom.window.Node,
    IS_REACT_ACT_ENVIRONMENT: true,
    __inboxPermissions: PODE_PAUSAR,
    __inboxApi: (method, args) => {
      chamadas.push([method, args]);
      if (method === "inbox") return args[2] === "scheduled" ? agendados() : agora();
      if (method === "openingHours") return horario();
      if (acoes[method]) return acoes[method](...args);
      throw new Error(`chamada inesperada: ${method}`);
    },
  };
  const originais = new Map(
    Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
  );
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
  });
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(dom.window.document.getElementById("root"));
  await React.act(async () => {
    root.render(
      React.createElement(
        QueryClientProvider,
        { client: queryClient },
        React.createElement(StorefrontInbox, { token: "tok", canReview: true, storeSlug: "loja" }),
      ),
    );
  });
  t.after(async () => {
    await React.act(async () => root.unmount());
    queryClient.clear();
    dom.window.close();
    for (const [key, original] of originais) {
      if (original) Object.defineProperty(globalThis, key, original);
      else delete globalThis[key];
    }
  });
  const document = dom.window.document;
  const flush = () => React.act(async () => new Promise((done) => setTimeout(done, 0)));
  const esperar = async (condicao, mensagem) => {
    for (let i = 0; i < 60; i += 1) {
      if (condicao()) return;
      await flush();
    }
    assert.ok(condicao(), mensagem);
  };
  const secao = () => document.querySelector("section.sfi");
  const botao = (texto) =>
    [...document.querySelectorAll("button")].find((node) => node.textContent.trim().startsWith(texto));
  const clicar = async (elemento) => {
    assert.ok(elemento, "o controle existe");
    await React.act(async () => elemento.click());
    await flush();
  };
  return { document, secao, botao, clicar, esperar, flush, chamadas, queryClient };
}

const segue = (antes, depois) =>
  Boolean(antes.compareDocumentPosition(depois) & 4 /* DOCUMENT_POSITION_FOLLOWING */);

test("agendados com cache vazio e refetch 503 abrem aviso com retry, sem desaparecer na linha quieta", async (t) => {
  let indisponivel = false;
  const h = await montar(t, {
    agora: async () => [],
    agendados: async () => {
      if (indisponivel) throw Object.assign(new Error("Indisponivel"), { status: 503 });
      return [];
    },
  });
  await h.esperar(() => h.queryClient.getQueryData(["storefront-inbox", "scheduled"]) !== undefined, "agendados nao carregaram");
  await h.esperar(() => h.secao()?.classList.contains("sfi--silent"), "as duas listas vazias ainda desenham a faixa");
  indisponivel = true;
  await React.act(async () => {
    await h.queryClient.refetchQueries({ queryKey: ["storefront-inbox", "scheduled"] });
  });
  // A falha do agendado nao pode sumir junto com a faixa: ela volta a aparecer.
  await h.esperar(() => h.botao("Agendados"), "falha do agendado ficou silenciosa");
  await h.clicar(h.botao("Agendados"));
  await h.esperar(() => h.document.querySelector(".sfi__degraded"), "falha do agendado ficou silenciosa");
  assert.ok(!h.secao().classList.contains("sfi--quiet"));
  assert.equal(h.document.querySelector(".sfi__empty"), null);
  const retry = h.document.querySelector(".sfi__degraded button");
  assert.ok(retry && !retry.disabled);
  indisponivel = false;
  await h.clicar(retry);
  await h.esperar(() => h.secao()?.classList.contains("sfi--silent"), "retry nao restaurou a resposta fresca");
  assert.equal(Boolean(h.document.querySelector(".sfi__degraded")), false);
});

test("as duas listas vazias: a faixa nao desenha nada, so a regiao de anuncio", async (t) => {
  const h = await montar(t, { agora: async () => [] });
  await h.esperar(
    () => h.queryClient.getQueryData(["storefront-inbox", "scheduled"]) !== undefined,
    "agendados nao carregaram",
  );
  await h.flush();

  const secao = h.secao();
  assert.ok(secao.classList.contains("sfi--silent"), "sem pedido nas duas listas a faixa ainda aparece");
  // Nada visivel: nem titulo, nem abas, nem vazio, nem cartao, nem pausa.
  for (const seletor of [".sfi__title", ".sfi__tabs", ".sfi__empty", ".sfi__card", ".sfi__badge", ".sfi__pause"]) {
    assert.equal(Boolean(secao.querySelector(seletor)), false, `${seletor} apareceu na faixa quieta`);
  }
  // So a regiao de anuncio, vazia e fora da tela.
  const anuncio = secao.querySelector('[role="status"]');
  assert.ok(anuncio, "a regiao de anuncio sumiu");
  assert.ok(anuncio.classList.contains("sr-only"));
  assert.equal(anuncio.textContent, "");
  assert.equal(secao.children.length, 1);
  assert.equal(
    h.chamadas.some(([method]) => method === "openingHours"),
    false,
    "a faixa nao consulta o horario da loja (quem diz se ela recebe e a pilula)",
  );
});

test("pedido que chega com a faixa quieta e anunciado no MESMO no de anuncio", async (t) => {
  let fila = [];
  const h = await montar(t, { agora: async () => fila });
  await h.esperar(() => h.secao()?.classList.contains("sfi--silent"), "a faixa nao ficou quieta");
  const anuncio = h.secao().querySelector('[role="status"]');
  fila = [ticket("n1")];
  await React.act(async () => {
    await h.queryClient.refetchQueries({ queryKey: ["storefront-inbox"] });
  });
  await h.esperar(() => h.document.querySelector(".sfi__card"), "o pedido nao chegou");
  assert.ok(anuncio.isConnected, "a regiao de anuncio foi trocada: o leitor de tela nao ouve a chegada");
  assert.equal(anuncio.textContent, "Pedidos do link 1");
});

test("agendado com pedido fica a um toque: a contagem aparece e o toque abre o cartao", async (t) => {
  const quando = new Date(Date.now() + 26 * 60 * 60_000).toISOString();
  const h = await montar(t, {
    agora: async () => [],
    agendados: async () => [ticket("s1", { scheduledFor: quando }), ticket("s2", { scheduledFor: quando })],
  });
  await h.esperar(
    () => h.document.querySelector(".sfi__tab .sfi__tab-count"),
    "a contagem de agendados nao chegou na linha",
  );
  assert.ok(h.secao().classList.contains("sfi--quiet"));
  const aba = [...h.document.querySelectorAll('[role="tab"]')].find((node) =>
    node.textContent.startsWith("Agendados"),
  );
  assert.equal(aba.querySelector(".sfi__tab-count").textContent, "2");

  aba.focus();
  await h.clicar(aba);
  await h.esperar(() => h.document.querySelectorAll(".sfi__card").length === 2, "o toque nao abriu os agendados");
  assert.ok(!h.secao().classList.contains("sfi--quiet"), "com pedido agendado aberto o cartao volta inteiro");
  assert.equal(h.document.querySelectorAll(".sfi__locked").length, 2);
  assert.ok(h.document.querySelector(".sfi__lead"), "a frase que explica a aba voltou");
  assert.ok(aba.isConnected, "a aba precisa ser o MESMO no nos dois desenhos");
  assert.equal(h.document.activeElement, aba, "o foco fica na aba tocada");
  assert.equal(aba.getAttribute("aria-selected"), "true");

  const agoraAba = [...h.document.querySelectorAll('[role="tab"]')].find((node) =>
    node.textContent.startsWith("Agora"),
  );
  await h.clicar(agoraAba);
  await h.esperar(() => h.secao().classList.contains("sfi--quiet"), "voltar para Agora vazio nao devolveu a linha");
});

test("pedido esperando agora abre o cartao inteiro", async (t) => {
  const h = await montar(t, { agora: async () => [ticket("n1")] });
  await h.esperar(() => h.document.querySelector(".sfi__card"), "o pedido nao chegou");
  const secao = h.secao();
  assert.ok(!secao.classList.contains("sfi--quiet"));
  assert.equal(secao.querySelector(".sfi__badge").textContent, "1");
  assert.ok(h.botao("Aceitar"), "o cartao aberto perdeu o aceite");
  assert.ok(h.botao("Recusar"));
  assert.equal(secao.querySelector(".sfi__empty"), null);
});

test("falha dura abre o cartao com a falha, e nunca o vazio", async (t) => {
  const h = await montar(t, {
    agora: async () => {
      throw Object.assign(new Error("fora"), { kind: "unavailable", status: 500 });
    },
  });
  await h.esperar(() => h.document.querySelector(".sfi__load-failed"), "a falha nao apareceu");
  assert.ok(!h.secao().classList.contains("sfi--quiet"));
  assert.equal(h.document.querySelector(".sfi__load-failed").getAttribute("role"), "alert");
  assert.equal(h.document.querySelector(".sfi__empty"), null);
});

test("carregando: nada aparece e nada afirma fila vazia", async (t) => {
  const h = await montar(t, { agora: () => new Promise(() => {}) });
  await h.esperar(() => h.secao(), "a caixa nao montou");
  for (let i = 0; i < 5; i += 1) await h.flush();
  assert.ok(h.secao().classList.contains("sfi--silent"));
  assert.equal(Boolean(h.document.querySelector(".sfi__empty")), false, "vazio sem sucesso fresco");
});

test("aceite sem corrida esvazia a fila e abre o cartao para o aviso; Entendi some com a faixa", async (t) => {
  let fila = [ticket("d1", { channel: "DELIVERY" })];
  const h = await montar(t, {
    agora: async () => fila,
    acoes: {
      accept: async (_token, ticketId) => {
        fila = [];
        return { ticketId, orderId: "ord-1", deliveryCreated: false };
      },
    },
  });
  await h.esperar(() => h.botao("Aceitar"), "o pedido nao chegou");
  await h.clicar(h.botao("Aceitar"));
  await h.esperar(
    () => h.document.querySelector(".sfi__norun") && h.document.querySelector(".sfi__empty"),
    "o aviso de corrida ou o vazio nao apareceram",
  );
  assert.ok(!h.secao().classList.contains("sfi--quiet"), "o aviso precisa do cartao aberto");
  assert.match(h.document.querySelector(".sfi__empty").textContent, /Os que chegarem pelo link/);

  await h.clicar(h.botao("Entendi"));
  await h.esperar(() => h.secao().classList.contains("sfi--silent"), "Entendi nao devolveu a faixa quieta");
  assert.equal(Boolean(h.document.querySelector(".sfi__empty")), false);
});
