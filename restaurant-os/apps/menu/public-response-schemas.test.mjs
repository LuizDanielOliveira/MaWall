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
  for (const captcha of [null, {provider: 'turnstile',siteKey:'test-public-key'}]) {
    const withCaptcha={...store,captcha}; assert.equal(storeResponseV1.parse(withCaptcha),withCaptcha);
  }
  for (const captcha of [{provider:'unknown',siteKey:'key'}, {provider:'turnstile',siteKey:'https://evil.test'}, {provider:'turnstile',siteKey:'key',secret:'must-not-be-public'}]) {
    assert.throws(()=>storeResponseV1.parse({...store,captcha}));
  }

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

/*
 * ===========================================================================
 * LOJA APP v5 (onda 0, 29/09/2026) — OS CAMPOS OPCIONAIS DO CONTRATO (§3.2)
 * ===========================================================================
 *
 * A regra provada aqui, campo a campo: AUSENTE PASSA (a loja nova contra a API
 * de hoje), PRESENTE COM O TIPO CERTO PASSA (a loja nova contra a API da
 * onda 1b), e PRESENTE COM O TIPO ERRADO DERRUBA O PARSE (defeito de servidor
 * nao vira selo, pino nem "undefined" na tela). O contrapeso e a segunda
 * linha de cada bloco: se uma chave sair da lista de aceitas do
 * acompanhamento, a resposta com ela passa a ser rejeitada inteira e o
 * acompanhamento morre em producao — o que `awaitingPayment` custou.
 */

const STORE_HOJE = {
  name: "Casa Luiz",
  slug: "casa-luiz",
  logoUrl: null,
  currency: "BRL",
  locale: "pt-BR",
  coverUrl: null,
  description: null,
  addressLabel: null,
  contactPhone: null,
  timezone: "America/Sao_Paulo",
  accentColor: null,
  prepMinutes: { min: 20, max: 40 },
  notice: null,
  minOrderCents: 0,
  maxChangeCents: 10_000,
  fulfillment: { pickup: true, delivery: false },
  capabilities: { coupon: false, addressMap: false },
};

const STORE_V5 = {
  ...STORE_HOJE,
  tenantRef: "t_9f2c",
  network: { name: "Casa Luiz" },
  branchLabel: "Pinheiros",
  tagline: "Comida de verdade desde 2009",
  variants: { home: "PROMO", product: "SHEET", checkout: "STEPS" },
  banners: [
    {
      id: "b1",
      eyebrow: "Hoje",
      title: "Combo da casa",
      subtitle: null,
      imageUrl: null,
      gradientKey: "ember",
      emoji: "\u{1F354}",
      focalX: 0.5,
      focalY: 0.4,
      targetKind: "PRODUCT",
      targetRef: "prod-1",
    },
  ],
  stories: [
    { id: "s1", label: "Combos", imageUrl: null, gradientKey: "fry", emoji: "\u{1F35F}", targetKind: "CATEGORY", targetRef: "cat-1" },
  ],
  openingHours: [{ weekday: 5, opensAt: "18:00", closesAt: "23:30" }],
  location: { latitude: -23.56, longitude: -46.69 },
  rating: { average: 4.8, count: 132 },
  fulfillment: { pickup: true, delivery: true, table: true },
  capabilities: {
    coupon: true,
    addressMap: true,
    customerLogin: false,
    reviews: true,
    loyalty: true,
    branches: true,
    couponsList: true,
    table: true,
  },
  loyalty: { name: "Clube Luiz", pointsPerReal: 1, levels: [{ name: "Bronze", minPoints: 0 }] },
  schedule: { enabled: true, minLeadMinutes: 30, maxDays: 7, slotMinutes: 15 },
  delivery: { extraMinutes: 10, freeAboveCents: 8_000 },
  upsellProductIds: ["prod-2", "prod-3"],
  newBadgeDays: 14,
  tracking: { showsItems: true, showsCourier: true, showsMap: false },
  welcomeCoupon: {
    code: "BEMVINDO",
    headline: "10% no primeiro pedido",
    percentOff: 10,
    amountOffCents: null,
    minSubtotalCents: 3_000,
    endsAt: now,
    firstOrderOnly: true,
  },
};

test("loja v5: ausente passa, presente passa, e cada campo com tipo errado derruba", () => {
  assert.equal(storeResponseV1.parse(STORE_HOJE), STORE_HOJE);
  assert.equal(storeResponseV1.parse(STORE_V5), STORE_V5);
  // `null` e "desligado" para todos os objetos.
  const desligado = {
    ...STORE_V5,
    tenantRef: null,
    network: null,
    variants: null,
    location: null,
    rating: null,
    loyalty: null,
    schedule: null,
    delivery: null,
    tracking: null,
    welcomeCoupon: null,
    newBadgeDays: null,
  };
  assert.equal(storeResponseV1.parse(desligado), desligado);

  const errados = [
    ["tenantRef", 42],
    ["network", { name: "" }],
    ["branchLabel", ["Pinheiros"]],
    ["variants", { home: 1 }],
    ["banners", [{ id: "b", targetKind: "NONE" }]], // sem title
    ["banners", [{ id: "b", title: "x", targetKind: "NONE", focalX: "meio" }]],
    ["stories", [{ id: "s", label: "Combos" }]], // sem targetKind
    ["location", { latitude: "sul", longitude: -46 }],
    ["rating", { average: 4.8, count: -1 }],
    ["fulfillment", { pickup: true, delivery: true, table: "sim" }],
    ["capabilities", { coupon: true, addressMap: true, loyalty: "sim" }],
    ["loyalty", { name: "Clube", pointsPerReal: 1, levels: [{ name: "B" }] }],
    ["schedule", { enabled: true, minLeadMinutes: 30, maxDays: 7 }],
    ["delivery", { extraMinutes: 10, freeAboveCents: "gratis" }],
    ["upsellProductIds", "prod-2"],
    ["newBadgeDays", 1.5],
    ["tracking", { showsItems: true, showsCourier: true }],
    ["welcomeCoupon", { ...STORE_V5.welcomeCoupon, endsAt: "amanha" }],
    ["welcomeCoupon", { ...STORE_V5.welcomeCoupon, firstOrderOnly: "sim" }],
  ];
  for (const [campo, valor] of errados) {
    assert.throws(
      () => storeResponseV1.parse({ ...STORE_V5, [campo]: valor }),
      `${campo} com tipo errado passou`,
    );
  }
  // Chave desconhecida continua passando: este schema nao e exato.
  const comChaveNova = { ...STORE_V5, novidade: true };
  assert.equal(storeResponseV1.parse(comChaveNova), comChaveNova);
  // R3 (C9): `openingHours` so alimentava o seletor de horario, que saiu da
  // loja. A chave continua chegando do servidor e passa como qualquer chave
  // nao lida — um defeito nela nao derruba mais a loja inteira.
  const horarioTorto = { ...STORE_V5, openingHours: [{ weekday: 7, opensAt: 18 }] };
  assert.equal(storeResponseV1.parse(horarioTorto), horarioTorto);
});

test("cardapio v5: nota da categoria, selos do item, modo de preco e foto da opcao", () => {
  const item = {
    id: "item-1",
    name: "Pizza meio a meio",
    description: null,
    imageUrl: null,
    priceCents: 5_000,
    available: true,
    tags: ["mais pedido", "vegano"],
    isNew: true,
    builderKind: "HALF_AND_HALF",
    modifierGroups: [
      {
        id: "g1",
        name: "Sabores",
        description: null,
        minSelected: 2,
        maxSelected: 2,
        required: true,
        rule: "Escolha 2",
        pricingMode: "MAX_OF_SELECTED",
        options: [
          { id: "o1", name: "Marguerita", priceCents: 0, available: true, imageUrl: null },
          { id: "o2", name: "Calabresa", priceCents: 500, available: true, imageUrl: "https://cdn/x.jpg" },
        ],
      },
    ],
  };
  const menu = { etag: "e", categories: [{ id: "c", name: "Pizzas", note: "Serve 2", items: [item] }] };
  assert.equal(menuResponseV1.parse(menu), menu);
  // Ausente passa (a API de hoje nao manda nenhum dos cinco).
  const semNada = {
    etag: "e",
    categories: [{ id: "c", name: "Pizzas", items: [{ ...item, tags: undefined, isNew: undefined, builderKind: undefined }] }],
  };
  assert.equal(menuResponseV1.parse(semNada), semNada);

  const comItem = (patch) => ({
    etag: "e",
    categories: [{ id: "c", name: "Pizzas", items: [{ ...item, ...patch }] }],
  });
  const withBuilderFields = (role, multiplier) => comItem({ modifierGroups: [{ ...item.modifierGroups[0], builderRole: role, options: [{ ...item.modifierGroups[0].options[0], priceMultiplierBps: multiplier }] }] });
  for (const multiplier of [2500, 10000, 16000, 100000]) assert.doesNotThrow(() => menuResponseV1.parse(withBuilderFields('SIZE', multiplier)));
  for (const multiplier of [2499, 100001, 10000.5, '16000', null]) assert.throws(() => menuResponseV1.parse(withBuilderFields('SIZE', multiplier)));
  for (const role of ['OTHER', 1, {}]) assert.throws(() => menuResponseV1.parse(withBuilderFields(role, 10000)));
  assert.throws(() => menuResponseV1.parse(comItem({ tags: "vegano" })));
  assert.throws(() => menuResponseV1.parse(comItem({ tags: [1] })));
  assert.throws(() => menuResponseV1.parse(comItem({ isNew: "sim" })));
  assert.throws(() => menuResponseV1.parse(comItem({ builderKind: 7 })));
  assert.throws(() =>
    menuResponseV1.parse({
      etag: "e",
      categories: [{ id: "c", name: "Pizzas", note: 12, items: [] }],
    }),
  );
  assert.throws(() =>
    menuResponseV1.parse(
      comItem({ modifierGroups: [{ ...item.modifierGroups[0], pricingMode: 3 }] }),
    ),
  );
  assert.throws(() =>
    menuResponseV1.parse(
      comItem({
        modifierGroups: [
          {
            ...item.modifierGroups[0],
            options: [{ ...item.modifierGroups[0].options[0], imageUrl: 5 }],
          },
        ],
      }),
    ),
  );
});

test("acompanhamento v5: as onze chaves novas sao aceitas, validadas, e as proibidas continuam derrubando", () => {
  const base = {
    journeyStep: "SAIU_PARA_ENTREGA",
    fulfillment: "DELIVERY",
    promisedWindow: null,
    totalCents: 5_000,
    placedAt: now,
    serverNow: now,
    rejectReason: null,
    paymentStatus: null,
  };
  const v5 = {
    ...base,
    acceptedAt: now,
    readyAt: now,
    dispatchedAt: now,
    deliveredAt: null,
    items: [{ name: "Pizza", quantity: 2, unitCents: 2_500 }],
    courier: { firstName: "Carlos", vehicle: "moto" },
    courierPosition: { latitude: -23.56, longitude: -46.69, at: now },
    mapImageUrl: "https://api.mapbox.com/static/...",
    review: { rating: 5 },
    serviceMode: null,
    tableLabel: null,
  };
  // O CONTRAPESO: se qualquer destas chaves sair de `allowedKeys`, esta
  // linha quebra — antes de a producao quebrar.
  assert.equal(trackedOrderResponseV1.parse(v5), v5);
  // O servidor emite null quando a filial oculta itens; recovery permanece válido.
  const hiddenItems = { ...v5, items: null };
  assert.equal(trackedOrderResponseV1.parse(hiddenItems), hiddenItems);
  // Uma a uma tambem (o servidor pode emitir so parte, D30).
  for (const [chave, valor] of Object.entries(v5)) {
    if (chave in base) continue;
    const parcial = { ...base, [chave]: valor };
    assert.equal(trackedOrderResponseV1.parse(parcial), parcial, chave);
  }
  const mesa = { ...base, serviceMode: "TABLE", tableLabel: "Mesa 12" };
  assert.equal(trackedOrderResponseV1.parse(mesa), mesa);

  const errados = [
    ["acceptedAt", "ontem"],
    ["readyAt", 1234],
    ["items", [{ name: "Pizza", quantity: 2 }]],
    ["items", [{ name: "Pizza", quantity: 2, unitCents: -1 }]],
    ["items", "duas pizzas"],
    ["courier", { firstName: "" }],
    ["courier", { firstName: "Carlos", vehicle: 7 }],
    ["courierPosition", { latitude: "sul", longitude: -46, at: now }],
    ["courierPosition", { latitude: -23, longitude: -46, at: "agora" }],
    ["mapImageUrl", 9],
    ["review", { rating: "cinco" }],
    ["serviceMode", 1],
    ["tableLabel", ["Mesa"]],
  ];
  for (const [campo, valor] of errados) {
    assert.throws(
      () => trackedOrderResponseV1.parse({ ...base, [campo]: valor }),
      `${campo} com tipo errado passou`,
    );
  }
  // O que NUNCA pode chegar (S-04): a allowlist derruba a resposta inteira,
  // que e o comportamento certo para um vazamento.
  for (const proibida of ["destination", "plate", "phone", "document", "customerName"]) {
    assert.throws(
      () => trackedOrderResponseV1.parse({ ...v5, [proibida]: "x" }),
      `${proibida} passou pela allowlist`,
    );
  }
});

test("filiais irmas (GET /s/:slug/branches): tolerante por filial, exata no envelope", async () => {
  const { branchesResponseV1 } = await import("./src/public-response-schemas.ts");
  const filial = {
    slug: "casa-luiz-vila",
    label: "Vila Madalena",
    name: "Casa Luiz Vila Madalena",
    addressLabel: "Rua Dois, 30",
    open: true,
    reason: null,
    nextOpenAt: null,
    closesAt: "2026-08-12T23:30:00.000Z",
    prepMinutes: { min: 25, max: 45 },
  };
  const semCoordenadas = { branches: [filial] };
  assert.equal(branchesResponseV1.parse(semCoordenadas), semCoordenadas);
  // Coordenadas so quando a filial as publica (S-15) — e ai sao numeros.
  const comCoordenadas = { branches: [{ ...filial, latitude: -23.55, longitude: -46.69 }] };
  assert.equal(branchesResponseV1.parse(comCoordenadas), comCoordenadas);
  assert.equal(branchesResponseV1.parse({ branches: [] }).branches.length, 0);

  assert.throws(() => branchesResponseV1.parse({ branches: [{ ...filial, latitude: "sul" }] }));
  assert.throws(() => branchesResponseV1.parse({ branches: [{ ...filial, slug: "" }] }));
  assert.throws(() => branchesResponseV1.parse({ branches: [{ ...filial, open: "sim" }] }));
  assert.throws(() => branchesResponseV1.parse({ branches: [{ ...filial, nextOpenAt: "amanha" }] }));
  assert.throws(() => branchesResponseV1.parse({ branches: [{ ...filial, prepMinutes: { min: 20 } }] }));
  // Envelope exato: uma chave nova no topo e contrato ampliado sem revisao.
  assert.throws(() => branchesResponseV1.parse({ branches: [], total: 1 }), /branches:keys/);
  assert.throws(() => branchesResponseV1.parse({}), /branches:keys/);
});

test("c3/c7 (02/10/2026): ponto focal da capa e piso do cupom sao cosmeticos — validos passam, tortos somem sem derrubar a loja", () => {
  const base = {
    name: "Casa Luiz", slug: "casa-luiz", logoUrl: null, currency: "BRL", locale: "pt-BR",
    coverUrl: "https://cdn.example/capa.jpg", timezone: "America/Sao_Paulo", accentColor: null,
    prepMinutes: { min: 20, max: 40 }, notice: null, minOrderCents: 0, maxChangeCents: 10_000,
    fulfillment: { pickup: true, delivery: false }, capabilities: { coupon: true, addressMap: false },
  };
  // Valido (e o padrao 50/50 da migration aditiva): chega intacto.
  assert.deepEqual(storeResponseV1.parse({ ...base, coverFocal: { x: 30, y: 72.5 } }).coverFocal, { x: 30, y: 72.5 });
  assert.equal(storeResponseV1.parse({ ...base, coverFocal: null }).coverFocal, null);
  // API anterior: o campo nao vem e a capa fica no centro, como sempre.
  assert.equal(storeResponseV1.parse({ ...base }).coverFocal, undefined);
  // Torto: vira "sem ponto" — nunca "loja fora do ar" por causa de um recorte.
  for (const coverFocal of [{ x: 120, y: 50 }, { x: -1, y: 50 }, { x: "50", y: 50 }, { x: 50 }, 7]) {
    assert.equal(storeResponseV1.parse({ ...base, coverFocal }).coverFocal, null, JSON.stringify(coverFocal));
  }

  const quote = (coupon) => ({
    address: { street: "", district: "", city: "", state: "", postalCode: "" },
    coordinate: null,
    precision: { source: "CEP_CENTROID", meters: 0, preciseEnough: false },
    delivery: { withinRange: true, feeCents: 0, distanceMeters: 0, etaMinutes: null },
    coupon,
    totals: { subtotalCents: 3_200, feeCents: 0, discountCents: 0, totalCents: 3_200 },
    quoteToken: "signed",
  });
  const refused = { applied: false, code: null, discountCents: 0, rule: null, reason: "MIN_SUBTOTAL" };
  assert.equal(quoteResponseV1.parse(quote({ ...refused, minSubtotalCents: 4_000 })).coupon.minSubtotalCents, 4_000);
  for (const minSubtotalCents of [-1, 1.5, "4000", null]) {
    assert.equal("minSubtotalCents" in quoteResponseV1.parse(quote({ ...refused, minSubtotalCents })).coupon, false, String(minSubtotalCents));
  }
});

test("c6 (02/10/2026): 'exigir conta' sem porta de entrada que funcione vira visitante — a loja nunca cai a zero pedidos", () => {
  const base = {
    name: "Casa Luiz", slug: "casa-luiz", logoUrl: null, currency: "BRL", locale: "pt-BR",
    timezone: "America/Sao_Paulo", accentColor: null, prepMinutes: { min: 20, max: 40 }, notice: null,
    minOrderCents: 0, maxChangeCents: 10_000, fulfillment: { pickup: true, delivery: false },
    requireCustomerAccountBeforePayment: true,
  };
  const captcha = { provider: "turnstile", siteKey: "site-key" };
  // Login disponivel e CAPTCHA no ar: a exigencia vale.
  assert.equal(storeResponseV1.parse({ ...base, captcha, capabilities: { coupon: false, addressMap: false, customerLogin: true, customerPasswordLogin: true } }).requireCustomerAccountBeforePayment, true);
  // Login da plataforma desligado, ou sem o CAPTCHA que o login exige: visitante.
  assert.equal(storeResponseV1.parse({ ...base, captcha, capabilities: { coupon: false, addressMap: false, customerLogin: false } }).requireCustomerAccountBeforePayment, false);
  assert.equal(storeResponseV1.parse({ ...base, captcha: null, capabilities: { coupon: false, addressMap: false, customerLogin: true, customerPasswordLogin: true } }).requireCustomerAccountBeforePayment, false);
  assert.equal(storeResponseV1.parse({ ...base, capabilities: { coupon: false, addressMap: false } }).requireCustomerAccountBeforePayment, false);
  // Login ligado mas sem nenhum modo de entrar (senha desligada e codigo desligado): visitante.
  assert.equal(storeResponseV1.parse({ ...base, captcha, capabilities: { coupon: false, addressMap: false, customerLogin: true, customerPasswordLogin: false, customerOtpLogin: false } }).requireCustomerAccountBeforePayment, false);
  // So o codigo por SMS legado ligado: a loja nao tem mais essa porta (D-R3-1), e o
  // servidor tambem nao a conta (customerLoginAvailable). Visitante, nas duas pontas.
  assert.equal(storeResponseV1.parse({ ...base, captcha, capabilities: { coupon: false, addressMap: false, customerLogin: true, customerPasswordLogin: false, customerOtpLogin: true } }).requireCustomerAccountBeforePayment, false);
});

test("loja publica 2.0: preco de antes, selo 'mais pedido' e lojas irmas da filial", () => {
  const item = {
    id: "item-1",
    name: "Calabresa",
    description: null,
    imageUrl: null,
    priceCents: 4_990,
    available: true,
    modifierGroups: [],
  };
  const menuCom = (patch) => ({ etag: "e", categories: [{ id: "c", name: "Pizzas", items: [{ ...item, ...patch }] }] });
  // Ausente passa: a loja sobe antes da API.
  assert.doesNotThrow(() => menuResponseV1.parse(menuCom({})));
  assert.doesNotThrow(() => menuResponseV1.parse(menuCom({ compareAtCents: 5_990, popular: true })));
  assert.doesNotThrow(() => menuResponseV1.parse(menuCom({ compareAtCents: null, popular: false })));
  for (const errado of [{ compareAtCents: "59,90" }, { compareAtCents: -1 }, { compareAtCents: 10.5 }, { popular: "sim" }]) {
    assert.throws(() => menuResponseV1.parse(menuCom(errado)), JSON.stringify(errado));
  }

  const store = {
    name: "Dom Vitório",
    slug: "dom-vitorio",
    logoUrl: null,
    currency: "BRL",
    locale: "pt-BR",
    timezone: "America/Sao_Paulo",
    accentColor: null,
    prepMinutes: { min: 20, max: 40 },
    notice: null,
    minOrderCents: 0,
    maxChangeCents: 10_000,
    fulfillment: { pickup: true, delivery: true },
    capabilities: { coupon: true, addressMap: true },
  };
  assert.doesNotThrow(() => storeResponseV1.parse(store));
  const irma = { name: "Sabor da Pizza", slug: "sabor-da-pizza", logoUrl: null, tagline: "Pizza de verdade", open: true };
  const parsed = storeResponseV1.parse({ ...store, siblingBrands: [irma] });
  assert.deepEqual(parsed.siblingBrands, [irma]);
  // Cosmetico: irma torta some, lista torta vira vazia, a loja nunca cai.
  const tortas = [
    { ...irma, slug: "../admin" },
    { ...irma, open: "sim" },
    { ...irma, name: "" },
    { ...irma, logoUrl: 7 },
    null,
  ];
  assert.deepEqual(storeResponseV1.parse({ ...store, siblingBrands: [irma, ...tortas] }).siblingBrands, [irma]);
  assert.deepEqual(storeResponseV1.parse({ ...store, siblingBrands: "dom-vitorio" }).siblingBrands, []);
});
