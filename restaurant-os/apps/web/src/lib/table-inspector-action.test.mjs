import assert from "node:assert/strict";
import { readFile as bytesDoArquivoAsync } from "node:fs/promises";
import test from "node:test";
import {
  INSPECTOR_ACTION_KEY_PREFIX,
  TABLE_INSPECTOR_STATES,
  resolveTableInspectorAction,
  tableCanBeMergedAway,
  tableDraftUnits,
  tableInspectorImpact,
  tableMergeTargets,
  tableMoveTargets,
  undoSnapshotOf,
  undoStillReversible,
} from "./table-inspector-action.js";

/*
 * CRLF NORMALIZADO NA LEITURA (29/08/2026). A arvore no Windows vem em CRLF
 * e os recortes deste contrato (indexOf/slice/regex com \n) sao escritos em
 * LF: sem isto ele reprova nesta maquina e passa no CI — o falso vermelho que
 * ensina a ignorar o CI. Mesma cura de
 * `platform-provisioning-contract.test.mjs`; nenhuma assercao muda.
 */
const readFile = async (alvo, opcoes) => {
  const bruto = await bytesDoArquivoAsync(alvo, opcoes);
  return typeof bruto === "string" ? bruto.replace(/\r\n/g, "\n") : bruto;
};

const [salonSource, ptCatalog, enCatalog] = await Promise.all([
  readFile(
    new URL("../components/floor-map/SalonView.tsx", import.meta.url),
    "utf8",
  ),
  readFile(new URL("../i18n/locales/pt-BR.ts", import.meta.url), "utf8"),
  readFile(new URL("../i18n/locales/en-US.ts", import.meta.url), "utf8"),
]);

const ALL = () => true;
const NONE = () => false;

function table(overrides = {}) {
  return {
    id: "t1",
    code: "02",
    name: null,
    capacity: 4,
    status: "OCCUPIED",
    currentSessionId: "s1",
    sessions: [],
    ...overrides,
  };
}

function session(overrides = {}) {
  return {
    id: "s1",
    status: "OPEN",
    partySize: 2,
    openedAt: "2026-08-16T21:00:00.000Z",
    orders: [],
    bill: null,
    ...overrides,
  };
}

function order(status, items = [], kitchenTickets = []) {
  return { id: `o-${status}`, status, createdAt: "x", items, kitchenTickets };
}

function item(quantity, status = "DRAFT") {
  return { id: `i-${quantity}-${status}`, quantity, status };
}

test("a free table leads straight to opening and ordering", () => {
  const resolved = resolveTableInspectorAction(
    table({ status: "AVAILABLE", currentSessionId: null, sessions: [] }),
    ALL,
  );
  assert.equal(resolved.state, "free");
  assert.equal(resolved.action.kind, "open-and-order");
  assert.deepEqual(resolved.action.requiredPermissions, ["table.session.open"]);
});

test("an open table without orders asks for the first order", () => {
  const resolved = resolveTableInspectorAction(
    table({ sessions: [session()] }),
    ALL,
  );
  assert.equal(resolved.state, "no-order");
  assert.equal(resolved.action.kind, "add-first-order");
  assert.equal(resolved.action.count, null);
});

test("draft items are counted in units and drive the primary action", () => {
  const draft = table({
    sessions: [
      session({
        orders: [
          order("DRAFT", [item(2), item(1), item(5, "CANCELLED")]),
          order("SENT", [item(1, "SENT")]),
        ],
      }),
    ],
  });
  assert.equal(tableDraftUnits(draft), 3);
  const resolved = resolveTableInspectorAction(draft, ALL);
  assert.equal(resolved.state, "draft");
  assert.equal(resolved.action.kind, "review-draft");
  assert.equal(resolved.action.count, 3);
});

test("sent orders keep the table on adding another order", () => {
  const resolved = resolveTableInspectorAction(
    table({
      sessions: [session({ orders: [order("SENT", [item(1, "SENT")])] })],
    }),
    ALL,
  );
  assert.equal(resolved.state, "sent");
  assert.equal(resolved.action.kind, "add-order");
});

test("a requested bill starts the payment", () => {
  const resolved = resolveTableInspectorAction(
    table({
      status: "WAITING_PAYMENT",
      sessions: [
        session({
          orders: [order("SENT", [item(1, "SENT")])],
          bill: {
            id: "b1",
            status: "PAYMENT_REQUESTED",
            totalCents: 5500,
            paidCents: 0,
          },
        }),
      ],
    }),
    ALL,
  );
  assert.equal(resolved.state, "payment");
  assert.equal(resolved.action.kind, "start-payment");
  assert.deepEqual(resolved.action.requiredPermissions, [
    "bill.payment.register",
  ]);
});

test("a partial payment asks for the remainder, with the amount", () => {
  const resolved = resolveTableInspectorAction(
    table({
      status: "WAITING_PAYMENT",
      sessions: [
        session({
          bill: {
            id: "b1",
            status: "PARTIALLY_PAID",
            totalCents: 5500,
            paidCents: 2750,
          },
        }),
      ],
    }),
    ALL,
  );
  assert.equal(resolved.state, "partial");
  assert.equal(resolved.action.kind, "receive-remaining");
  assert.equal(resolved.action.amountCents, 2750);
});

test("a settled bill finishes and releases the table", () => {
  const resolved = resolveTableInspectorAction(
    table({
      status: "WAITING_PAYMENT",
      sessions: [
        session({
          bill: {
            id: "b1",
            status: "PAID",
            totalCents: 5500,
            paidCents: 5500,
          },
        }),
      ],
    }),
    ALL,
  );
  assert.equal(resolved.state, "paid");
  assert.equal(resolved.action.kind, "finish-and-release");
  assert.deepEqual(resolved.action.requiredPermissions, [
    "bill.close",
    "table.session.close",
  ]);
});

test("a bill already closed by the server no longer asks for bill.close", () => {
  const resolved = resolveTableInspectorAction(
    table({
      sessions: [
        session({
          bill: {
            id: "b1",
            status: "CLOSED",
            totalCents: 5500,
            paidCents: 5500,
          },
        }),
      ],
    }),
    ALL,
  );
  assert.deepEqual(resolved.action.requiredPermissions, [
    "table.session.close",
  ]);
});

/*
 * Rascunho aberto significa itens FORA da conta. Se "Iniciar pagamento" vencer
 * ali, a tela manda cobrar menos do que foi consumido.
 */
test("an unsent draft outranks a requested bill while nothing was paid", () => {
  const resolved = resolveTableInspectorAction(
    table({
      status: "WAITING_PAYMENT",
      sessions: [
        session({
          orders: [order("DRAFT", [item(2)])],
          bill: {
            id: "b1",
            status: "PAYMENT_REQUESTED",
            totalCents: 5500,
            paidCents: 0,
          },
        }),
      ],
    }),
    ALL,
  );
  assert.equal(resolved.state, "draft");
});

test("money already received outranks an unsent draft", () => {
  const resolved = resolveTableInspectorAction(
    table({
      status: "WAITING_PAYMENT",
      sessions: [
        session({
          orders: [order("DRAFT", [item(2)])],
          bill: {
            id: "b1",
            status: "PARTIALLY_PAID",
            totalCents: 5500,
            paidCents: 2750,
          },
        }),
      ],
    }),
    ALL,
  );
  assert.equal(resolved.state, "partial");
});

/*
 * Mesa suja COM sessao aberta e incoerencia de dado, nao tarefa de limpeza:
 * liberar ali apagaria uma conta viva.
 */
test("a dirty table holding an open session is never offered as cleaning", () => {
  const resolved = resolveTableInspectorAction(
    table({
      status: "DIRTY",
      sessions: [session({ orders: [order("SENT", [item(1, "SENT")])] })],
    }),
    ALL,
  );
  assert.notEqual(resolved.state, "dirty");
  assert.equal(resolved.action.kind, "add-order");

  const clean = resolveTableInspectorAction(
    table({ status: "DIRTY", currentSessionId: null, sessions: [] }),
    ALL,
  );
  assert.equal(clean.state, "dirty");
  assert.equal(clean.action.kind, "finish-cleaning");
});

test("a blocked table offers unblocking", () => {
  const resolved = resolveTableInspectorAction(
    table({ status: "BLOCKED", currentSessionId: null, sessions: [] }),
    ALL,
  );
  assert.equal(resolved.state, "blocked");
  assert.equal(resolved.action.kind, "unblock");
});

test("every state the module declares is reachable and named once", () => {
  assert.equal(
    new Set(TABLE_INSPECTOR_STATES).size,
    TABLE_INSPECTOR_STATES.length,
  );
});

test("a denied profile keeps the label and names the missing permission once", () => {
  const resolved = resolveTableInspectorAction(
    table({ status: "AVAILABLE", currentSessionId: null, sessions: [] }),
    NONE,
  );
  assert.equal(resolved.action.allowed, false);
  assert.equal(resolved.action.missingPermission, "table.session.open");

  const granted = resolveTableInspectorAction(
    table({ status: "AVAILABLE", currentSessionId: null, sessions: [] }),
    ALL,
  );
  // Acao permitida NAO pode apontar permissao: a tela usaria isso para carimbar
  // "sem permissao" em botao que funciona.
  assert.equal(granted.action.missingPermission, null);
});

test("the resolver reads the permission it is given, never a frozen boolean", () => {
  let live = false;
  const free = table({
    status: "AVAILABLE",
    currentSessionId: null,
    sessions: [],
  });
  const read = (permission) => live && permission === "table.session.open";
  assert.equal(resolveTableInspectorAction(free, read).action.allowed, false);
  live = true;
  assert.equal(resolveTableInspectorAction(free, read).action.allowed, true);
});

test("move targets are only tables that are free with no session attached", () => {
  const tables = [
    table({ id: "src" }),
    table({ id: "free", status: "AVAILABLE", currentSessionId: null }),
    table({ id: "stuck", status: "AVAILABLE", currentSessionId: "ghost" }),
    table({ id: "busy", sessions: [session({ id: "s2" })] }),
    table({
      id: "free-but-open",
      status: "AVAILABLE",
      currentSessionId: null,
      sessions: [session({ id: "s3" })],
    }),
  ];
  assert.deepEqual(
    tableMoveTargets(tables, "src").map((entry) => entry.id),
    ["free"],
  );
});

test("merge targets exclude sessions whose money already moved", () => {
  const tables = [
    table({ id: "src", sessions: [session()] }),
    table({ id: "clean", sessions: [session({ id: "s2" })] }),
    table({
      id: "paid",
      sessions: [
        session({
          id: "s3",
          bill: {
            id: "b",
            status: "PARTIALLY_PAID",
            totalCents: 100,
            paidCents: 40,
          },
        }),
      ],
    }),
    table({ id: "free", status: "AVAILABLE", currentSessionId: null }),
  ];
  assert.deepEqual(
    tableMergeTargets(tables, "src").map((entry) => entry.id),
    ["clean"],
  );

  assert.equal(tableCanBeMergedAway(tables[0]), true);
  assert.equal(tableCanBeMergedAway(tables[2]), false);
  assert.equal(tableCanBeMergedAway(tables[3]), false);
});

test("the impact separates an absent bill from a zeroed one", () => {
  const blind = tableInspectorImpact(table({ sessions: [session()] }));
  assert.equal(blind.billKnown, false);
  assert.equal(blind.billCents, 0);

  const seen = tableInspectorImpact(
    table({
      sessions: [
        session({
          bill: { id: "b", status: "OPEN", totalCents: 0, paidCents: 0 },
        }),
      ],
    }),
  );
  assert.equal(seen.billKnown, true);
});

test("the impact counts people, sent orders and the bill", () => {
  const impact = tableInspectorImpact(
    table({
      sessions: [
        session({
          partySize: 2,
          orders: [
            order("SENT", [item(1, "SENT")]),
            order("DRAFT", [item(3)]),
            order("CANCELLED", [item(9, "CANCELLED")]),
          ],
          bill: {
            id: "b",
            status: "OPEN",
            totalCents: 5500,
            paidCents: 0,
          },
        }),
      ],
    }),
  );
  assert.equal(impact.partySize, 2);
  assert.equal(impact.orders, 1);
  assert.equal(impact.draftUnits, 3);
  assert.equal(impact.billCents, 5500);
});

test("undo expires as soon as the bill moves", () => {
  const before = table({
    id: "dest",
    sessions: [
      session({
        bill: { id: "b", status: "OPEN", totalCents: 5500, paidCents: 0 },
      }),
    ],
  });
  const snapshot = undoSnapshotOf(before, "src");
  assert.ok(snapshot);
  assert.equal(snapshot.fromTableId, "src");
  assert.equal(undoStillReversible(snapshot, before), true);

  const charged = table({
    id: "dest",
    sessions: [
      session({
        bill: { id: "b", status: "OPEN", totalCents: 6300, paidCents: 0 },
      }),
    ],
  });
  assert.equal(undoStillReversible(snapshot, charged), false);

  const paid = table({
    id: "dest",
    sessions: [
      session({
        bill: {
          id: "b",
          status: "PARTIALLY_PAID",
          totalCents: 5500,
          paidCents: 1000,
        },
      }),
    ],
  });
  assert.equal(undoStillReversible(snapshot, paid), false);

  const other = table({ id: "dest", sessions: [session({ id: "other" })] });
  assert.equal(undoStillReversible(snapshot, other), false);
  assert.equal(undoStillReversible(snapshot, null), false);
  assert.equal(undoStillReversible(null, before), false);
});

/* ---- O contrato com a tela e com os dois catalogos ----------------------- */

test("the inspector renders the resolver instead of a second copy of the rule", () => {
  assert.match(salonSource, /resolveTableInspectorAction\(/);
  assert.match(salonSource, /from "\.\.\/\.\.\/lib\/table-inspector-action"/);
  // Autoridade lida no instante do clique, nunca de um booleano congelado.
  assert.match(salonSource, /const canNow = useCallback\(/);
  assert.match(salonSource, /permissionReadRef\.current\(permission\)/);
});

test("every action label exists in both catalogs, with plurals paired", () => {
  const labels = [
    "openAndOrder",
    "addFirstOrder",
    "addOrder",
    "startPayment",
    "receiveRemaining",
    "finishAndRelease",
    "unblock",
    "finishCleaning",
  ];
  for (const label of labels) {
    for (const catalog of [ptCatalog, enCatalog]) {
      assert.match(catalog, new RegExp(`\\n\\s+${label}:`));
    }
  }
  // Plural do i18next v26: `_one`/`_other`, e o `{{count}}` dentro do valor.
  for (const catalog of [ptCatalog, enCatalog]) {
    assert.match(catalog, /reviewDraft_one: "[^"]*\{\{count\}\}/);
    assert.match(catalog, /reviewDraft_other: "[^"]*\{\{count\}\}/);
    assert.doesNotMatch(catalog, /reviewDraft_plural:/);
  }
  assert.equal(INSPECTOR_ACTION_KEY_PREFIX, "floor.inspector.action.");
});

/*
 * O rotulo com plural so escolhe a variante certa quando `count` chega. Sem ele
 * o i18next devolve `_other` e a tela escreve "1 itens".
 */
test("the plural label is always called with count", () => {
  assert.match(
    salonSource,
    /primary\.action\.labelKey,\s*\{[\s\S]{0,240}?count:/,
  );
});
