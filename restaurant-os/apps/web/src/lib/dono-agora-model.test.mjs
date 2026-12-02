import assert from "node:assert/strict";
import test from "node:test";

import screenTexts from "../dono/screens/texts.pt-BR.ts";
import shellTexts from "../dono/shell/texts.pt-BR.ts";

const pt = { ...screenTexts, ...shellTexts };
import {
  DONO_STALE_STAMP_MS,
  ageLine,
  agoraView,
  compareLine,
  copyAgeDays,
  hotLine,
  liveLines,
  needAction,
  needRows,
  offlineLine,
  opensLine,
  salesTitle,
  yesterdayLines,
} from "./dono-agora-model.js";

function say(phrase) {
  if (!phrase) return null;
  const template = pt[phrase.key];
  assert.ok(template !== undefined, `chave sem texto: ${phrase.key}`);
  return template.replace(/\{(\w+)\}/g, (whole, name) => {
    const value = phrase.vars?.[name];
    if (value === undefined) return whole;
    return typeof value === "object" ? say({ key: value.key, vars: value.vars ?? {} }) : String(value);
  });
}

const SP = { timeZone: "America/Sao_Paulo", locale: "pt-BR" };
const NOW = Date.parse("2026-11-27T23:14:00Z"); // sexta, 20:14 em SP
const at = (minutes) => new Date(NOW + minutes * 60_000).toISOString();
const ALL = { sales: true, orders: true, menu: true, menuEdit: true, stores: true, storesPause: true, partnerPause: true, alerts: true, alertsAct: true, settings: true };

const HOME = {
  asOf: at(0),
  day: "2026-11-27",
  open: { state: "open", opensAt: null, closesAt: at(150) },
  stores: { selling: 3, total: 3, issues: [] },
  need: { open: 2, top: [] },
  sales: { revenueCents: 490_750, orders: 52, avgTicketCents: 9_437, cancelled: 1, compare: { label: "sexta passada", untilNowCents: 481_100, totalCents: 700_000 }, hours: [] },
  live: { active: 13, late: 2 },
  hot: [{ productId: "p1", name: "Coca-Cola 2 litros", thumbUrl: null, qty: 31 }],
  yesterday: null,
};

const view = (over = {}) =>
  agoraView({
    home: { data: HOME, status: "success", isFetching: false, isError: false, dataUpdatedAt: NOW - 4 * 60_000 },
    can: ALL,
    online: true,
    deviceNowMs: NOW,
    serverNowMs: NOW,
    region: SP,
    ...over,
  });

/* ---------------------------------------------------------------- estados */

test("com copia: tudo na tela com o carimbo, sem esqueleto", () => {
  const v = view();
  assert.equal(v.mode, "ready");
  assert.equal(say(v.stamp), "Atualizado às 20:10");
  assert.deepEqual(v.blocks, { stores: true, need: true, sales: true, live: true, hot: true, yesterday: false, opens: false });
  assert.equal(v.afterHours, false);
  assert.equal(v.oldDay, false);
});

test("atualizacao de 20 s nao pisca 'Atualizando'; copia velha sendo lida diz 'Atualizando'", () => {
  const fresh = view({ home: { data: HOME, status: "success", isFetching: true, dataUpdatedAt: NOW - 20_000 } });
  assert.equal(say(fresh.stamp), "Atualizado agora");
  const old = view({ home: { data: HOME, status: "success", isFetching: true, dataUpdatedAt: NOW - DONO_STALE_STAMP_MS - 1 } });
  assert.equal(say(old.stamp), "Atualizando");
});

test("leitura nova falhou com copia na tela: a copia fica, o carimbo diz e oferece de novo", () => {
  const v = view({ home: { data: HOME, status: "success", isFetching: false, isError: true, dataUpdatedAt: NOW - 4 * 60_000 } });
  assert.equal(v.mode, "ready");
  assert.equal(say(v.stamp), "Não atualizou. Mostrando 20:10");
  assert.equal(v.retry, true);
});

test("sem conexao com copia: a tela segue com o carimbo (a faixa global avisa)", () => {
  const v = view({ online: false, home: { data: HOME, status: "success", isFetching: false, isError: true, dataUpdatedAt: NOW - 4 * 60_000 } });
  assert.equal(v.mode, "ready");
  assert.equal(say(v.stamp), "Atualizado às 20:10");
  assert.equal(say(offlineLine(NOW - 4 * 60_000, SP)), "Sem conexão: mostrando 20:10");
  assert.equal(say(offlineLine(0, SP)), "Sem conexão");
});

test("sem copia: carregando, erro e sem conexao (nunca a tela de entrar)", () => {
  assert.equal(view({ home: { status: "pending" } }).mode, "loading");
  assert.equal(view({ home: { status: "error" } }).mode, "error");
  assert.equal(view({ home: { status: "error" } }).retry, true);
  assert.equal(view({ online: false, home: { status: "pending" } }).mode, "offline");
});

test("sem permissao: o bloco some; sem nenhuma, a tela diz", () => {
  const noSales = view({ can: { ...ALL, sales: false } });
  assert.deepEqual([noSales.blocks.sales, noSales.blocks.hot, noSales.blocks.live, noSales.blocks.stores], [false, false, true, true]);
  const noAlerts = view({ can: { ...ALL, alerts: false } });
  assert.equal(noAlerts.blocks.need, false);
  const noStores = view({ can: { ...ALL, stores: false } });
  assert.equal(noStores.blocks.stores, false);
  const none = view({ can: { ...ALL, sales: false, orders: false, stores: false, alerts: false } });
  assert.equal(none.mode, "denied");
  assert.equal(view({ can: null }).mode, "denied");
});

test("fora do expediente e sem venda: Ontem e Abre as", () => {
  const closed = { ...HOME, open: { state: "closed", opensAt: at(22 * 60), closesAt: null }, sales: { ...HOME.sales, revenueCents: 0, orders: 0, compare: null }, live: { active: 0, late: 0 }, hot: [], yesterday: { revenueCents: 612_000, orders: 61, compareCents: 600_000 } };
  const v = view({ home: { data: closed, status: "success", dataUpdatedAt: NOW } });
  assert.equal(v.afterHours, true);
  assert.deepEqual(v.blocks, { stores: true, need: true, sales: false, live: false, hot: false, yesterday: true, opens: true });
  const y = yesterdayLines(closed);
  assert.equal(y.cents, 612_000);
  assert.equal(say(y.orders), "61 pedidos");
  assert.equal(say(y.compare), "2% acima da quinta passada");
  assert.equal(say(opensLine(closed.open, NOW, SP)), "Abre amanhã às 18:14");
  // Fechado mas ja vendeu (fechou mais cedo): continua mostrando o dia.
  const soldClosed = view({ home: { data: { ...closed, sales: HOME.sales }, status: "success", dataUpdatedAt: NOW } });
  assert.equal(soldClosed.afterHours, false);
  // Sem o "ontem" do servidor, o bloco nao aparece vazio.
  assert.equal(view({ home: { data: { ...closed, yesterday: null }, status: "success", dataUpdatedAt: NOW } }).blocks.yesterday, false);
});

test("copia de OUTRO dia nao se passa por hoje", () => {
  const yesterdayCopy = { ...HOME, day: "2026-11-26" };
  const v = view({ home: { data: yesterdayCopy, status: "success", isFetching: true, dataUpdatedAt: NOW - 14 * 3_600_000 } });
  assert.equal(v.oldDay, true);
  assert.equal(v.blocks.live, false, "pedidos ao vivo de ontem nao aparecem");
  assert.equal(v.blocks.hot, false);
  assert.equal(say(salesTitle(v, yesterdayCopy, SP)), "Vendido em 26/11");
  assert.equal(say(salesTitle(view(), HOME, SP)), "Vendido hoje");
  assert.equal(say(v.stamp), "Atualizando");
  assert.equal(copyAgeDays(yesterdayCopy, NOW, SP.timeZone), 1);
});

test("carimbo: agora, hoje, ontem, outra data", () => {
  assert.equal(say(ageLine(NOW - 30_000, NOW, SP)), "Atualizado agora");
  assert.equal(say(ageLine(NOW - 3_600_000, NOW, SP)), "Atualizado às 19:14");
  assert.equal(say(ageLine(NOW - 22 * 3_600_000, NOW, SP)), "Atualizado ontem, 22:14");
  assert.equal(say(ageLine(NOW - 3 * 86_400_000, NOW, SP)), "Atualizado em 24/11, 20:14");
  assert.equal(ageLine(0, NOW, SP), null);
});

/* ------------------------------------------------------------- blocos */

test("comparacao com o mesmo dia da semana passada, com o artigo certo", () => {
  assert.equal(say(compareLine(HOME)), "2% acima da sexta passada");
  assert.equal(say(compareLine({ ...HOME, sales: { ...HOME.sales, revenueCents: 400_000 } })), "17% abaixo da sexta passada");
  assert.equal(say(compareLine({ ...HOME, sales: { ...HOME.sales, revenueCents: 481_500 } })), "Mesmo ritmo da sexta passada");
  assert.equal(say(compareLine({ ...HOME, day: "2026-11-28" })), "2% acima do sábado passado");
  const none = { ...HOME, sales: { ...HOME.sales, compare: { label: "sexta passada", untilNowCents: 0, totalCents: 0 } } };
  assert.equal(say(compareLine(none)), "Sem venda na sexta passada até esta hora");
  assert.equal(compareLine({ ...none, sales: { ...none.sales, revenueCents: 0 } }), null);
  assert.equal(compareLine({ ...HOME, sales: { ...HOME.sales, compare: null } }), null);
  assert.equal(say(compareLine({ ...HOME, day: "" })), "2% acima de sexta passada");
});

test("pedidos ao vivo e atrasados, singular e plural", () => {
  const many = liveLines({ active: 13, late: 2 });
  assert.equal(say(many.main), "13 pedidos em andamento");
  assert.equal(say(many.late), "2 atrasados");
  assert.equal(say(liveLines({ active: 1, late: 1 }).main), "1 pedido em andamento");
  assert.equal(say(liveLines({ active: 1, late: 1 }).late), "1 atrasado");
  assert.equal(say(liveLines({ active: 0, late: 0 }).main), "Nenhum pedido em andamento");
  assert.equal(liveLines({ active: 0, late: 0 }).late, null);
  assert.equal(say(liveLines(null).main), "Nenhum pedido em andamento");
});

test("mais pedido hoje: uma linha", () => {
  assert.equal(say(hotLine(HOME.hot)), "Coca-Cola 2 litros · 31");
  assert.equal(hotLine([]), null);
  assert.equal(hotLine([{ name: "  " }]), null);
});

test("abre as: hoje, amanha, outra data e sem horario", () => {
  assert.equal(say(opensLine({ state: "closed", opensAt: at(60) }, NOW, SP)), "Abre às 21:14");
  assert.equal(say(opensLine({ state: "closed", opensAt: at(60 * 24 * 3) }, NOW, SP)), "Abre em 30/11 às 20:14");
  assert.equal(say(opensLine({ state: "closed", opensAt: null }, NOW, SP)), "Sem horário de abertura informado");
  assert.equal(say(opensLine({ state: "closed", opensAt: at(-5) }, NOW, SP)), "Sem horário de abertura informado");
});

test("precisa de voce: ate 3 linhas, a acao certa e o destino desta fatia", () => {
  const top = [
    { id: "n1", kind: "partner_store_closed", severity: "critical", title: "iFood fechou", detail: "Dom Vitório", since: at(-12), target: { type: "store", id: "b-dom" } },
    { id: "n2", kind: "late_order", severity: "warning", title: "Pedido 412 atrasado", detail: "", since: at(-5), target: { type: "order", id: "o412" } },
    { id: "n3", kind: "low_stock", severity: "info", title: "Coca acabando", detail: "", since: at(-1), target: { type: "product", id: "p1" } },
    { id: "n4", kind: "other", severity: "info", title: "Quarto", detail: "", since: at(-1), target: { type: "alert", id: "a4" } },
  ];
  const rows = needRows({ open: 5, top });
  assert.equal(rows.rows.length, 3);
  assert.deepEqual(rows.rows.map((row) => say(row.action)), ["Ver loja", "Ver pedido", "Ver produto"]);
  assert.deepEqual(rows.rows[0].action.route, { folha: "lojas", loja: "b-dom" });
  assert.deepEqual(rows.rows[1].action.route, { folha: "aviso", aviso: "n2" });
  assert.equal(say(rows.more), "Ver os 5 avisos");
  assert.equal(needRows({ open: 0, top: [] }).empty, true);
  assert.equal(needRows({ open: 2, top: top.slice(0, 2) }).more, null);
  assert.equal(say(needAction(top[3])), "Ver aviso");
});
