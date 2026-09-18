import assert from "node:assert/strict";
import { createContext, runInContext } from "node:vm";
import test from "node:test";
import { authenticatedQualityFixtureScript } from "../check-web-browser-quality.mjs";

/*
 * O RELOGIO DO FIXTURE E O DA PAGINA, NAO O DO NODE (18/09/2026).
 *
 * `installDeterministicVisualMode` CONGELA o `Date` da pagina em
 * `2026-07-14T12:00:00.000Z` (ver o `qualityNow` no proprio portao). O fixture,
 * porem, e montado no Node, e um `Date.now()` escrito aqui devolve o relogio de
 * PAREDE da maquina que roda o portao — dois relogios diferentes no mesmo
 * cenario.
 *
 * Enquanto o fixture foi escrito, os dois quase coincidiam e ninguem percebeu.
 * Dois meses depois, toda sessao de mesa nascia ~66 DIAS NO FUTURO em relacao a
 * pagina: o app calculava decorrido NEGATIVO, escrevia o piso, e o portao
 * fotografava toda mesa ocupada como "< 1 min" / "agora". Pior que a foto: a
 * regra que separa "mesa em atendimento" de "sessao esquecida"
 * (`FORGOTTEN_SESSION_MINUTES`, 12 h, em
 * apps/web/src/features/operations/table-urgency.ts) deixou de ser exercitada —
 * nenhuma sessao tinha idade nenhuma para classificar.
 *
 * Este teste guarda os carimbos que o portao MEDE — o `openedAt` das sessoes
 * abertas e os instantes das contas. Eles precisam cair no PASSADO do relogio
 * congelado, dentro das faixas documentadas, e nao podem se mexer quando o
 * relogio de parede do Node anda.
 *
 * NAO e uma regra de "nenhum carimbo no futuro": o fixture tem instantes
 * legitimamente futuros (um `periodEnd` de 2026-08-01, um agendamento de
 * 2026-07-22, um `expiresAt` de 12:00:30). O assunto aqui e o subconjunto de
 * onde o aplicativo conta tempo DECORRIDO, e so esse.
 */

const PAGE_FROZEN_NOW = "2026-07-14T12:00:00.000Z";
const FORGOTTEN_SESSION_MINUTES = 12 * 60;
/** `sessionOpenedAt(index)` = 23 + index*11 min, nos indices 1, 2, 3, 5 e 6. */
const EXPECTED_ELAPSED_MINUTES = [34, 45, 56, 78, 89];
/** Cortes da fila da Conta (apps/web/src/components/billing/bill-queue.ts). */
const LATE_WAIT_MINUTES = 25;
const FORGOTTEN_BILL_MINUTES = 12 * 60;

function fixtureContext(pathname) {
  const context = createContext({
    URL,
    Response,
    location: {
      pathname,
      href: `http://quality.invalid${pathname}`,
      origin: "http://quality.invalid",
      hash: "",
    },
    fetch() {
      throw new Error("Unexpected network request in deterministic fixture");
    },
  });
  runInContext(authenticatedQualityFixtureScript(), context);
  return context;
}

function tablesFromFixture() {
  return fixtureContext("/app/tables")
    .fetch("/api/tables")
    .then((response) => response.json());
}

function openSessions(tables) {
  return tables.flatMap((table) => table.sessions ?? []);
}

/**
 * Todo instante de tempo decorrido que a tela da Conta le: os carimbos da conta
 * em si, os da sessao que a carrega, os dos eventos da linha do tempo, e o
 * `measuredAt` do saldo do topo.
 */
async function billingStamps() {
  const context = fixtureContext("/app/billing");
  const list = await (await context.fetch("/api/bills")).json();
  const outstanding = await (
    await context.fetch("/api/bills/outstanding")
  ).json();
  const bills = Array.isArray(list) ? list : (list.data ?? []);
  const stamps = [];
  const push = (label, value) => {
    if (typeof value === "string") stamps.push({ label, value });
  };
  push("outstanding.measuredAt", outstanding?.measuredAt);
  for (const bill of bills) {
    push(`${bill.id}.createdAt`, bill.createdAt);
    push(`${bill.id}.updatedAt`, bill.updatedAt);
    push(`${bill.id}.session.openedAt`, bill.session?.openedAt);
    push(`${bill.id}.session.closedAt`, bill.session?.closedAt);
    for (const event of bill.session?.events ?? []) {
      push(`${bill.id}.event[${event.type}].createdAt`, event.createdAt);
    }
    for (const payment of bill.payments ?? []) {
      push(`${bill.id}.payment.createdAt`, payment.createdAt);
    }
  }
  return { bills, stamps };
}

test("nenhum carimbo de sessao do fixture do portao e posterior ao relogio congelado da pagina", async () => {
  const frozen = Date.parse(PAGE_FROZEN_NOW);
  const sessions = openSessions(await tablesFromFixture());
  assert.equal(
    sessions.length,
    EXPECTED_ELAPSED_MINUTES.length,
    "o cenario operacional perdeu (ou ganhou) sessoes abertas",
  );
  for (const session of sessions) {
    const openedAt = Date.parse(session.openedAt);
    assert.ok(
      Number.isFinite(openedAt),
      `sessao ${session.id} sem openedAt utilizavel: ${session.openedAt}`,
    );
    assert.ok(
      openedAt <= frozen,
      `sessao ${session.id} nasce ${(
        (openedAt - frozen) /
        60_000
      ).toFixed(1)} min NO FUTURO do relogio congelado da pagina ` +
        `(${session.openedAt} > ${PAGE_FROZEN_NOW}): o app calcularia ` +
        "decorrido negativo e o portao fotografaria o piso em vez do tempo.",
    );
  }
});

test("as sessoes abertas cobrem a faixa de minutos que o portao fotografa", async () => {
  const frozen = Date.parse(PAGE_FROZEN_NOW);
  const sessions = openSessions(await tablesFromFixture());
  const elapsed = sessions
    .map((session) => (frozen - Date.parse(session.openedAt)) / 60_000)
    .sort((left, right) => left - right);
  assert.deepEqual(
    elapsed,
    EXPECTED_ELAPSED_MINUTES,
    "a faixa fotografada mudou: 34min / 45min / 56min / 1h18 / 1h29",
  );
});

test("a regra das 12 h continua exercitada: toda sessao aberta e 'em atendimento', nenhuma e 'esquecida'", async () => {
  const frozen = Date.parse(PAGE_FROZEN_NOW);
  const sessions = openSessions(await tablesFromFixture());
  for (const session of sessions) {
    const minutes = (frozen - Date.parse(session.openedAt)) / 60_000;
    assert.ok(
      minutes > 0 && minutes < FORGOTTEN_SESSION_MINUTES,
      `sessao ${session.id} com ${minutes.toFixed(1)} min nao exercita o corte ` +
        `de ${FORGOTTEN_SESSION_MINUTES} min entre "em atendimento" e ` +
        '"sessao esquecida"',
    );
  }
});

test("nenhum carimbo da fila da Conta e posterior ao relogio congelado da pagina", async () => {
  const frozen = Date.parse(PAGE_FROZEN_NOW);
  const { bills, stamps } = await billingStamps();
  assert.ok(bills.length > 0, "o fixture da Conta ficou sem contas");
  assert.ok(stamps.length >= 12, `poucos carimbos lidos: ${stamps.length}`);
  for (const { label, value } of stamps) {
    const at = Date.parse(value);
    assert.ok(Number.isFinite(at), `${label} nao e um instante: ${value}`);
    assert.ok(
      at <= frozen,
      `${label} nasce ${((at - frozen) / 60_000).toFixed(1)} min NO FUTURO do ` +
        `relogio congelado da pagina (${value} > ${PAGE_FROZEN_NOW}): ` +
        "`minutesSince` grampeia em 0 e a fila da Conta perde a espera.",
    );
  }
});

test("a fila da Conta exercita os dois cortes: os 25 min de atraso e as 12 h de esquecida", async () => {
  const frozen = Date.parse(PAGE_FROZEN_NOW);
  const { bills } = await billingStamps();
  const waited = bills.map(
    (bill) => (frozen - Date.parse(bill.createdAt)) / 60_000,
  );
  assert.ok(
    waited.some((minutes) => minutes > LATE_WAIT_MINUTES),
    `nenhuma conta passa dos ${LATE_WAIT_MINUTES} min que pintam atraso: ` +
      JSON.stringify(waited),
  );
  assert.ok(
    waited.some((minutes) => minutes >= FORGOTTEN_BILL_MINUTES),
    `nenhuma conta passa das 12 h que a separam de "esquecida": ` +
      JSON.stringify(waited),
  );
  assert.ok(
    waited.some(
      (minutes) => minutes > 0 && minutes < FORGOTTEN_BILL_MINUTES,
    ),
    "todas as contas caem em 'esquecida': a faixa em consumo ficou vazia",
  );
});

test("a mesa que lidera a faixa 'Em atendimento' tem detalhe de sessao e pre-conta no fixture", async () => {
  const frozen = Date.parse(PAGE_FROZEN_NOW);
  const context = fixtureContext("/app/tables");
  const tables = await (await context.fetch("/api/tables")).json();
  /*
   * A mesma ordenacao de `buildTableQueue`: a faixa "Em atendimento" e quem tem
   * sessao aberta sem chamado nem conta pedida, e ela ordena por espera
   * DECRESCENTE. A sonda do portao abre a PRIMEIRA linha — se o fixture nao
   * servir o detalhe dela, a aba Conta abre sem `bill.id` e a pre-conta some.
   */
  const inService = tables
    .filter(
      (table) =>
        table.sessions?.length &&
        !["WAITING_PAYMENT", "WAITING_SERVICE", "DIRTY", "BLOCKED"].includes(
          table.status,
        ),
    )
    .sort(
      (left, right) =>
        Date.parse(left.sessions[0].openedAt) -
        Date.parse(right.sessions[0].openedAt),
    );
  assert.ok(inService.length > 0, "a faixa 'Em atendimento' ficou vazia");
  const lead = inService[0];
  const session = lead.sessions[0];
  assert.ok(
    (frozen - Date.parse(session.openedAt)) / 60_000 > 0,
    "a mesa que lidera a faixa nasce no futuro da pagina",
  );
  const detail = await context.fetch(`/api/table-sessions/${session.id}`);
  assert.equal(
    detail.status,
    200,
    `o fixture nao serve o detalhe de ${session.id}, a sessao que lidera a faixa`,
  );
  const body = await detail.json();
  assert.equal(body.bill?.id, session.bill.id, "o modal abriria sem conta");
  assert.equal(
    body.bill.totalCents,
    session.bill.totalCents,
    "a lista e o modal contam totais diferentes da mesma mesa",
  );
  const preBill = await context.fetch(
    `/api/documents/bills/${body.bill.id}/pre-bill`,
  );
  assert.equal(
    preBill.status,
    200,
    `sem /api/documents/bills/${body.bill.id}/pre-bill a previa nunca abre`,
  );
});

test("nenhum carimbo de tempo decorrido anda quando o relogio de parede do Node anda", async () => {
  const realNow = Date.now;
  const readAt = async (wallClockMs) => {
    Date.now = () => wallClockMs;
    try {
      const sessions = openSessions(await tablesFromFixture());
      const { stamps } = await billingStamps();
      return [
        ...sessions.map((session) => session.openedAt),
        ...stamps.map(({ label, value }) => `${label}=${value}`),
      ];
    } finally {
      Date.now = realNow;
    }
  };
  const today = await readAt(Date.parse("2026-09-18T11:53:12.000Z"));
  const muchLater = await readAt(Date.parse("2027-03-02T04:17:45.000Z"));
  assert.deepEqual(
    today,
    muchLater,
    "o fixture ainda le o relogio de parede do Node para carimbar tempo decorrido",
  );
});
