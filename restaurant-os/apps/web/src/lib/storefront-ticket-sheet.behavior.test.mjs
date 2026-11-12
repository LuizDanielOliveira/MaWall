import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { JSDOM } from "jsdom";
import { initPtBrI18n, registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * O MODO TICKET DA COLUNA DA ACAO (Onda 2): o pedido do link que ainda espera
 * aceite, aberto pela fila de Pedidos.
 *
 * Montado de verdade (React + jsdom + react-query + catalogo pt-BR real, com
 * a parte da rota de Pedidos), com a API como duble. Prova:
 *  - o papel diz como o dinheiro anda: PAGO NO LINK, ou COBRAR com o valor e
 *    o troco combinado; reincidencia e endereco duvidoso como linhas de aviso;
 *  - um principal so ("Aceitar e enviar a cozinha"); o agendado, nenhum, com
 *    a frase que diz por que;
 *  - o aceite chama a API UMA vez (clique duplo nao duplica) e entrega o
 *    pedido novo a tela; a falha fica na coluna ate ser dispensada;
 *  - a recusa exige motivo de 3 letras e manda a frase aparada; "Cancelar"
 *    devolve o foco a quem abriu o formulario;
 *  - sem permissao nao ha botao, e nada e chamado.
 *
 * Nenhum `assert.equal` com no do DOM: presenca com `assert.ok`, texto como
 * string.
 */

registerTsxHooks({
  stubs: {
    "/lib/api.ts":
      "export const api = { storefront: new Proxy({}, { get: (_, method) => (...args) => globalThis.__ticketApi(String(method), args) }) };",
  },
});
registerHooks({
  load(url, context, nextLoad) {
    const result = nextLoad(url, context);
    if (!url.endsWith("/features/commerce/public-ticket-facts.ts")) return result;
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
const { StorefrontTicketSheet } = await import("../components/orders/StorefrontTicketSheet.tsx");

const NOW = Date.now();

function ticket(extra = {}) {
  const criado = NOW - 3 * 60_000;
  return {
    id: "tk1",
    status: "PENDING",
    brandName: "Caserita Pizzaria",
    customerName: "Otavio Mendes",
    customerPhone: "11999990000",
    customerNote: null,
    itemsSnapshot: [
      { productId: "p1", name: "Pizza Calabresa", quantity: 1, unitPriceCents: 5490, note: null },
      { productId: "p2", name: "Coca-Cola 2L", quantity: 1, unitPriceCents: 1400, note: "gelada" },
    ],
    subtotalCents: 6890,
    deliveryFeeCents: 750,
    totalCents: 7640,
    createdAt: new Date(criado).toISOString(),
    expiresAt: new Date(criado + 60 * 60_000).toISOString(),
    channel: "DELIVERY",
    addressLabel: "R. Voluntarios, 77",
    paymentIntent: "PIX_ONLINE",
    ...extra,
  };
}

async function montar(t, { props = {}, acoes = {} } = {}) {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', {
    url: "https://mawall.test/app/orders",
    pretendToBeVisual: true,
  });
  const chamadas = [];
  const aceitos = [];
  const globals = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    Node: dom.window.Node,
    IS_REACT_ACT_ENVIRONMENT: true,
    __ticketApi: (method, args) => {
      chamadas.push([method, args]);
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
  const base = {
    token: "tok",
    ticket: ticket(),
    scheduled: false,
    canReview: true,
    storeSlug: "loja",
    now: NOW,
    onClose() {},
    onAccepted: (input) => aceitos.push(input),
  };
  // A Central guarda a falha por ticket; aqui, um anfitriao faz esse papel.
  const falhas = [];
  function Anfitriao(sheetProps) {
    const [failure, setFailure] = React.useState(null);
    return React.createElement(StorefrontTicketSheet, {
      ...sheetProps,
      failure,
      onFailure: (text) => {
        falhas.push(text);
        setFailure(text);
      },
    });
  }
  const render = async (extra) => {
    await React.act(async () => {
      root.render(
        React.createElement(
          QueryClientProvider,
          { client: queryClient },
          React.createElement(Anfitriao, { ...base, ...props, ...extra }),
        ),
      );
    });
  };
  await render({});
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
  const texto = (selector) => document.querySelector(selector)?.textContent?.trim() ?? null;
  const botao = (rotulo) =>
    [...document.querySelectorAll(".order-action button, .order-action a")].find(
      (node) => node.textContent.trim() === rotulo,
    );
  const clicar = async (elemento) => {
    assert.ok(elemento, "o controle existe");
    await React.act(async () => elemento.click());
    await flush();
  };
  const digitar = async (elemento, valor) => {
    assert.ok(elemento, "o campo existe");
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set;
    await React.act(async () => {
      setter.call(elemento, valor);
      elemento.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
  };
  const lideres = () => [...document.querySelectorAll("[data-lead-action]")].map((node) => node.textContent.trim());
  // Fecha a coluna (troca de ticket, fechar) com o cliente do react-query vivo.
  const fecharColuna = () =>
    React.act(async () => {
      root.render(React.createElement(QueryClientProvider, { client: queryClient }, null));
    });
  return { document, chamadas, aceitos, falhas, fecharColuna, render, flush, esperar, texto, botao, clicar, digitar, lideres };
}

test("pago no link: carimbo de pago, a espera grande e UM principal", async (t) => {
  const h = await montar(t);
  assert.equal(h.texto(".order-paper .order-stamp"), "PAGO NO LINK");
  assert.equal(h.document.querySelector(".order-paper .order-stamp")?.getAttribute("data-tone"), "success");
  assert.equal(h.texto(".order-action-eyebrow"), "Esperando há");
  // O mesmo formato do numero grande do pedido ("3 min"), nao "3min".
  assert.equal(h.texto(".order-action-big"), "3 min");
  assert.deepEqual(h.lideres(), ["Aceitar e enviar à cozinha"]);
  assert.ok(h.botao("Avisar cliente"), "o aviso ao cliente sumiu");
  assert.ok(h.botao("Recusar"), "a recusa sumiu");
  assert.equal(h.texto(".order-detail-who-name"), "Otavio Mendes");
  assert.ok(!h.document.querySelector(".order-detail-code"), "o ticket ganhou um codigo inventado");
  assert.ok(!h.document.querySelector(".order-action-lines"), "linha de aviso sem motivo");
  assert.equal(h.chamadas.length, 0, "abrir o ticket chamou a API");
});

// PR S2: o servidor diz se o dinheiro online caiu (`onlinePaid`). O ticket
// acima nao traz o campo (API antiga) e continua PAGO NO LINK.
test("online com o dinheiro confirmado: PAGO NO LINK e a forma, como antes", async (t) => {
  const h = await montar(t, { props: { ticket: ticket({ onlinePaid: true }) } });
  assert.equal(h.texto(".order-paper .order-stamp"), "PAGO NO LINK");
  assert.equal(h.document.querySelector(".order-paper .order-stamp")?.getAttribute("data-tone"), "success");
  assert.equal(h.texto(".order-comanda-pay-note"), "Pix — já pago no link");
});

test("online sem o dinheiro confirmado: PAGAMENTO PENDENTE em atencao, e nunca pago", async (t) => {
  const h = await montar(t, { props: { ticket: ticket({ onlinePaid: false }) } });
  assert.equal(h.texto(".order-paper .order-stamp"), "PAGAMENTO PENDENTE");
  assert.equal(h.document.querySelector(".order-paper .order-stamp")?.getAttribute("data-tone"), "warning");
  const notas = [...h.document.querySelectorAll(".order-comanda-pay-note")].map((node) => node.textContent.trim());
  assert.deepEqual(notas, ["O cliente escolheu pagar no link e o pagamento ainda não caiu."]);
  const papel = h.document.querySelector(".order-paper")?.textContent ?? "";
  assert.ok(!papel.includes("pago no link") && !papel.includes("PAGO NO LINK"), `disse pago: ${papel}`);
  assert.ok(!h.document.querySelector('.order-paper[data-collect="true"]'), "o pendente virou COBRAR");
});

test("dinheiro na entrega: COBRAR com o valor, o troco combinado e os dois avisos", async (t) => {
  const h = await montar(t, {
    props: {
      ticket: ticket({
        paymentIntent: "CASH_ON_DELIVERY",
        totalCents: 10150,
        cashTenderedCents: 15000,
        cashChangeCents: 4850,
        repeatFromSender: 2,
        precisionMeters: 180,
        precisionSource: "GEOCODER",
      }),
    },
  });
  const carimbo = h.texto(".order-paper .order-stamp") ?? "";
  assert.ok(carimbo.startsWith("COBRAR R$") && carimbo.includes("101,50"), `carimbo: ${carimbo}`);
  assert.equal(h.document.querySelector(".order-paper .order-stamp")?.getAttribute("data-tone"), "danger");
  const nota = h.texto(".order-comanda-pay-note") ?? "";
  assert.ok(nota.startsWith("Dinheiro na entrega"), `nota: ${nota}`);
  assert.ok(nota.includes("Troco para R$") && nota.includes("150,00") && nota.includes("48,50"), `troco: ${nota}`);
  const avisos = [...h.document.querySelectorAll('.order-action-lines [data-tone="warn"][role="status"]')].map(
    (node) => node.textContent.trim(),
  );
  assert.equal(avisos.length, 2, `avisos: ${avisos.join(" | ")}`);
  assert.ok(avisos[0].startsWith("2º pedido deste cliente"));
  assert.ok(avisos[1].startsWith("Endereço aproximado (~180 m)"));
});

test("agendado: nenhum principal, a frase do bloqueio, e a recusa continua", async (t) => {
  const quando = new Date(NOW + 2 * 3_600_000).toISOString();
  const h = await montar(t, { props: { scheduled: true, ticket: ticket({ scheduledFor: quando }) } });
  assert.deepEqual(h.lideres(), [], "o agendado ganhou um botao que so sabe falhar");
  assert.equal(h.texto(".order-action-eyebrow"), "Agendado para");
  assert.ok(
    (h.texto(".channel-schedule-warning") ?? "").startsWith("Ainda não dá para aceitar"),
    "a frase do bloqueio sumiu",
  );
  assert.ok(h.botao("Recusar"), "a recusa do agendado sumiu");
  assert.ok(!h.botao("Aceitar e enviar à cozinha"));
});

test("agendado ja na fila de agora: a hora marcada no numero grande, e o aceite continua", async (t) => {
  const quando = new Date(NOW + 40 * 60_000);
  const h = await montar(t, {
    props: {
      scheduled: false,
      ticket: ticket({ createdAt: new Date(NOW - 2 * 86_400_000).toISOString(), scheduledFor: quando.toISOString() }),
    },
  });
  assert.equal(h.texto(".order-action-eyebrow"), "Agendado para", "a coluna escondeu a hora marcada");
  const grande = h.texto(".order-action-big") ?? "";
  assert.ok(/\d{2}:\d{2}/.test(grande), `numero grande: ${grande}`);
  assert.deepEqual(h.lideres(), ["Aceitar e enviar à cozinha"], "o promovido perdeu o aceite");
  assert.ok(!h.document.querySelector(".channel-schedule-warning"), "o promovido ganhou a frase do bloqueio");
});

test("aceitar: uma chamada so, mesmo com clique duplo, e a tela recebe o pedido novo", async (t) => {
  let soltar;
  const h = await montar(t, {
    acoes: {
      accept: () => new Promise((done) => {
        soltar = () => done({ ticketId: "tk1", orderId: "ord-9", deliveryCreated: true });
      }),
    },
  });
  const aceitar = h.botao("Aceitar e enviar à cozinha");
  await h.clicar(aceitar);
  await h.esperar(() => h.botao("Aceitando..."), "o botao nao disse que o comando esta indo");
  assert.ok(h.botao("Aceitando...").disabled, "o botao continuou clicavel durante o aceite");
  await h.clicar(h.botao("Aceitando..."));
  assert.equal(h.chamadas.filter(([method]) => method === "accept").length, 1, "clique duplo duplicou o aceite");
  assert.deepEqual(h.chamadas[0][1], ["tok", "tk1"]);
  soltar();
  await h.esperar(() => h.aceitos.length === 1, "a tela nao recebeu o pedido novo");
  assert.equal(h.aceitos[0].result.orderId, "ord-9");
});

/** Um 409 do servidor com frase de operador, como o aceite repetido devolve. */
const erroDoServidor = async (frase) => {
  const { ApiError } = await import("./api-error.ts");
  return new ApiError(frase, 409, { message: frase });
};

test("aceite que falha: a falha fica na coluna ate ser dispensada", async (t) => {
  const h = await montar(t, {
    acoes: { accept: async () => { throw await erroDoServidor("Este pedido ja foi aceito."); } },
  });
  await h.clicar(h.botao("Aceitar e enviar à cozinha"));
  await h.esperar(() => h.document.querySelector('.order-detail-action-error[role="alert"]'), "a falha nao apareceu");
  assert.ok((h.texto(".order-detail-action-error span") ?? "").includes("ja foi aceito"));
  assert.equal(h.aceitos.length, 0);
  // A falha foi entregue a Central (que a guarda por ticket), nao so desenhada.
  assert.ok(h.falhas.some((text) => (text ?? "").includes("ja foi aceito")), "a falha nao chegou a Central");
  await h.clicar(h.botao("Dispensar"));
  assert.ok(!h.document.querySelector(".order-detail-action-error"), "a falha nao saiu ao dispensar");
});

test("falha sem frase de operador: a coluna diz a copy da tela, nunca o texto cru do erro", async (t) => {
  const h = await montar(t, {
    acoes: { accept: async () => { throw new Error("Cannot read properties of undefined (reading 'id')"); } },
  });
  await h.clicar(h.botao("Aceitar e enviar à cozinha"));
  await h.esperar(() => h.document.querySelector('.order-detail-action-error[role="alert"]'), "a falha nao apareceu");
  const dito = h.texto(".order-detail-action-error span") ?? "";
  assert.ok(dito.includes("Não foi possível aceitar o pedido"), `sem a copy da tela: ${dito}`);
  assert.ok(!dito.includes("Cannot read"), `o texto cru do erro chegou ao operador: ${dito}`);
});

test("a resposta que chega com a coluna fechada ainda entrega a falha a Central", async (t) => {
  let falhar;
  const h = await montar(t, {
    acoes: {
      accept: () => new Promise((_, reject) => {
        falhar = () => erroDoServidor("Este pedido ja foi aceito.").then(reject);
      }),
    },
  });
  await h.clicar(h.botao("Aceitar e enviar à cozinha"));
  await h.esperar(() => typeof falhar === "function", "o aceite nao saiu");
  await h.fecharColuna();
  assert.ok(!h.document.querySelector(".order-action"), "a coluna nao fechou");
  falhar();
  await h.esperar(
    () => h.falhas.some((text) => (text ?? "").includes("ja foi aceito")),
    "a falha morreu com a coluna fechada",
  );
});

test("recusar: motivo de 3 letras, a frase aparada, e Cancelar devolve o foco", async (t) => {
  const h = await montar(t, { acoes: { reject: async () => ({ ok: true }) } });
  await h.clicar(h.botao("Recusar"));
  assert.equal(h.document.querySelector(".order-action")?.getAttribute("data-focus"), "form");
  assert.deepEqual(h.lideres(), ["Confirmar recusa"], "um principal so no formulario");
  assert.equal(h.texto(".order-review-headline strong"), "Recusar o pedido de Otavio Mendes?");
  const campo = h.document.getElementById("ticket-reject-reason");
  await h.digitar(campo, " ab ");
  assert.ok(h.botao("Confirmar recusa").disabled, "recusa com motivo curto");
  // Cancelar devolve o foco ao "Recusar".
  await h.clicar(h.botao("Cancelar"));
  await h.esperar(() => h.document.activeElement?.textContent?.trim() === "Recusar", "o foco nao voltou ao Recusar");
  await h.clicar(h.botao("Recusar"));
  await h.digitar(h.document.getElementById("ticket-reject-reason"), "  Massa acabou hoje ");
  await h.clicar(h.botao("Confirmar recusa"));
  await h.esperar(() => h.chamadas.some(([method]) => method === "reject"), "a recusa nao foi chamada");
  const recusas = h.chamadas.filter(([method]) => method === "reject");
  assert.equal(recusas.length, 1);
  assert.deepEqual(recusas[0][1], ["tok", "tk1", "Massa acabou hoje"]);
  await h.esperar(() => !h.document.getElementById("ticket-reject-reason"), "o formulario nao fechou");
});

test("sem permissao: nenhum botao de decisao e nenhuma chamada", async (t) => {
  const h = await montar(t, { props: { canReview: false } });
  assert.deepEqual(h.lideres(), []);
  assert.ok(!h.botao("Recusar"));
  assert.ok(!h.botao("Aceitar e enviar à cozinha"));
  assert.equal(h.chamadas.length, 0);
});
