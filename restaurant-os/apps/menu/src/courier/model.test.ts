import assert from "node:assert/strict";
import test from "node:test";

import {
  parseRunView,
  type CourierPay,
  type CourierRunView,
  type CourierStop,
} from "./api.ts";
import semValor from "./fixtures/run-sem-valor.json" with { type: "json" };
import fixture from "./fixtures/run.json" with { type: "json" };
import {
  declarationPlan,
  declarationRequest,
  formatKm,
  formatMoney,
  formatTenderedInput,
  formatTime,
  headerPill,
  historyDayLabel,
  historyFor,
  lateMinutes,
  nextOpenStop,
  parseTendered,
  payBlock,
  paymentLine,
  periodRangeLabel,
  returnLegend,
  returnSummary,
  routeCounts,
  routeStops,
  serverNowMs,
  stopStates,
  telHref,
  timeZoneFor,
} from "./model.ts";

const SP = { timeZone: "America/Sao_Paulo" };
const view: CourierRunView = parseRunView(fixture);
const nbsp = (text: string) => text.replace(/ /g, " ");

function withStops(
  base: CourierRunView,
  mutate: (stop: CourierStop, index: number) => CourierStop,
): CourierRunView {
  return { ...base, run: { ...base.run, stops: base.run.stops.map(mutate) } };
}

const allReported = withStops(view, (stop, index) => ({
  ...stop,
  courierReportedDeliveredAt:
    [
      "2026-09-18T22:51:00.000Z",
      "2026-09-18T23:01:00.000Z",
      "2026-09-18T23:05:00.000Z",
    ][index] ?? null,
  canArrive: false,
  canDeliver: false,
}));

test("a parada ativa e a PRIMEIRA aberta; relatada colapsa; a seguinte e proxima", () => {
  assert.deepEqual(stopStates(view.run.stops), ["reported", "active", "next"]);
});

test("com arrivedAt a ativa vira 'na porta' e continua sendo a unica com acao", () => {
  const arrived = withStops(view, (stop) =>
    stop.deliveryId === "del-1042"
      ? { ...stop, arrivedAt: "2026-09-18T23:02:00.000Z", canArrive: false }
      : stop,
  );
  assert.deepEqual(stopStates(arrived.run.stops), [
    "reported",
    "arrived",
    "next",
  ]);
});

test("status desconhecido (cancelada) fica encerrada, sem virar ativa", () => {
  const cancelled = withStops(view, (stop) =>
    stop.deliveryId === "del-1042"
      ? { ...stop, status: "CANCELLED", canArrive: false, canDeliver: false }
      : stop,
  );
  assert.deepEqual(stopStates(cancelled.run.stops), [
    "reported",
    "closed",
    "active",
  ]);
});

test("DELIVERED confirmado pelo restaurante tambem e relatada (colapsa)", () => {
  const confirmed = withStops(view, (stop) =>
    stop.deliveryId === "del-1041"
      ? {
          ...stop,
          status: "DELIVERED",
          deliveredAt: "2026-09-18T22:55:00.000Z",
        }
      : stop,
  );
  assert.equal(stopStates(confirmed.run.stops)[0], "reported");
});

test("o pill do cabecalho: em rota conta a rota inteira, inclusive a relatada", () => {
  // A rota inteira continua sendo 3 — a relatada so sai da conta quando o
  // restaurante baixa. O que o pill DIZ e o recorte que se mexe a cada toque.
  // V3-UX08 (4.7): a relatada e dita "entregue" — o toque dele marca a
  // entrega, e "aguardando o restaurante" ressuscitava uma confirmacao de
  // entrega que nao existe (o que espera a loja e o dinheiro). Os numeros
  // nao mudaram.
  assert.equal(routeStops(view), 3);
  assert.deepEqual(routeCounts(view), { total: 3, toDeliver: 2, awaiting: 1 });
  assert.deepEqual(headerPill(view), {
    tone: "neutral",
    text: "Em rota · 2 a entregar · 1 entregue",
  });
});

test("o pill se mexe a CADA relato: e o elemento mais legivel da tela", () => {
  const entregou = withStops(view, (stop) =>
    stop.deliveryId === "del-1042"
      ? { ...stop, courierReportedDeliveredAt: "2026-09-18T23:06:00.000Z" }
      : stop,
  );
  assert.deepEqual(routeCounts(entregou), {
    total: 3,
    toDeliver: 1,
    awaiting: 2,
  });
  assert.equal(
    headerPill(entregou).text,
    "Em rota · 1 a entregar · 2 entregues",
  );
  // Sem nada relatado, o pill nao inventa a segunda metade.
  const nenhuma = withStops(view, (stop) => ({
    ...stop,
    courierReportedDeliveredAt: null,
  }));
  assert.deepEqual(routeCounts(nenhuma), {
    total: 3,
    toDeliver: 3,
    awaiting: 0,
  });
  assert.equal(headerPill(nenhuma).text, "Em rota · 3 a entregar");
  // Tudo relatado e nada baixado: zero a entregar, e a rota inteira esperando.
  assert.equal(
    headerPill({
      ...allReported,
      courier: { ...allReported.courier, status: "ON_ROUTE" },
    }).text,
    "Em rota · 0 a entregar · 3 entregues",
  );
});

test("retorno relatado aguarda a loja sem indicar rota ativa ou atraso do motoboy", () => {
  for (const returnLate of [false, true]) {
    assert.deepEqual(
      headerPill({
        ...allReported,
        run: {
          ...allReported.run,
          courierReportedReturnAt: "2026-09-18T23:12:00.000Z",
          returnLate,
          canReturn: false,
        },
      }),
      // V3-UX08 (4.7): presenca e dinheiro separados — o retorno foi
      // informado; o que falta e o recolhimento, na loja.
      { tone: "neutral", text: "Retorno informado · aguardando recolhimento" },
    );
  }
  assert.deepEqual(
    headerPill({
      ...allReported,
      courier: { ...allReported.courier, status: "AVAILABLE" },
      run: {
        ...allReported.run,
        courierReportedReturnAt: "2026-09-18T23:12:00.000Z",
        returnedAt: "2026-09-18T23:15:00.000Z",
        returnLate: false,
      },
    }),
    { tone: "ok", text: "Na loja · disponível" },
    "o retorno confirmado não continua aguardando a loja",
  );
});

test("o pill: voltando quando pode voltar, atrasado antes do relato, na loja e verde", () => {
  assert.deepEqual(
    headerPill({
      ...allReported,
      run: { ...allReported.run, canReturn: true },
    }),
    {
      tone: "neutral",
      text: "Voltando",
    },
  );
  assert.deepEqual(
    headerPill({
      ...allReported,
      run: { ...allReported.run, canReturn: true, returnLate: true },
    }),
    { tone: "late", text: "Retorno atrasado" },
  );
  assert.deepEqual(
    headerPill({ ...view, courier: { ...view.courier, status: "AVAILABLE" } }),
    {
      tone: "ok",
      text: "Na loja · disponível",
    },
  );
  assert.deepEqual(
    headerPill({ ...view, courier: { ...view.courier, status: "OFFLINE" } }),
    {
      tone: "neutral",
      text: "Fora de turno",
    },
  );
});

test("'Passou N min' conta a partir de serverNow + tempo decorrido, nunca do relogio do celular", () => {
  const late: CourierRunView = {
    ...allReported,
    serverNow: "2026-09-18T23:26:00.000Z",
    run: {
      ...allReported.run,
      canReturn: true,
      returnDueAt: "2026-09-18T23:14:00.000Z",
      returnLate: true,
    },
  };
  // A resposta chegou em perf=1000; agora e perf=1000 + 0 s.
  assert.equal(lateMinutes(late, serverNowMs(late, 1000, 1000)), 12);
  // Tres minutos depois, sem nova resposta: 15.
  assert.equal(
    lateMinutes(late, serverNowMs(late, 1000, 1000 + 3 * 60_000)),
    15,
  );
  // O relogio do aparelho nao entra: Date.now() adiantado em um dia nao muda nada.
  const realNow = Date.now;
  Date.now = () => realNow() + 24 * 60 * 60 * 1000;
  try {
    assert.equal(lateMinutes(late, serverNowMs(late, 1000, 1000)), 12);
  } finally {
    Date.now = realNow;
  }
});

test("sem returnLate do servidor nao ha atraso, mesmo que a hora ja tenha passado", () => {
  const passed: CourierRunView = {
    ...allReported,
    serverNow: "2026-09-18T23:26:00.000Z",
    run: {
      ...allReported.run,
      canReturn: true,
      returnDueAt: "2026-09-18T23:14:00.000Z",
      returnLate: false,
    },
  };
  assert.equal(lateMinutes(passed, serverNowMs(passed, 0, 0)), 0);
});

test("a legenda da volta e a distancia entre o ultimo relato e a hora prevista", () => {
  const due: CourierRunView = {
    ...allReported,
    run: {
      ...allReported.run,
      canReturn: true,
      returnDueAt: "2026-09-18T23:14:00.000Z",
    },
  };
  assert.deepEqual(returnLegend(due), {
    minutes: 9,
    neighborhood: "Pinheiros",
  });
  assert.equal(returnLegend(view), null);
});

test("formatacao pt-BR: hora no fuso do aparelho, km com virgula, reais", () => {
  assert.equal(formatTime("2026-09-18T22:51:00.000Z", SP), "19:51");
  assert.equal(formatTime(null), "");
  assert.equal(formatKm(31.4), "31,4 km");
  assert.equal(formatKm(4), "4,0 km");
  assert.equal(nbsp(formatMoney(5652)), "R$ 56,52");
  assert.equal(nbsp(formatMoney(31842)), "R$ 318,42");
});

test("o historico e recortado por periodo a partir do relogio do servidor", () => {
  const now = Date.parse(view.serverNow);
  const codes = (period: "today" | "days7" | "days30") =>
    historyFor(view, period, now, SP).map((entry) => entry.code);
  assert.deepEqual(codes("today"), [
    "#D-1038",
    "#D-1035",
    "#D-1031",
    "#D-1029",
  ]);
  assert.deepEqual(codes("days7"), [
    "#D-1038",
    "#D-1035",
    "#D-1031",
    "#D-1029",
    "#D-0996",
    "#D-0961",
  ]);
  assert.deepEqual(codes("days30"), [
    "#D-1038",
    "#D-1035",
    "#D-1031",
    "#D-1029",
    "#D-0996",
    "#D-0961",
    "#D-0842",
  ]);
});

/*
 * A MESMA REGUA DO TOTAL — o carimbo e o fuso.
 *
 * O servidor conta "hoje" pelo dia CIVIL DA FILIAL sobre `deliveredAt`
 * (`resolveBranchDateRange({ timeZone: branch.timezone })`). A lista contava
 * pelo fuso do APARELHO sobre `dispatchedAt`: pedido despachado 23:52 e
 * entregue 00:07 dava "1 entrega · R$ 8,00" logo acima de "Nenhuma entrega
 * hoje" — duas respostas na tela em que o entregador confere o que ganhou.
 */
test("Hoje conta pela BAIXA: a entrega que atravessa a meia-noite fica no dia em que foi entregue", () => {
  const virada: CourierRunView = {
    ...view,
    serverNow: "2026-09-19T03:15:00.000Z", // 00:15 em Sao Paulo
    history: [
      {
        ...view.history[0]!,
        code: "#D-1050",
        dispatchedAt: "2026-09-19T02:52:00.000Z", // 23:52 de ontem
        deliveredAt: "2026-09-19T03:07:00.000Z", // 00:07 de hoje
      },
      {
        ...view.history[1]!,
        code: "#D-1049",
        dispatchedAt: "2026-09-19T02:30:00.000Z", // 23:30 de ontem
        deliveredAt: "2026-09-19T02:45:00.000Z", // 23:45 de ontem
      },
    ],
  };
  const now = Date.parse(virada.serverNow);
  assert.deepEqual(
    historyFor(virada, "today", now, SP).map((entry) => entry.code),
    ["#D-1050"],
    "entra a baixada depois da meia-noite, sai a baixada antes dela",
  );
});

test("o fuso da FILIAL manda quando a view o traz; sem ele, o do aparelho", () => {
  const comFuso: CourierRunView = {
    ...view,
    branch: { ...view.branch, timezone: "America/Sao_Paulo" },
  };
  assert.equal(timeZoneFor(comFuso, "UTC"), "America/Sao_Paulo");
  // API mais antiga, sem o campo: o aparelho continua valendo.
  assert.equal(timeZoneFor(view, "UTC"), "UTC");
  assert.equal(timeZoneFor(view), undefined);
  // Fuso que o navegador nao conhece nao pode derrubar a tela.
  const torto: CourierRunView = {
    ...view,
    branch: { ...view.branch, timezone: "Nao/Existe" },
  };
  assert.equal(timeZoneFor(torto, "UTC"), "UTC");
});

test("a lista de Hoje segue o fuso da filial, nao o do aparelho", () => {
  // Filial em Sao Paulo, aparelho em Toquio: 19:52 de 18/09 em SP e 07:52 de
  // 19/09 em Toquio — pelo relogio do aparelho a entrega seria de "amanha".
  const comFuso: CourierRunView = {
    ...view,
    branch: { ...view.branch, timezone: "America/Sao_Paulo" },
  };
  const now = Date.parse(comFuso.serverNow);
  const zone = timeZoneFor(comFuso, "Asia/Tokyo");
  assert.deepEqual(
    historyFor(comFuso, "today", now, { timeZone: zone }).map(
      (entry) => entry.code,
    ),
    ["#D-1038", "#D-1035", "#D-1031", "#D-1029"],
  );
});

test("o dia da entrega: 'hoje' ou dia da semana com numero", () => {
  const now = Date.parse(view.serverNow);
  assert.equal(historyDayLabel(view.history[0]!, now, SP), "hoje");
  assert.equal(historyDayLabel(view.history[4]!, now, SP), "qua 16");
});

test("a janela do periodo em palavras", () => {
  const now = Date.parse(view.serverNow);
  assert.equal(periodRangeLabel("days7", now, SP), "12 a 18 de setembro");
  assert.equal(
    periodRangeLabel("days30", now, SP),
    "20 de agosto a 18 de setembro",
  );
  assert.equal(periodRangeLabel("today", now, SP), "");
});

test("a linha de pagamento segue a decisao do dono, caso a caso", () => {
  const line = (
    method: string,
    totalCents: number | null,
    changeForCents: number | null,
  ) => paymentLine({ method, totalCents, changeForCents });
  assert.deepEqual(
    {
      ...line("CASH", 8490, 10000),
      details: line("CASH", 8490, 10000)!.details.map(nbsp),
    },
    { method: "Dinheiro", details: ["R$ 84,90", "troco para R$ 100,00"] },
  );
  assert.deepEqual(line("CASH", 8490, null)!.details.map(nbsp), ["R$ 84,90"]);
  assert.equal(line("PIX", 8490, null)!.method, "Pix na entrega");
  assert.equal(
    line("CARD_ON_DELIVERY", 8490, null)!.method,
    "Cartão na entrega",
  );
  assert.deepEqual(line("PAID_ONLINE", null, null), {
    method: "Já pago",
    details: [],
  });
  // totalCents nulo e "ja pago" seja qual for o metodo: o valor so aparece
  // quando o motoboy recebe na porta.
  assert.deepEqual(line("CASH", null, null), {
    method: "Já pago",
    details: [],
  });
  // Metodo que a tela nao conhece sai cru, nunca escondido atras de um rotulo.
  assert.equal(line("MEAL_TICKET", 1000, null)!.method, "meal ticket");
  // Troco menor que o total nao e troco: a frase para no valor.
  assert.deepEqual(line("CASH", 8490, 5000)!.details.map(nbsp), ["R$ 84,90"]);
  assert.equal(paymentLine(null), null);
});

/*
 * O VOCABULARIO QUE O SERVIDOR DE FATO GRAVA (`CourierStopPaymentMethod`).
 *
 * O dicionario conhecia `CASH`, `PIX`, `CARD` — nomes que esta rota nunca
 * manda. O enum do portal e outro, e o mais comum de todos, o dinheiro na
 * porta, caia no plano B e chegava ao motoboy como "cash on delivery".
 */
test("os metodos do enum do portal chegam em portugues, nao em ingles cru", () => {
  const method = (name: string, totalCents: number | null = 8490) =>
    paymentLine({ method: name, totalCents, changeForCents: null })!.method;
  assert.equal(method("CASH_ON_DELIVERY"), "Dinheiro");
  assert.equal(method("CARD_ON_DELIVERY"), "Cartão na entrega");
  assert.equal(method("PIX_ON_DELIVERY"), "Pix na entrega");
  assert.equal(method("VOUCHER_ON_DELIVERY"), "Vale na entrega");
  assert.equal(method("UNKNOWN"), "Forma não informada");
  // Ja pago e cortesia chegam sem valor: a frase e a de "nada a receber".
  assert.equal(method("PREPAID", null), "Já pago");
  assert.equal(method("COURTESY", null), "Já pago");
  // Cortesia COM valor a receber e contradicao do servidor; a tela diz o nome
  // que ele mandou, traduzido, em vez de fingir que sabe o que fazer.
  assert.equal(method("COURTESY"), "Cortesia");
});

/*
 * O SELETOR "COMO O CLIENTE PAGOU" (26/09/2026) — o que ele oferece em cada
 * porta, o que o "Entreguei" leva, e a regra que vale acima de todas: ele
 * NUNCA bloqueia o toque por falta de resposta.
 */
const ativa = view.run.stops[1]!;
const comPagamento = (
  payment: Partial<NonNullable<CourierStop["payment"]>> & { method: string },
): CourierStop => ({
  ...ativa,
  payment: {
    changeForCents: null,
    totalCents: 8490,
    declared: null,
    needsDeclaration: true,
    ...payment,
  },
});

test("declarationPlan: cartao oferece Credito/Debito; UNKNOWN as cinco; dinheiro sem nota so a nota", () => {
  const cartao = declarationPlan(comPagamento({ method: "CARD_ON_DELIVERY" }));
  assert.deepEqual(cartao?.choices.map((choice) => choice.method), [
    "CREDIT_MACHINE",
    "DEBIT_MACHINE",
  ]);
  assert.deepEqual(cartao?.choices.map((choice) => choice.label), [
    "Crédito",
    "Débito",
  ]);
  assert.equal(cartao?.tenderedPrefillCents, null, "cartao nao tem nota");
  const balcao = declarationPlan(comPagamento({ method: "UNKNOWN" }));
  assert.deepEqual(balcao?.choices.map((choice) => choice.method), [
    "CASH",
    "CREDIT_MACHINE",
    "DEBIT_MACHINE",
    "PIX_EXTERNAL",
    "VOUCHER",
  ]);
  assert.equal(balcao?.tenderedPrefillCents, 8490);
  // Dinheiro sem nota combinada: nenhum botao, so o campo — ja com o total.
  const dinheiro = declarationPlan(comPagamento({ method: "CASH_ON_DELIVERY" }));
  assert.deepEqual(dinheiro?.choices, []);
  assert.equal(dinheiro?.tenderedPrefillCents, 8490);
  // O vocabulario antigo (`CASH`, `CARD`) e lido do mesmo jeito.
  assert.deepEqual(declarationPlan(comPagamento({ method: "CASH" }))?.choices, []);
  assert.equal(
    declarationPlan(comPagamento({ method: "CARD" }))?.choices.length,
    2,
  );
  // O servidor nao pediu: nada. Inclusive na fixture inteira (a ativa e
  // dinheiro COM nota; a proxima pede, mas a proxima nao e a ativa).
  assert.equal(
    declarationPlan(comPagamento({ method: "UNKNOWN", needsDeclaration: false })),
    null,
  );
  assert.equal(declarationPlan({ ...ativa, payment: null }), null);
  assert.equal(declarationPlan(ativa), null);
});

test("parseTendered: reais como ele digita viram centavos — e o que a tela nao entende e recusado", () => {
  assert.deepEqual(parseTendered("100"), { kind: "cents", cents: 10000 });
  assert.deepEqual(parseTendered("100,00"), { kind: "cents", cents: 10000 });
  assert.deepEqual(parseTendered("100.5"), { kind: "cents", cents: 10050 });
  assert.deepEqual(parseTendered("R$ 84,90"), { kind: "cents", cents: 8490 });
  assert.deepEqual(parseTendered(" 20 "), { kind: "cents", cents: 2000 });
  // Vazio: ele apagou de proposito — a nota fica sem dizer, sem erro.
  assert.deepEqual(parseTendered(""), { kind: "none" });
  assert.deepEqual(parseTendered("R$ "), { kind: "none" });
  // O que nao e um valor em reais NAO vira numero: "1.000" seria lido como
  // R$ 1,00 por um parser ingenuo, e isso e inventar dinheiro.
  for (const torto of ["abc", "1.000", "10,000", "0", "0,00", "-5", "1e3"])
    assert.deepEqual(parseTendered(torto), { kind: "invalid" }, torto);
  assert.equal(formatTenderedInput(8490), "84,90");
  assert.equal(formatTenderedInput(10000), "100,00");
});

test("declarationRequest: o corpo do Entreguei — e nunca um bloqueio por falta de resposta", () => {
  const cartao = comPagamento({ method: "CARD_ON_DELIVERY" });
  // Sem escolha: sobe SEM corpo. A declaracao e convite, nao portao.
  assert.deepEqual(declarationRequest(cartao, null), { ok: true, declaration: null });
  assert.deepEqual(
    declarationRequest(cartao, { stopId: "del-1042", method: "DEBIT_MACHINE", tendered: null }),
    { ok: true, declaration: { paymentMethod: "DEBIT_MACHINE" } },
  );
  // A escolha de OUTRA parada nao vale para esta.
  assert.deepEqual(
    declarationRequest(cartao, { stopId: "del-1045", method: "DEBIT_MACHINE", tendered: null }),
    { ok: true, declaration: null },
  );
  // Sem plano (o servidor nao pediu): sem corpo, mesmo com rascunho perdido.
  assert.deepEqual(
    declarationRequest(ativa, { stopId: "del-1042", method: "CASH", tendered: "100" }),
    { ok: true, declaration: null },
  );
  // Dinheiro sem nota combinada: a forma e dinheiro por definicao, e o toque
  // sem mexer em nada declara a nota que estava na tela — o total.
  const dinheiro = comPagamento({ method: "CASH_ON_DELIVERY" });
  assert.deepEqual(declarationRequest(dinheiro, null), {
    ok: true,
    declaration: { paymentMethod: "CASH", tenderedCents: 8490 },
  });
  assert.deepEqual(
    declarationRequest(dinheiro, { stopId: "del-1042", method: null, tendered: "100" }),
    { ok: true, declaration: { paymentMethod: "CASH", tenderedCents: 10000 } },
  );
  // Campo apagado: dinheiro, sem nota — nunca zero.
  assert.deepEqual(
    declarationRequest(dinheiro, { stopId: "del-1042", method: null, tendered: "" }),
    { ok: true, declaration: { paymentMethod: "CASH" } },
  );
  // A nota ilegivel e o UNICO caminho que nao manda — e diz o que corrigir.
  assert.deepEqual(
    declarationRequest(dinheiro, { stopId: "del-1042", method: null, tendered: "abc" }),
    { ok: false, error: "Confira a nota recebida: só números, em reais." },
  );
  // UNKNOWN com Dinheiro escolhido: a nota tambem sobe, pre-preenchida.
  assert.deepEqual(
    declarationRequest(comPagamento({ method: "UNKNOWN" }), { stopId: "del-1042", method: "CASH", tendered: null }),
    { ok: true, declaration: { paymentMethod: "CASH", tenderedCents: 8490 } },
  );
  // Pix escolhido no UNKNOWN: so a forma, mesmo que ele tenha digitado nota.
  assert.deepEqual(
    declarationRequest(comPagamento({ method: "UNKNOWN" }), { stopId: "del-1042", method: "PIX_EXTERNAL", tendered: "100" }),
    { ok: true, declaration: { paymentMethod: "PIX_EXTERNAL" } },
  );
});

test("nextOpenStop e returnSummary: a proxima parada e as contagens da volta", () => {
  assert.equal(nextOpenStop(view)?.deliveryId, "del-1042");
  assert.equal(nextOpenStop(allReported), null);
  // A relatada nao conta como proxima; a cancelada tampouco.
  const cancelada = withStops(view, (stop) =>
    stop.deliveryId === "del-1042" ? { ...stop, status: "CANCELLED" } : stop,
  );
  assert.equal(nextOpenStop(cancelada)?.deliveryId, "del-1045");
  assert.deepEqual(returnSummary(view), { reported: 1, declared: 0 });
  const comDeclarada = withStops(allReported, (stop) =>
    stop.deliveryId === "del-1045"
      ? {
          ...stop,
          payment: {
            ...stop.payment!,
            declared: { method: "DEBIT_MACHINE", tenderedCents: null, at: "2026-09-18T23:05:00.000Z" },
            needsDeclaration: false,
          },
        }
      : stop,
  );
  assert.deepEqual(returnSummary(comDeclarada), { reported: 3, declared: 1 });
  assert.deepEqual(returnSummary(withStops(cancelada, (stop) => stop)), {
    reported: 1,
    declared: 0,
  });
});

test("tel: a partir do telefone como o servidor o manda", () => {
  assert.equal(telHref("(11) 98765-1042"), "tel:+5511987651042");
  assert.equal(telHref("+55 11 3815-2040"), "tel:+551138152040");
  assert.equal(telHref("5511987651042"), "tel:+5511987651042");
  assert.equal(telHref(null), null);
  assert.equal(telHref("12"), null);
});

/*
 * O HEROI DE "SEU PAGAMENTO" E O ESTADO DO TOTAL.
 *
 * A lista de entregas, tres linhas abaixo do heroi, sempre escolheu entre a
 * frase "sem valor" e o valor formatado. O heroi imprimia moeda sem
 * condicional — e por isso um entregador recem-cadastrado, que so tem o estado
 * `nada`, abria o portal e lia "R$ 0,00" em 2,5rem. Aqui o heroi passa a
 * obedecer a mesma regra da lista dele.
 */
const pagamento = (pay: CourierPay) => payBlock(pay);

test("nada calculado: o heroi vira FRASE — nenhuma moeda, e a legenda conta as que esperam", () => {
  const bloco = pagamento(parseRunView(semValor).today.pay);
  assert.equal(bloco.kind, "reason");
  assert.equal(bloco.hero, "Ainda sem valor");
  assert.equal(/R\$/.test(bloco.hero), false, "moeda nenhuma sai do heroi");
  assert.equal(bloco.legend, "3 entregas esperando valor");
  // Sem modelo definido o kicker nao repete vocabulario de cadastro.
  assert.equal(bloco.kicker, "Seu pagamento");
});

test("parcial: o valor sai, mas o kicker diz 'ate agora' e a legenda diz quantas faltam", () => {
  const bloco = pagamento(view.today.pay);
  assert.equal(bloco.kind, "money");
  assert.equal(nbsp(bloco.hero), "R$ 56,52");
  assert.equal(
    bloco.kicker,
    "Seu pagamento até agora · por km de rota prevista",
  );
  assert.equal(bloco.legend, "6 entregas com valor · 1 ainda sem");
});

test("completo: o total do periodo sai inteiro; zero entrega vale zero de verdade", () => {
  const completo = pagamento({
    model: "PER_KM",
    estado: "completo",
    cents: 5652,
    calculadas: 7,
    pendentes: 0,
    motivos: [],
  });
  assert.equal(completo.kind, "money");
  assert.equal(nbsp(completo.hero), "R$ 56,52");
  assert.equal(completo.kicker, "Seu pagamento · por km de rota prevista");
  assert.equal(completo.legend, "7 entregas com valor");
  // Periodo SEM nenhuma entrega: o zero aqui e uma conta que o servidor fez.
  const vazio = pagamento({
    model: "PER_KM",
    estado: "completo",
    cents: 0,
    calculadas: 0,
    pendentes: 0,
    motivos: [],
  });
  assert.equal(nbsp(vazio.hero), "R$ 0,00");
  assert.equal(vazio.legend, "Nenhuma entrega neste período.");
});
