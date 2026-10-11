import assert from "node:assert/strict";
import test from "node:test";
import { loadComponent } from "./test-support/component-harness.mjs";

/*
 * MESA OCUPADA SEM SESSAO RECEBE UMA SAIDA QUE O SERVIDOR ACEITA — executada
 * (auditoria de testes, item 12, fase 2, continuacao).
 *
 * `waiter-journey-dead-end-contract.test.mjs` recortava o ramo `if (!session)`
 * de `waiter-data.ts` e procurava `"open"`, `"clean"` e `stuckSession` no
 * texto. Aqui o resolvedor real decide sobre mesas de verdade: chamado em mesa
 * livre e ABRIR; sessao orfa (a mesa aponta uma sessao que nao esta aberta) e
 * dita sem botao, porque nenhuma transicao do servidor resolve; o resto vai a
 * DIRTY, a unica transicao presente em todas as listas do servidor — nunca
 * AVAILABLE, que ele recusa com 400.
 */
const translate = (key, values) =>
  values ? `${key}${JSON.stringify(values)}` : key;
const waiter = loadComponent("waiter/waiter-data.ts", {
  "../auth/use-auth": { useAuth: () => ({ token: null, user: null }) },
  "../lib/api": { api: {} },
  "../ui/formatters": {
    formatCurrency: (cents) => `money:${cents}`,
    getActiveFormatting: () => ({ locale: "en-US" }),
  },
  "../i18n": { __esModule: true, default: { t: translate } },
  "./waiter-demo-data": {
    useWaiterDemo: () => ({ demoMode: false, tables: [] }),
    demoSessionById: () => null,
  },
});

const MANAGER = ["table.view", "table.manage", "table.session.open"];
const table = (status, currentSessionId = null) => ({
  id: "table-1",
  code: "01",
  status,
  capacity: 4,
  currentSessionId,
  sessions: [],
});

test("chamado em mesa livre (sem sessao) e ABRIR, com a permissao de abrir", () => {
  const resolved = waiter.resolveWaiterTable(
    table("WAITING_SERVICE"),
    MANAGER,
    Date.now(),
  );
  assert.equal(resolved.primaryAction.kind, "open");
  assert.equal(resolved.primaryAction.allowed, true);
  const denied = waiter.resolveWaiterTable(
    table("WAITING_SERVICE"),
    ["table.view"],
    Date.now(),
  );
  assert.equal(denied.primaryAction.requiredPermission, "table.session.open");
});

test("sessao orfa e dita sem botao de transicao (nenhuma resolve no servidor)", () => {
  const resolved = waiter.resolveWaiterTable(
    table("ORDER_IN_PROGRESS", "session-orfa-123456789"),
    MANAGER,
    Date.now(),
  );
  assert.equal(resolved.primaryAction.kind, "inspect");
  // A guarda de sessao inconsistente vem antes do ramo sem sessao: e ela que
  // responde (o ramo `stuckSession` de `waiter-data.ts` nao e alcancavel).
  assert.deepEqual(resolved.evidence, [
    "waiter.intelligence.inconsistentSession",
  ]);
});

for (const status of ["OCCUPIED", "ORDER_IN_PROGRESS", "WAITING_PAYMENT"]) {
  test(`${status} sem sessao vai a DIRTY (recuperar), com table.manage`, () => {
    const resolved = waiter.resolveWaiterTable(
      table(status),
      MANAGER,
      Date.now(),
    );
    assert.equal(resolved.primaryAction.kind, "clean");
    assert.equal(resolved.primaryAction.label, "waiter.tables.action.recover");
    assert.equal(resolved.primaryAction.allowed, true);
    const waiterOnly = waiter.resolveWaiterTable(
      table(status),
      ["table.view"],
      Date.now(),
    );
    assert.equal(waiterOnly.primaryAction.requiredPermission, "table.manage");
  });
}
