import assert from "node:assert/strict";
import test from "node:test";

import {
  cancelResponseV1,
  menuResponseV1,
  orderResponseV1,
  quoteResponseV1,
  statusResponseV1,
  storeResponseV1,
  trackedOrderResponseV1,
} from "./src/public-response-schemas.ts";

const now = "2026-08-12T12:00:00.000Z";

test("os seis contratos publicos aceitam as projecoes atuais do backend", () => {
  const store = {
    name: "Casa Luiz",
    slug: "casa-luiz",
    logoUrl: null,
    currency: "BRL",
    locale: "pt-BR",
    coverUrl: null,
    description: "Comida de verdade",
    addressLabel: "Rua Um, 20",
    contactPhone: "+5511999999999",
    timezone: "America/Sao_Paulo",
    accentColor: "#aa3300",
    prepMinutes: { min: 20, max: 40 },
    notice: null,
    minOrderCents: 1_500,
    maxChangeCents: 10_000,
    maxOrderCents: 50_000,
    maxItems: 30,
    cartSession: "signed-session",
    fulfillment: { pickup: true, delivery: true },
    capabilities: { coupon: true, addressMap: true },
    onlinePayment: { pix: "offered", requiredAboveCents: 20_000 },
  };
  assert.equal(storeResponseV1.parse(store), store);

  const menu = {
    etag: "content-etag",
    categories: [
      {
        id: "cat-1",
        name: "Pratos",
        items: [
          {
            id: "item-1",
            name: "Executivo",
            description: null,
            imageUrl: null,
            priceCents: 2_500,
            available: true,
            modifierGroups: [
              {
                id: "group-1",
                name: "Acompanhamento",
                description: null,
                minSelected: 1,
                maxSelected: 1,
                required: true,
                rule: "Escolha 1 opcao",
                options: [
                  {
                    id: "option-1",
                    name: "Arroz",
                    priceCents: 0,
                    available: true,
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
  assert.equal(menuResponseV1.parse(menu), menu);

  const status = {
    open: true,
    reason: 'weekly_schedule',
    nextOpenAt: null,
    serverNow: now,
    staleAfter: '2026-08-12T12:00:25.000Z',
  };
  assert.equal(statusResponseV1.parse(status), status);

  const order = {
    trackingToken: "opaque-token",
    status: "PENDING_REVIEW",
    totalCents: 2_500,
    scheduledFor: now,
    payment: {
      chargeId: "charge-1",
      qrCodeText: "000201010212",
      qrCodeImageUrl: null,
      expiresAt: now,
    },
  };
  assert.equal(orderResponseV1.parse(order), order);

  const tracked = {
    journeyStep: "EM_PREPARO",
    promisedWindow: {
      from: "2026-08-12T12:20:00.000Z",
      to: "2026-08-12T12:40:00.000Z",
    },
    totalCents: 2_500,
    placedAt: now,
    fulfillment: "DELIVERY",
    serverNow: now,
    rejectReason: null,
    paymentStatus: "PAID",
  };
  assert.equal(trackedOrderResponseV1.parse(tracked), tracked);
});

test("cotacao valida de retirada aceita endereco vazio sem aceitar campo ausente", () => {
  const pickupQuote = {
    address: { street: "", district: "", city: "", state: "", postalCode: "" },
    coordinate: null,
    precision: { source: "CEP_CENTROID", meters: 0, preciseEnough: false },
    delivery: {
      withinRange: true,
      feeCents: 0,
      distanceMeters: 0,
      etaMinutes: null,
      estimated: false,
    },
    coupon: { applied: false, code: null, discountCents: 0, rule: null },
    totals: {
      subtotalCents: 2_500,
      feeCents: 0,
      discountCents: 0,
      totalCents: 2_500,
    },
    quoteToken: "signed-pickup-quote",
  };

  assert.equal(quoteResponseV1.parse(pickupQuote), pickupQuote);
  assert.throws(() =>
    quoteResponseV1.parse({
      ...pickupQuote,
      address: { ...pickupQuote.address, street: undefined },
    }),
  );
});

test("contratos recusam enums novos, datas invalidas e filhos truncados", () => {
  assert.throws(() =>
    orderResponseV1.parse({
      trackingToken: "token",
      status: "UNKNOWN",
      totalCents: 1,
    }),
  );
  assert.throws(() =>
    trackedOrderResponseV1.parse({
      journeyStep: "ACEITO",
      totalCents: 1,
      placedAt: "ontem",
    }),
  );
  assert.throws(() =>
    menuResponseV1.parse({
      etag: "etag",
      categories: [{ id: "cat", name: "Nome", items: [{}] }],
    }),
  );
});

test("status e tracking exigem relogio autoritativo e allowlist exata", () => {
  const status = {
    open: true,
    reason: null,
    nextOpenAt: null,
    serverNow: now,
    staleAfter: "2026-08-12T12:00:25.000Z",
  };
  assert.throws(() =>
    statusResponseV1.parse({ ...status, serverNow: undefined }),
  );
  assert.throws(() => statusResponseV1.parse({ ...status, debug: "secret" }));
  assert.throws(() =>
    statusResponseV1.parse({ ...status, serverNow: "2026-08-12T12:00:00" }),
  );

  const tracked = {
    journeyStep: "PENDING_REVIEW",
    fulfillment: "PICKUP",
    promisedWindow: null,
    totalCents: 2_500,
    placedAt: now,
    serverNow: now,
    rejectReason: null,
    paymentStatus: null,
  };
  assert.equal(trackedOrderResponseV1.parse(tracked), tracked);
  assert.throws(() =>
    trackedOrderResponseV1.parse({ ...tracked, fulfillment: undefined }),
  );
  assert.throws(() =>
    trackedOrderResponseV1.parse({ ...tracked, customerPhone: "+5511999" }),
  );

  // A API viva manda `awaitingPayment` (nona chave). A allowlist exata rejeitava
  // a resposta inteira e o acompanhamento morria em producao — o degrau
  // "Confirmado pela loja" acendia com o ticket ainda retido sem pagamento.
  const trackedRetido = { ...tracked, awaitingPayment: true };
  assert.equal(trackedOrderResponseV1.parse(trackedRetido), trackedRetido);
  const trackedLiberado = { ...tracked, awaitingPayment: false };
  assert.equal(trackedOrderResponseV1.parse(trackedLiberado), trackedLiberado);
  assert.throws(() =>
    trackedOrderResponseV1.parse({ ...trackedRetido, awaitingPayment: "sim" }),
  );
  assert.throws(() =>
    trackedOrderResponseV1.parse({ ...trackedRetido, debug: "extra" }),
  );

  /*
   * A HORA AGENDADA (29/08) — decima primeira chave, e as TRES formas da porta.
   *
   * O CONTRAPESO E A PRIMEIRA LINHA: se `scheduledFor` sair da allow-list, a
   * resposta com o campo passa a ser rejeitada inteira e esta asserção quebra.
   * Sem ela o teste provaria apenas que o parser existe — e o acompanhamento do
   * pedido agendado morreria em producao do mesmo jeito que morreu com
   * `awaitingPayment` e com `REFUND_PENDING`.
   */
  const trackedAgendado = { ...tracked, scheduledFor: now };
  assert.equal(trackedOrderResponseV1.parse(trackedAgendado), trackedAgendado);
  // `null` e o servidor dizendo "para agora": chave presente, sem hora.
  const trackedParaAgora = { ...tracked, scheduledFor: null };
  assert.equal(
    trackedOrderResponseV1.parse(trackedParaAgora),
    trackedParaAgora,
  );
  // Ausente e a API anterior ao campo — `tracked` acima ja prova que passa.
  //
  // E texto que NAO e data nao atravessa: esta tela formata o valor com fuso e
  // locale, e um "depois do almoco" viraria "Invalid Date" no numero gigante da
  // confirmacao. O mesmo vale para data sem fuso, que o `timestamp` recusa.
  assert.throws(() =>
    trackedOrderResponseV1.parse({
      ...tracked,
      scheduledFor: "depois do almoco",
    }),
  );
  assert.throws(() =>
    trackedOrderResponseV1.parse({
      ...tracked,
      scheduledFor: "2026-08-29T20:00:00",
    }),
  );
});

test("cancelamento devolve UM campo, so com desfechos que satisfazem a intencao", () => {
  // O 200 desta rota so existe quando "nao quero mais este pedido" ja esta
  // atendido — cancelado pelo cliente, recusado pela loja ou expirado. O
  // segundo clique colide no mesmo corpo.
  for (const status of ["CANCELADO", "RECUSADO", "EXPIRADO"]) {
    const body = { status };
    assert.equal(cancelResponseV1.parse(body), body);
  }
  // ACEITO nunca chega como 200: vira 409 na fronteira. Um schema que o
  // aceitasse deixaria a tela mostrar "cancelado" para comida em preparo.
  assert.throws(() => cancelResponseV1.parse({ status: "ACEITO" }));
  assert.throws(() => cancelResponseV1.parse({ status: "PENDING_REVIEW" }));
  // Allowlist exata: campo extra e contrato ampliado sem revisao.
  assert.throws(() =>
    cancelResponseV1.parse({ status: "CANCELADO", refundCents: 100 }),
  );
  assert.throws(() => cancelResponseV1.parse({}));
});

test("retry de pedido cancelado tem estado publico explicito", () => {
  const response = {
    trackingToken: "rotated-token",
    status: "CANCELLED_BY_CUSTOMER",
    totalCents: 2_500,
  };
  assert.equal(orderResponseV1.parse(response), response);
});

test("a sessao de carrinho vem de rota propria, com exatamente um campo", async () => {
  const { sessionResponseV1 } = await import("./src/public-response-schemas.ts");
  const ok = { cartSession: "assinada" };
  assert.equal(sessionResponseV1.parse(ok), ok);
  // Nulo e legitimo: o servidor pode deixar de emitir e a loja cota sem ela.
  assert.equal(sessionResponseV1.parse({ cartSession: null }).cartSession, null);
  assert.throws(() => sessionResponseV1.parse({}), /session:keys/);
  assert.throws(
    () => sessionResponseV1.parse({ cartSession: "x", extra: 1 }),
    /session:keys/,
  );
  assert.throws(() => sessionResponseV1.parse({ cartSession: 42 }), /string/);
});
