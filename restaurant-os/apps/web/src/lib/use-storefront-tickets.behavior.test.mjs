import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { React, flush, loadComponent, mount, waitFor } from "./test-support/component-harness.mjs";

/*
 * OS TICKETS DO LINK, LIDOS PARA A FILA (Onda 2, passo 7) -- so leitura.
 *
 *  T1. Sem `canReview`, nenhuma consulta e nenhum ticket -- nem do cache.
 *  T2. Com `canReview`, as duas filas da caixa (agora e agendados), pelas
 *      MESMAS chaves: a caixa e o gancho juntos fazem uma requisicao por fila.
 *  T3. Falha da consulta nunca vira "nenhum pedido aguardando": o vazio so e
 *      afirmado com resposta boa.
 */
const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider, useQuery } = require("@tanstack/react-query");

const ticket = (id, scheduledFor = null) => ({
  id,
  status: "PENDING",
  customerName: `Cliente ${id}`,
  customerPhone: "11999990000",
  customerNote: null,
  itemsSnapshot: [],
  subtotalCents: 1000,
  totalCents: 1000,
  createdAt: new Date(Date.now() - 3 * 60_000).toISOString(),
  expiresAt: new Date(Date.now() + 60 * 60_000).toISOString(),
  scheduledFor,
});

function harness({ fail = false } = {}) {
  const calls = [];
  const control = { error: null };
  const api = {
    storefront: {
      async inbox(token, status, queue) {
        calls.push({ token, status, queue: queue ?? "now" });
        if (control.error) throw control.error;
        if (fail) {
          throw Object.assign(new Error("Failed to fetch"), { kind: "network" });
        }
        return queue === "scheduled"
          ? [ticket("agendado", new Date(Date.now() + 3 * 3_600_000).toISOString())]
          : [ticket("t1"), ticket("t2")];
      },
    },
  };
  const { useStorefrontTickets } = loadComponent(
    "components/orders/use-storefront-tickets.ts",
    { "../../lib/api": { api } },
  );
  const seen = { read: null };
  function Probe(props) {
    seen.read = useStorefrontTickets(props);
    return null;
  }
  return { calls, seen, Probe, control };
}

async function mountProbe(h, props, client) {
  return mount(h.Probe, props, (child) =>
    React.createElement(QueryClientProvider, { client }, child),
  );
}

const newClient = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });

test("T1: sem permissao de revisar, nenhuma consulta e nenhum ticket -- nem o do cache", async () => {
  const h = harness();
  const client = newClient();
  // O cache de quem podia ver (outro operador no mesmo aparelho).
  client.setQueryData(["storefront-inbox"], [ticket("de-outro")]);
  const view = await mountProbe(h, { token: "tok", canReview: false, online: true }, client);
  try {
    await flush();
    assert.equal(h.calls.length, 0, "consultou a fila sem permissao");
    assert.deepEqual(h.seen.read.now, []);
    assert.deepEqual(h.seen.read.scheduled, []);
    assert.equal(h.seen.read.nowState, "forbidden");
  } finally {
    await view.unmount();
    client.clear();
  }
});

test("T2: as duas filas da caixa, pelas mesmas chaves -- uma requisicao por fila", async () => {
  const h = harness();
  const client = newClient();
  // A CAIXA observando a mesma chave, ao mesmo tempo.
  function Caixa() {
    useQuery({
      queryKey: ["storefront-inbox"],
      queryFn: () => Promise.resolve([]),
      enabled: false,
    });
    return null;
  }
  const both = (props) =>
    React.createElement(React.Fragment, null, React.createElement(Caixa), React.createElement(h.Probe, props));
  const view = await mount(both, { token: "tok", canReview: true, online: true }, (child) =>
    React.createElement(QueryClientProvider, { client }, child),
  );
  try {
    await waitFor(
      () => h.seen.read?.now.length === 2 && h.seen.read?.scheduled.length === 1,
      "as filas nao chegaram",
    );
    assert.deepEqual(
      h.seen.read.now.map((row) => row.id),
      ["t1", "t2"],
    );
    assert.equal(h.seen.read.scheduled[0].id, "agendado");
    assert.deepEqual(
      h.calls.map((call) => call.queue).sort(),
      ["now", "scheduled"],
      "uma requisicao por fila",
    );
    assert.equal(h.seen.read.nowState, "ready");
    // As chaves sao as da caixa: a invalidacao que ja existe alcanca o gancho.
    assert.ok(client.getQueryData(["storefront-inbox"]), "a chave da fila de agora mudou");
    assert.ok(client.getQueryData(["storefront-inbox", "scheduled"]), "a chave dos agendados mudou");
  } finally {
    await view.unmount();
    client.clear();
  }
});

test("T3: a falha da consulta nunca vira fila vazia afirmada", async () => {
  const h = harness({ fail: true });
  const client = newClient();
  const view = await mountProbe(h, { token: "tok", canReview: true, online: true }, client);
  try {
    await waitFor(() => h.calls.length >= 2, "a fila nao foi pedida");
    await waitFor(() => h.seen.read.nowState !== "initial-loading", "a falha nao assentou");
    assert.deepEqual(h.seen.read.now, []);
    assert.notEqual(h.seen.read.nowState, "ready-empty", "a falha virou 'nenhum pedido aguardando'");
    assert.notEqual(h.seen.read.nowState, "ready");
    assert.notEqual(h.seen.read.scheduledState, "ready-empty");
  } finally {
    await view.unmount();
    client.clear();
  }
});

test("T4: falha autoritativa revoga a lista em cache; falha de rede a mantem, como passado", async () => {
  const h = harness();
  const client = newClient();
  const view = await mountProbe(h, { token: "tok", canReview: true, online: true }, client);
  try {
    await waitFor(() => h.seen.read?.now.length === 2, "a fila nao chegou");
    // Rede caida com a lista em maos: a lista fica (degradada).
    h.control.error = Object.assign(new Error("Failed to fetch"), { kind: "network" });
    await React.act(async () => {
      await client.refetchQueries({ queryKey: ["storefront-inbox"] });
    });
    await waitFor(() => h.seen.read.nowState === "stale-refetch", "a falha de rede nao assentou");
    assert.equal(h.seen.read.now.length, 2, "a falha de rede apagou a lista em maos");
    // 403: a lista guardada deixa de ser aceitavel.
    h.control.error = Object.assign(new Error("Forbidden"), { status: 403 });
    await React.act(async () => {
      await client.refetchQueries({ queryKey: ["storefront-inbox"] });
    });
    await waitFor(() => h.seen.read.nowState === "forbidden", "o 403 nao assentou");
    assert.deepEqual(h.seen.read.now, [], "o cache continuou aceitavel depois do 403");
    // Erro autoritativo que nao e 403 (ex.: 404): o mesmo.
    h.control.error = Object.assign(new Error("Nao encontrado"), { status: 404 });
    await React.act(async () => {
      await client.refetchQueries({ queryKey: ["storefront-inbox", "scheduled"] });
    });
    await waitFor(() => h.seen.read.scheduledState === "failed", "o erro dos agendados nao assentou");
    assert.deepEqual(h.seen.read.scheduled, [], "o cache dos agendados continuou aceitavel");
  } finally {
    await view.unmount();
    client.clear();
  }
});
