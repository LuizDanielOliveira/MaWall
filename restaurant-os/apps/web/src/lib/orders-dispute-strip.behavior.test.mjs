import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/*
 * A FAIXA "N DISPUTA(S)" SO COM A DISPUTA FORA DE VISTA (Onda 3, A6).
 *
 * A faixa vermelha ocupava o lugar de uma linha mesmo com a linha da disputa
 * logo abaixo, dizendo "Negociacao · 12:30". Agora ela aparece so quando a
 * coluna NAO mostra a disputa: outra marca, outra pagina da coluna, outro
 * filtro, outra aba ou a busca -- e fala so dessas: a contagem e o clique
 * (que abre, entre elas, a do prazo mais curto).
 *
 * A conta e pura (`orders-queue.ts`) e roda aqui com as mesmas pecas da
 * Central: `queueGroupsOf` recorta a aba e `paginateQueue` faz as paginas. O
 * comportamento com a coluna medindo de verdade (as paginas nao mudam com a
 * faixa) esta em `orders-dispute-rail-pages.behavior.test.mjs`. O ultimo
 * teste prende que a Central desenha a faixa por esta conta.
 */
registerTsxHooks();

const { disputesOutOfSight, disputeToOpen, paginateQueue, queueGroupsOf } = await import(
  "../components/orders/orders-queue.ts"
);

const linhas = (...ids) => ids.map((id) => ({ id }));

/** A fila como a Central a monta: todos os grupos que vieram do servidor. */
const FILA = [
  { key: "decidir", rows: linhas("disputa-1", "aceite-1") },
  { key: "prontos", rows: linhas("pronto-1", "pronto-2") },
  { key: "producao", rows: linhas("cozinha-1") },
  { key: "agendados", rows: linhas("agendado-1") },
  { key: "concluidos", rows: linhas("feito-1", "disputa-depois") },
];

const DISPUTA = { orderId: "disputa-1", expiresAt: "2026-11-12T22:30:00.000Z" };

/** As disputas fora de vista, com a aba recortada como a Central faz. */
function foraDeVista({ disputes = [DISPUTA], groups = FILA, tab = "agora", searching = false, visibleIds } = {}) {
  return disputesOutOfSight({
    disputes,
    groups: queueGroupsOf(groups, tab, searching),
    doneExpanded: tab === "concluidos" || searching,
    visibleIds,
  });
}
const faixa = (opcoes) => foraDeVista(opcoes).length > 0;

test("com a linha da disputa a vista na coluna, nao ha faixa", () => {
  // Sem paginador (tudo cabe): a linha esta montada.
  assert.equal(faixa(), false);
  // Com paginador, na pagina aberta.
  assert.equal(faixa({ visibleIds: new Set(["disputa-1", "aceite-1"]) }), false);
  // Sob a busca que a encontrou: a linha esta la.
  assert.equal(faixa({ searching: true, groups: [{ key: "decidir", rows: linhas("disputa-1") }] }), false);
});

test("com a disputa em OUTRA PAGINA da coluna, ha faixa", () => {
  // As paginas de verdade: 3 linhas por pagina, a disputa e a quarta.
  const grupos = [{ key: "decidir", orders: linhas("aceite-1", "aceite-2", "aceite-3", "disputa-1") }];
  const paginas = paginateQueue({ groups: grupos, rowHeight: () => 60, headHeight: 20, available: 200 });
  assert.equal(paginas.length, 2, "o caso nao pagina");
  const fila = [{ key: "decidir", rows: grupos[0].orders }];
  assert.equal(faixa({ groups: fila, visibleIds: new Set(paginas[0]) }), true, "pagina 1, disputa na 2");
  assert.equal(faixa({ groups: fila, visibleIds: new Set(paginas[1]) }), false, "pagina 2, onde ela esta");
});

test("com a disputa em OUTRO FILTRO, OUTRA MARCA ou fora da BUSCA, ha faixa", () => {
  // O servidor so devolve o recorte: a linha da disputa nao veio.
  const semADisputa = FILA.map((group) => ({
    ...group,
    rows: group.rows.filter((row) => row.id !== "disputa-1"),
  }));
  assert.equal(faixa({ groups: semADisputa }), true, "filtro ou marca");
  assert.equal(faixa({ groups: semADisputa, searching: true }), true, "busca");
  // Disputa sem pedido ligado nunca esta numa linha.
  assert.equal(faixa({ disputes: [{ orderId: null, expiresAt: null }] }), true, "sem pedido");
});

test("com a disputa em OUTRA ABA (ou no grupo recolhido), ha faixa", () => {
  assert.equal(faixa({ tab: "agendados" }), true, "aba Agendados");
  assert.equal(faixa({ tab: "concluidos" }), true, "aba Concluidos");
  // A disputa depois da entrega mora em Concluidos: na aba dela, a vista.
  const depois = { orderId: "disputa-depois", expiresAt: null };
  assert.equal(faixa({ disputes: [depois], tab: "concluidos" }), false, "na aba dela");
  // Na aba Agora ela esta em outra aba; na busca o grupo abre.
  assert.equal(faixa({ disputes: [depois] }), true, "aba Agora");
  assert.equal(faixa({ disputes: [depois], searching: true }), false, "busca abre o grupo");
  // Grupo recolhido (a lista nao monta as linhas dele): fora de vista.
  const recolhido = (doneExpanded) =>
    disputesOutOfSight({ disputes: [depois], groups: FILA, doneExpanded }).length > 0;
  assert.equal(recolhido(false), true, "grupo recolhido");
  assert.equal(recolhido(true), false, "grupo aberto");
});

test("D5: a faixa fala SO das disputas fora de vista: a contagem e o clique", () => {
  const perto = { orderId: "disputa-1", expiresAt: "2026-11-12T22:05:00.000Z" };
  const fora = { orderId: "nao-veio", expiresAt: "2026-11-12T22:40:00.000Z" };
  const foraSemPedido = { orderId: null, expiresAt: "2026-11-12T22:10:00.000Z" };
  const lista = foraDeVista({ disputes: [perto, fora, foraSemPedido] });
  // A disputa-1 esta a vista: fica de fora da contagem.
  assert.deepEqual(lista, [fora, foraSemPedido]);
  // O clique abre, ENTRE AS FORA DE VISTA, a do prazo mais curto que tem
  // pedido -- nunca a que ja esta na tela (que tem o prazo mais curto de todos).
  assert.equal(disputeToOpen(lista), "nao-veio");
  assert.equal(faixa({ disputes: [] }), false, "sem disputa, sem faixa");
});

test("o clique abre a disputa do prazo mais curto, nao a primeira da lista", () => {
  const disputas = [
    { orderId: "longe", expiresAt: "2026-11-12T23:40:00.000Z" },
    { orderId: null, expiresAt: "2026-11-12T23:50:00.000Z" },
    { orderId: "perto", expiresAt: "2026-11-12T22:05:00.000Z" },
    { orderId: "sem-prazo", expiresAt: null },
  ];
  assert.equal(disputeToOpen(disputas), "perto");
  // Nenhuma com prazo publicado: a primeira com pedido.
  assert.equal(disputeToOpen([{ orderId: null }, { orderId: "a", expiresAt: null }, { orderId: "b" }]), "a");
  assert.equal(disputeToOpen([]), null);
});

test("a Central desenha a faixa pela conta acima, reserva a altura dela e o clique abre pela mesma lista", () => {
  const center = readFileSync(
    new URL("../components/orders/OrdersCenter.tsx", import.meta.url),
    "utf8",
  ).replace(/\r\n/g, "\n");
  const faixaNoFonte = center.slice(
    center.indexOf('<div className="orders-priority-rail"') - 80,
    center.indexOf("orders.center.disputeDeadline"),
  );
  assert.match(
    faixaNoFonte,
    /\{unseenDisputes\.length > 0 && \(\s*<div className="orders-priority-rail" ref=\{disputeRailRef\}>/,
    "a faixa voltou a aparecer com qualquer disputa, ou largou a reserva de altura",
  );
  assert.match(faixaNoFonte, /className="orders-dispute-badge"/);
  assert.match(faixaNoFonte, /disputeToOpen\(unseenDisputes\)/, "o clique largou as disputas fora de vista");
  // E leva a coluna ate a linha da disputa, quando ela esta nesta coluna.
  assert.match(
    faixaNoFonte,
    /setSelectedOrderId\(target\);[\s\S]*?queue\.revealRow\(target\);/,
    "o clique nao leva a coluna ate a linha",
  );
  assert.match(faixaNoFonte, /orders\.center\.disputes", \{ count: unseenDisputes\.length \}/, "a contagem e de todas as disputas");
  // A conta le a coluna de verdade: a aba recortada, a pagina aberta e o
  // mesmo grupo recolhido da lista.
  assert.match(center, /disputesOutOfSight\(\{\s*disputes: openDisputes,\s*groups: tabGroups,\s*doneExpanded: queueDoneExpanded,\s*visibleIds: queue\.visibleIds,/);
  assert.match(center, /doneExpanded=\{queueDoneExpanded\}/);
  // A paginacao reserva a faixa sempre que ha disputa aberta (D4), e nenhuma
  // trava em estado segura a faixa escondida.
  assert.match(center, /rail: \{ ref: disputeRailRef, reserve: openDisputes\.length > 0 \}/);
  assert.doesNotMatch(center, /disputeSeenOn|setDisputeSeenOn/, "a trava da faixa voltou");
});
