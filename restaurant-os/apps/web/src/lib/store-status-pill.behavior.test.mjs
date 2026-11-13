import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { initPtBrI18n, registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * A PILULA DA LOJA: o estado da loja online e a pausa de emergencia.
 *
 * A pausa morava na faixa dos pedidos do link e subiu para a linha de acoes
 * de Pedidos. Montada de verdade (React + jsdom + react-query + catalogo
 * pt-BR real), com a API e a sessao como dubles, este arquivo prova:
 *  - recebendo: a pilula diz "Recebendo pedidos" e abre as tres pausas;
 *  - pausar chama a API com os minutos, e a pilula passa a dizer ate quando,
 *    com o motivo e o caminho de volta, que chama a API com zero;
 *  - sem a permissao, nada aparece e nada e consultado;
 *  - carregando, nada e afirmado; com erro de leitura, oferece "Pausar loja"
 *    sem dizer que a loja esta recebendo;
 *  - a falha da pausa aparece na propria pilula, sem toast.
 */

registerTsxHooks({
  stubs: {
    "/lib/api.ts":
      "export const api = { storefront: new Proxy({}, { get: (_, method) => (...args) => globalThis.__pillApi(String(method), args) }), shiftCurrent: (...args) => globalThis.__pillApi('shiftCurrent', args) };",
    "/auth/use-auth.ts":
      "export function useAuth() { return { user: { permissions: globalThis.__pillPermissions } }; }",
  },
});

const React = await import("react");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { configureFormatting } = await import("../ui/formatters.ts");
await initPtBrI18n();
configureFormatting({ locale: "pt-BR", currency: "BRL", timeZone: "America/Sao_Paulo" });
const { StoreStatusPill } = await import("../features/commerce/StoreStatusPill.tsx");

// `shift.view`: sem grade, quem abre a loja e o turno (4d), e a pilula o le.
const PODE_PAUSAR = ["order.view", "branch.manage", "shift.view"];
const TURNO_ABERTO = async () => ({ shift: { id: "s1", status: "OPEN" } });

async function montar(t, { horario = async () => ({ pause: null }), acoes = {}, permissoes = PODE_PAUSAR, turno = TURNO_ABERTO } = {}) {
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
    __pillPermissions: permissoes,
    __pillApi: (method, args) => {
      chamadas.push([method, args]);
      if (method === "openingHours") return horario();
      if (method === "shiftCurrent") return turno();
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
        React.createElement(StoreStatusPill, { token: "tok", canReview: true }),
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
  const pilula = () => document.querySelector("details.orders-store");
  const resumo = () => document.querySelector("details.orders-store > summary");
  const botao = (texto) =>
    [...document.querySelectorAll("button")].find((node) => node.textContent.trim().startsWith(texto));
  const clicar = async (elemento) => {
    assert.ok(elemento, "o controle existe");
    await React.act(async () => elemento.click());
    await flush();
  };
  return { document, pilula, resumo, botao, clicar, esperar, flush, chamadas };
}

test("recebendo: a pilula diz o estado e abre as tres pausas", async (t) => {
  const h = await montar(t);
  // Sem grade, o turno aberto chega numa segunda leitura (4d).
  await h.esperar(
    () => h.pilula() && h.resumo().textContent.trim() === "Recebendo pedidos",
    "a pilula nao montou dizendo recebendo",
  );
  assert.equal(h.pilula().querySelector(".orders-store-dot").dataset.state, "receiving");
  await h.clicar(h.resumo());
  assert.equal(h.pilula().open, true);
  const grupo = h.pilula().querySelector(".orders-store-body");
  assert.equal(grupo.querySelector(".orders-store-title").textContent, "Pausar loja");
  assert.match(grupo.querySelector(".orders-store-text").textContent, /^Para de aceitar pedidos novos pelo link/);
  assert.deepEqual(
    [...grupo.querySelectorAll("button")].map((node) => node.textContent.trim()),
    ["15 min", "30 min", "60 min"],
  );
});

test("pausar mostra ate quando, o motivo e o caminho de volta", async (t) => {
  const ate = new Date(Date.now() + 15 * 60_000).toISOString();
  let pausada = null;
  const h = await montar(t, {
    horario: async () => ({ pause: pausada }),
    acoes: {
      pause: async (_token, minutes, reason) => {
        pausada = minutes > 0 ? { until: ate, reason } : null;
        return { pause: pausada };
      },
    },
  });
  await h.esperar(() => h.pilula(), "a pilula nao montou");
  await h.clicar(h.resumo());
  await h.clicar(h.botao("15 min"));
  await h.esperar(() => /^Loja pausada/.test(h.resumo().textContent.trim()), "a pausa vigente nao apareceu");
  const pedido = h.chamadas.find(([method]) => method === "pause");
  assert.equal(pedido[1][1], 15);
  assert.equal(pedido[1][2], "Pausa de emergência pela tela de pedidos");
  assert.match(h.resumo().textContent.trim(), /^Loja pausada até \d{2}:\d{2}$/);
  assert.equal(h.pilula().querySelector(".orders-store-dot").dataset.state, "paused");
  assert.match(h.pilula().querySelector(".orders-store-text").textContent, /^Motivo: \S/);

  const voltar = h.botao("Voltar a receber");
  assert.ok(voltar, "sem o caminho de volta a loja fica parada");
  await h.clicar(voltar);
  await h.esperar(() => h.resumo().textContent.trim() === "Recebendo pedidos", "despausar nao voltou a receber");
  assert.equal(h.chamadas.filter(([method]) => method === "pause").at(-1)[1][1], 0);
});

test("sem a permissao, a pilula nao existe e a loja nao e consultada", async (t) => {
  const h = await montar(t, { permissoes: ["order.view"] });
  for (let i = 0; i < 5; i += 1) await h.flush();
  assert.ok(!h.pilula(), "sem a permissao a pilula apareceu");
  assert.equal(h.chamadas.length, 0);
});

test("carregando nao afirma nada; erro de leitura oferece a pausa sem dizer recebendo", async (t) => {
  const carregando = await montar(t, { horario: () => new Promise(() => {}) });
  for (let i = 0; i < 5; i += 1) await carregando.flush();
  assert.ok(!carregando.pilula(), "carregando, a pilula nao afirma estado");
});

test("erro de leitura: a pilula diz 'Pausar loja' e a falha da pausa fica nela", async (t) => {
  const h = await montar(t, {
    horario: async () => {
      throw Object.assign(new Error("fora"), { status: 500 });
    },
    acoes: {
      pause: async () => {
        throw Object.assign(new Error("fora"), { status: 500 });
      },
    },
  });
  await h.esperar(() => h.pilula(), "com erro a pausa precisa continuar alcancavel");
  assert.equal(h.resumo().textContent.trim(), "Pausar loja");
  assert.doesNotMatch(h.pilula().textContent, /Recebendo/);
  await h.clicar(h.resumo());
  await h.clicar(h.botao("30 min"));
  await h.esperar(() => h.pilula().querySelector('[role="alert"]'), "a falha da pausa ficou muda");
  assert.equal(
    h.pilula().querySelector('[role="alert"]').textContent,
    "Não foi possível mudar a pausa da loja.",
  );
});

/*
 * R6 (retoques finais da Onda 1): a pausa nao e a unica razao para a loja nao
 * receber. Fora das faixas da grade ela esta FECHADA, e a pilula nao pode
 * dizer "Recebendo pedidos". Sem frase de "fechada" no catalogo nucleo, ela
 * nao afirma estado: oferece a pausa com o ponto neutro.
 */
const hojeNaFilial = new Date(
  new Date().toLocaleString("en-US", { timeZone: "America/Sao_Paulo" }),
).getDay();
const grade = (windows) => async () => ({
  timezone: "America/Sao_Paulo",
  windows,
  exceptions: [],
  pause: null,
});
/*
 * Aberta o dia INTEIRO, todo dia: "00:00 as 00:00" cruza a meia-noite e so
 * fecha no dia seguinte. Com "00:00 as 23:59" a loja ficava fechada no ultimo
 * minuto do dia, e as provas de "dentro do horario" caiam se rodassem as 23:59.
 */
const diaInteiro = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
  id: `w${weekday}`, weekday, opensAt: "00:00", closesAt: "00:00",
}));

test("R6: fora do horario a pilula nao diz 'Recebendo pedidos'", async (t) => {
  const h = await montar(t, {
    horario: grade([
      { id: "w1", weekday: (hojeNaFilial + 3) % 7, opensAt: "10:00", closesAt: "11:00" },
    ]),
  });
  await h.esperar(() => h.pilula(), "a pilula nao montou");
  assert.notEqual(h.resumo().textContent.trim(), "Recebendo pedidos");
  assert.ok(!h.pilula().textContent.includes("Recebendo pedidos"));
  assert.equal(h.pilula().querySelector(".orders-store-dot").dataset.state, "unknown");
  assert.equal(h.resumo().textContent.trim(), "Pausar loja");
});

test("R6: dentro do horario continua 'Recebendo pedidos'", async (t) => {
  const h = await montar(t, { horario: grade(diaInteiro) });
  await h.esperar(() => h.pilula(), "a pilula nao montou");
  assert.equal(h.resumo().textContent.trim(), "Recebendo pedidos");
});

/*
 * 4d (Onda 2): SEM GRADE, QUEM ABRE A LOJA E O TURNO. O servidor so aceita
 * pedido de filial sem horario cadastrado com turno aberto; a pilula le o
 * turno pela mesma chave do chip do cabecalho.
 */
test("4d: sem horario cadastrado e com o turno aberto, 'Recebendo pedidos'", async (t) => {
  const h = await montar(t, { horario: grade([]) });
  await h.esperar(() => h.pilula() && h.resumo().textContent.trim() === "Recebendo pedidos", "turno aberto e a pilula nao diz recebendo");
  assert.equal(h.pilula().querySelector(".orders-store-dot").dataset.state, "receiving");
  assert.ok(h.chamadas.some(([method]) => method === "shiftCurrent"), "o turno nao foi lido");
});

test("4d: sem horario cadastrado e sem turno aberto, a pilula nao diz 'Recebendo pedidos'", async (t) => {
  const h = await montar(t, { horario: grade([]), turno: async () => null });
  await h.esperar(() => h.pilula(), "a pilula nao montou");
  await h.esperar(() => h.chamadas.some(([method]) => method === "shiftCurrent"), "o turno nao foi lido");
  for (let i = 0; i < 5; i += 1) await h.flush();
  assert.ok(!h.pilula().textContent.includes("Recebendo pedidos"), "turno fechado e a pilula diz recebendo");
  assert.equal(h.pilula().querySelector(".orders-store-dot").dataset.state, "unknown");
  assert.equal(h.resumo().textContent.trim(), "Pausar loja");
});

test("4d: sem poder ver o turno, nao consulta e nao afirma 'Recebendo pedidos'", async (t) => {
  const h = await montar(t, {
    horario: grade([]),
    permissoes: ["order.view", "branch.manage"],
  });
  await h.esperar(() => h.pilula(), "a pilula nao montou");
  for (let i = 0; i < 5; i += 1) await h.flush();
  assert.ok(!h.pilula().textContent.includes("Recebendo pedidos"));
  assert.equal(h.pilula().querySelector(".orders-store-dot").dataset.state, "unknown");
  assert.ok(!h.chamadas.some(([method]) => method === "shiftCurrent"), "consultou o turno sem a permissao");
});

test("4d: com grade, o turno nem e consultado", async (t) => {
  const h = await montar(t, {
    horario: grade(diaInteiro),
    turno: async () => null,
  });
  await h.esperar(() => h.pilula(), "a pilula nao montou");
  assert.equal(h.resumo().textContent.trim(), "Recebendo pedidos");
  assert.ok(!h.chamadas.some(([method]) => method === "shiftCurrent"));
});
