import assert from "node:assert/strict";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * "SAIU PARA ENTREGA" NO DETALHE — o portao, avaliado de verdade.
 *
 * Homologacao do iFood, 11/09/2026: os pedidos 6374, 6230 e 7936 (iFood,
 * entrega propria) levaram "Entregue ao salão" no passe e viraram DELIVERED sem
 * despacho nenhum. O detalhe escondia o botao por `order.status !==
 * "DELIVERED"`, e o despacho sumiu — o servidor sempre aceitou. Agora quem diz
 * "ja saiu" e a corrida ou o parceiro, nunca o DELIVERED local.
 */
registerTsxHooks();

const {
  canOfferChannelDispatch,
  channelDispatchAlreadyConcluded,
  channelDispatchErrorKey,
  channelDispatchRefusal,
  channelOrderClosedByPartner,
  channelOrderDispatched,
  channelReadyRefusal,
  readySignalAllowedNow,
} = await import("../components/orders/channel-dispatch-gate.ts");
// A classe REAL: e com ela que `operator-error.ts` reconhece o erro da API.
const { ApiError } = await import("./api-error.ts");

const permitido = {
  authorityKnown: true,
  canDispatch: true,
  deliveredBy: "MERCHANT",
  preparationNotDue: false,
};

function pedido(over = {}) {
  return {
    origin: "IFOOD",
    channel: "DELIVERY",
    status: "READY",
    delivery: null,
    channelLink: { externalStatus: "CONFIRMED" },
    ...over,
  };
}

test("o pedido 6374: DELIVERED aqui, sem despacho, ainda mostra 'Saiu para entrega'", () => {
  assert.equal(
    canOfferChannelDispatch({ ...permitido, order: pedido({ status: "DELIVERED" }) }),
    true,
  );
  // Sem corrida e sem logistica lida: `deliveredBy` ausente conta como frota propria.
  assert.equal(
    canOfferChannelDispatch({
      ...permitido,
      deliveredBy: undefined,
      order: pedido({ status: "DELIVERED", channelLink: null }),
    }),
    true,
  );
});

test("ja saiu (corrida em rota ou entregue, parceiro despachou ou concluiu): sem botao", () => {
  const saidos = [
    pedido({ status: "DELIVERED", delivery: { status: "DISPATCHED" } }),
    pedido({ status: "DELIVERED", delivery: { status: "DELIVERED" } }),
    pedido({ status: "DELIVERED", channelLink: { externalStatus: "DISPATCHED" } }),
    pedido({ status: "DELIVERED", channelLink: { externalStatus: "CONCLUDED" } }),
  ];
  for (const order of saidos) {
    assert.equal(channelOrderDispatched(order), true);
    assert.equal(canOfferChannelDispatch({ ...permitido, order }), false);
  }
  assert.equal(channelOrderDispatched(pedido({ status: "DELIVERED" })), false);
});

test("o parceiro ja encerrou (concluido ou cancelado, nos dois vocabularios): sem botao", () => {
  // O caso da revisao: o passe antigo entregou o 6374 e o iFood CANCELOU
  // depois. A sincronizacao grava CANCELLED no vinculo e nao mexe no pedido ja
  // DELIVERED — sem esta guarda a tela oferecia o despacho e o servidor
  // respondia 409 CHANNEL_DISPATCH_ALREADY_CONCLUDED, para sempre.
  for (const externalStatus of ["CONCLUDED", "CON", "CANCELLED", "CAN"]) {
    const order = pedido({ status: "DELIVERED", channelLink: { externalStatus } });
    assert.equal(channelOrderClosedByPartner(order), true, externalStatus);
    assert.equal(
      canOfferChannelDispatch({ ...permitido, order }),
      false,
      externalStatus,
    );
  }
  // Vivo no parceiro continua oferecendo, nos dois vocabularios.
  for (const externalStatus of ["CONFIRMED", "CFM", "READY_TO_PICKUP", "RTP"]) {
    const order = pedido({ channelLink: { externalStatus } });
    assert.equal(channelOrderClosedByPartner(order), false, externalStatus);
    assert.equal(
      canOfferChannelDispatch({ ...permitido, order }),
      true,
      externalStatus,
    );
  }
  assert.equal(channelOrderClosedByPartner(pedido({ channelLink: null })), false);
});

test("o codigo curto do despacho (DSP) tambem conta como ja saiu", () => {
  const order = pedido({ channelLink: { externalStatus: "DSP" } });
  assert.equal(channelOrderDispatched(order), true);
  assert.equal(canOfferChannelDispatch({ ...permitido, order }), false);
});

test("o 409 de pedido encerrado tem mensagem propria, nao 'tente de novo'", () => {
  const encerrado = { payload: { code: "CHANNEL_DISPATCH_ALREADY_CONCLUDED" } };
  assert.equal(channelDispatchAlreadyConcluded(encerrado), true);
  assert.equal(
    channelDispatchErrorKey(encerrado),
    "orders.channelDispatch.alreadyConcluded",
  );
  // Qualquer outra falha (rede, 500, corpo sem codigo) continua no texto que
  // pede para tentar de novo — porque ali tentar de novo pode funcionar.
  for (const outro of [
    new Error("rede caiu"),
    { payload: { code: "CHANNEL_DISPATCH_FAILED" } },
    { payload: { message: "sem codigo" } },
    { payload: null },
    null,
    undefined,
    "erro",
  ]) {
    assert.equal(channelDispatchAlreadyConcluded(outro), false);
    assert.equal(channelDispatchErrorKey(outro), "orders.channelDispatch.error");
  }
});

test("as regras de antes continuam: iFood, entrega, frota propria, aceito, vivo, na hora, com autoridade", () => {
  const negados = [
    { ...permitido, order: pedido({ origin: "PUBLIC_LINK" }) },
    { ...permitido, order: pedido({ origin: "INTERNAL" }) },
    { ...permitido, order: pedido({ channel: "TAKEAWAY" }) },
    { ...permitido, order: pedido({ channel: "DINE_IN" }) },
    { ...permitido, deliveredBy: "IFOOD", order: pedido() },
    { ...permitido, order: pedido({ status: "DRAFT" }) },
    { ...permitido, order: pedido({ status: "CANCELLED" }) },
    { ...permitido, preparationNotDue: true, order: pedido() },
    { ...permitido, canDispatch: false, order: pedido() },
    { ...permitido, authorityKnown: false, order: pedido() },
  ];
  for (const input of negados) {
    assert.equal(canOfferChannelDispatch(input), false, JSON.stringify(input));
  }
  for (const status of ["READY", "DELIVERED"]) {
    assert.equal(
      canOfferChannelDispatch({ ...permitido, order: pedido({ status }) }),
      true,
      status,
    );
  }
});

test("o pedido 6124: ainda na cozinha, o iFood nao oferece 'Saiu para entrega'", () => {
  for (const status of ["SENT", "IN_PREPARATION", "PARTIALLY_READY"]) {
    assert.equal(
      canOfferChannelDispatch({ ...permitido, order: pedido({ status }) }),
      false,
      status,
    );
    // A logistica antiga (sem o campo) e a que diz "tem cozinha" tambem negam.
    for (const dispatchReady of [undefined, false]) {
      assert.equal(
        canOfferChannelDispatch({ ...permitido, dispatchReady, order: pedido({ status }) }),
        false,
        `${status} com dispatchReady=${dispatchReady}`,
      );
    }
  }
});

test("sem etapa de preparo aqui (o servidor manda dispatchReady), o pedido pode sair sem passar por PRONTO", () => {
  for (const status of ["SENT", "IN_PREPARATION"]) {
    assert.equal(
      canOfferChannelDispatch({ ...permitido, dispatchReady: true, order: pedido({ status }) }),
      true,
      status,
    );
  }
  // Mas nunca rascunho nem cancelado, diga o servidor o que disser.
  for (const status of ["DRAFT", "CANCELLED"]) {
    assert.equal(
      canOfferChannelDispatch({ ...permitido, dispatchReady: true, order: pedido({ status }) }),
      false,
      status,
    );
  }
});

/*
 * "AVISAR QUE ESTA PRONTO" (S7 do pronto pelo tempo, 15/11/2026): o botao do
 * detalhe aceitava pedido EM PREPARO e o parceiro chamava o cliente para uma
 * comida por terminar. A tabela abaixo e escrita a mao: status x o que a
 * logistica diz (`readySignalReady`: ausente na API antiga, falso com praca
 * viva, verdadeiro quando a cozinha daqui nao tem nada a fazer).
 */
test("S7: a tabela de readySignalAllowedNow, linha a linha", () => {
  const TABELA = [
    // [status, readySignalReady, esperado]
    ["READY", undefined, true],
    ["READY", false, true],
    ["READY", true, true],
    ["SENT", undefined, false],
    ["SENT", false, false],
    ["SENT", true, true],
    ["IN_PREPARATION", undefined, false],
    ["IN_PREPARATION", false, false],
    ["IN_PREPARATION", true, true],
    ["PARTIALLY_READY", undefined, false],
    ["PARTIALLY_READY", false, false],
    ["PARTIALLY_READY", true, true],
    ["DRAFT", undefined, false],
    ["DRAFT", true, false],
    ["CANCELLED", undefined, false],
    ["CANCELLED", true, false],
    ["DELIVERED", undefined, false],
    ["DELIVERED", true, false],
    [null, true, false],
    [undefined, true, false],
  ];
  for (const [status, readySignalReady, esperado] of TABELA) {
    assert.equal(
      readySignalAllowedNow({ status, readySignalReady }),
      esperado,
      `${status} com readySignalReady=${readySignalReady}`,
    );
  }
  // So o booleano verdadeiro libera: "true" em texto nao e o servidor dizendo sim.
  assert.equal(
    readySignalAllowedNow({ status: "IN_PREPARATION", readySignalReady: "true" }),
    false,
  );
});

test("S7: as recusas do aviso dao a frase do servidor; o resto cai no texto de sempre", () => {
  const bar = "Falta Bar marcar pronto antes de avisar o iFood.";
  assert.equal(
    channelReadyRefusal(
      new ApiError(bar, 409, {
        code: "CHANNEL_READY_NOT_READY",
        message: bar,
        details: { stations: ["Bar"] },
      }),
    ),
    bar,
  );
  const ninety = "Falta Cozinha e Bar marcar pronto antes de avisar a 99Food.";
  assert.equal(
    channelReadyRefusal(
      new ApiError(ninety, 409, { code: "CHANNEL_READY_NOT_READY", message: ninety }),
    ),
    ninety,
  );
  for (const [code, message] of [
    ["CHANNEL_READY_OWN_FLEET", "Entrega própria: o aviso sai quando a corrida sai."],
    ["CHANNEL_READY_CANCEL_PENDING", "Há pedido de cancelamento: responda antes de avisar."],
  ]) {
    assert.equal(
      channelReadyRefusal(new ApiError(message, 409, { code, message })),
      message,
      code,
    );
  }

  // Outras recusas e falhas: null, e o detalhe mostra o "Tente de novo".
  const outros = [
    new ApiError("x", 409, {
      code: "CHANNEL_READY_BEFORE_PREPARATION",
      message: "Pedido agendado: so avise que esta pronto depois do inicio de preparo combinado.",
    }),
    new ApiError("x", 503, { code: "CHANNEL_READY_NOT_READY", message: bar }),
    // Frase com cara de diagnostico nunca vai para a tela.
    new ApiError("x", 409, {
      code: "CHANNEL_READY_NOT_READY",
      message: "Erro HTTP 409 em /channel-orders/o-1/ready",
    }),
    new Error(bar),
    // Sem a classe da API: nao e uma resposta do servidor.
    { payload: { code: "CHANNEL_READY_NOT_READY", message: bar }, status: 409 },
    null,
    undefined,
  ];
  for (const erro of outros) {
    assert.equal(channelReadyRefusal(erro), null, String(erro?.message ?? erro));
  }
});

/*
 * H2-5 (conta de teste local, 16/11/2026): com o pedido de cancelamento do
 * cliente aberto, o servidor recusa o "Saiu para entrega" (trava 3) com 409
 * CHANNEL_DISPATCH_CANCEL_PENDING. O detalhe mostrava "Tente de novo", um
 * convite a repetir o que nao passa ate o cliente ter resposta.
 */
test("H2-5: o despacho com cancelamento aberto da a frase do servidor; o resto cai no texto de sempre", () => {
  const message = "Há pedido de cancelamento: responda antes de despachar.";
  assert.equal(
    channelDispatchRefusal(
      new ApiError(message, 409, { code: "CHANNEL_DISPATCH_CANCEL_PENDING", message }),
    ),
    message,
  );
  const outros = [
    new ApiError("x", 409, {
      code: "CHANNEL_DISPATCH_NOT_READY",
      message: "Marque o pedido como pronto na cozinha antes de avisar que saiu para entrega.",
    }),
    new ApiError("x", 503, { code: "CHANNEL_DISPATCH_CANCEL_PENDING", message }),
    new Error(message),
    null,
  ];
  for (const erro of outros) {
    assert.equal(channelDispatchRefusal(erro), null, String(erro?.message ?? erro));
  }
});
