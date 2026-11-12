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
 * filtro, outra aba ou a busca. O clique continua abrindo a disputa do prazo
 * mais curto.
 *
 * A conta e pura (`orders-queue.ts`) e roda aqui com as mesmas pecas da
 * Central: `queueGroupsOf` recorta a aba e `paginateQueue` faz as paginas.
 * O ultimo teste prende que a Central desenha a faixa por ela.
 */
registerTsxHooks();

const {
  disputeOutOfSight,
  disputeSightOf,
  disputeToOpen,
  paginateQueue,
  queueGroupsOf,
} = await import("../components/orders/orders-queue.ts");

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

/** A faixa aparece? A mesma pergunta que a Central faz, sem a trava. */
function faixa({ disputes = [DISPUTA], groups = FILA, tab = "agora", searching = false, visibleIds } = {}) {
  const sight = disputeSightOf({
    disputes,
    groups: queueGroupsOf(groups, tab, searching),
    doneExpanded: tab === "concluidos" || searching,
    visibleIds,
  });
  return disputeOutOfSight(sight, false);
}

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
    disputeOutOfSight(disputeSightOf({ disputes: [depois], groups: FILA, doneExpanded }), false);
  assert.equal(recolhido(false), true, "grupo recolhido");
  assert.equal(recolhido(true), false, "grupo aberto");
});

test("duas disputas, uma a vista e outra fora: ha faixa; sem disputa, nenhuma", () => {
  const fora = { orderId: "nao-veio", expiresAt: "2026-11-12T22:10:00.000Z" };
  assert.equal(faixa({ disputes: [DISPUTA, fora] }), true);
  assert.equal(faixa({ disputes: [] }), false);
});

test("a faixa nao pisca: a linha que ja foi vista nesta pagina segura a faixa fora", () => {
  /*
   * Pagina 2 aberta. Com a faixa, a coluna tem 260 px e a disputa abre a
   * pagina 2. Sem a faixa, a coluna ganha a altura dela e a disputa sobe
   * para a pagina 1 -- a faixa voltaria, a disputa desceria, sem fim.
   */
  const grupos = [
    { key: "decidir", orders: linhas("a1", "a2", "a3", "disputa-1") },
    { key: "producao", orders: linhas("c1", "c2", "c3", "c4", "c5") },
  ];
  const fila = grupos.map((group) => ({ key: group.key, rows: group.orders }));
  const pagina2 = (available) =>
    new Set(paginateQueue({ groups: grupos, rowHeight: () => 60, headHeight: 20, available })[1]);
  const vista = (visibleIds) =>
    disputeSightOf({ disputes: [DISPUTA], groups: fila, doneExpanded: false, visibleIds });

  const comFaixa = vista(pagina2(200));
  assert.equal(comFaixa.onPage, true, "o caso: com a faixa, a disputa abre a pagina 2");
  const semFaixa = vista(pagina2(260));
  assert.equal(semFaixa.onPage, false, "o caso: sem a faixa, a disputa sobe para a pagina 1");
  // Sem a trava, a faixa voltaria (o pisca-pisca)...
  assert.equal(disputeOutOfSight(semFaixa, false), true);
  // ...com a trava (a linha ja foi vista nesta pagina), ela fica fora.
  assert.equal(disputeOutOfSight(semFaixa, true), false);
  // A trava nunca esconde disputa que saiu da fila (outra aba, filtro, marca).
  assert.equal(disputeOutOfSight({ inRows: false, onPage: false }, true), true);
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

test("a Central desenha a faixa pela conta acima, e o clique abre pela mesma regra", () => {
  const center = readFileSync(
    new URL("../components/orders/OrdersCenter.tsx", import.meta.url),
    "utf8",
  ).replace(/\r\n/g, "\n");
  const faixaNoFonte = center.slice(
    center.indexOf('<div className="orders-priority-rail">') - 80,
    center.indexOf("orders.center.disputes"),
  );
  assert.match(faixaNoFonte, /\{disputesOutOfSight && \(\s*<div className="orders-priority-rail">/, "a faixa voltou a aparecer com qualquer disputa");
  assert.match(faixaNoFonte, /className="orders-dispute-badge"/);
  assert.match(faixaNoFonte, /disputeToOpen\(openDisputes\)/, "o clique largou a regra do prazo mais curto");
  // A conta le a coluna de verdade: a aba recortada, a pagina aberta e o
  // mesmo grupo recolhido da lista.
  assert.match(center, /disputeSightOf\(\{\s*disputes: openDisputes,\s*groups: tabGroups,\s*doneExpanded: queueDoneExpanded,\s*visibleIds: queue\.visibleIds,/);
  assert.match(center, /doneExpanded=\{queueDoneExpanded\}/);
});
