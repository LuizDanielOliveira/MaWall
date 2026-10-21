import assert from "node:assert/strict";
import test from "node:test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { loadCjs } from "./testing/load-cjs.mjs";

/*
 * RASCUNHO NAO RELE A COZINHA (19/10/2026).
 *
 * O garcom lanca item por item: cada toque e um `order.item_added` para a
 * filial inteira. Rascunho nao tem comanda nem linha na conta, entao a fila
 * do KDS (~1 MB com 600 comandas ativas), a do bar, a fila de aceite dos
 * canais e as contas nao podem ser relidas por ele. O envio continua relendo
 * tudo. Pelo roteador de verdade, sobre observadores ativos.
 */
const router = loadCjs("realtime/realtime-query-router.ts");

const keys = [
  ["orders", "center"],
  ["kitchen", "tickets"],
  ["bar", "tickets"],
  ["bills", "center"],
  ["channel-orders", "awaiting"],
  ["table-sessions", "open"],
];

async function fetchedAfter(events) {
  const calls = [];
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 600_000 } },
  });
  const unsubscribers = keys.map((queryKey) =>
    new QueryObserver(client, {
      queryKey,
      queryFn: async () => {
        calls.push(queryKey[0]);
        return { ok: true };
      },
    }).subscribe(() => {}),
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  calls.length = 0;
  router.invalidateOperationalQueries(events, client);
  await new Promise((resolve) => setTimeout(resolve, 0));
  unsubscribers.forEach((unsubscribe) => unsubscribe());
  client.clear();
  return [...new Set(calls)].sort();
}

test("item lancado, alterado ou tirado do rascunho rele so pedidos e mesa", async () => {
  for (const event of [
    "order.item_added",
    "order.item_updated",
    "order.item_cancelled",
  ]) {
    assert.deepEqual(await fetchedAfter([event]), ["orders", "table-sessions"], event);
  }
});

test("pedido novo avisa contas, aceite, cozinha e bar", async () => {
  assert.deepEqual(await fetchedAfter(["order.created"]), [
    "bar",
    "bills",
    "channel-orders",
    "kitchen",
    "orders",
    "table-sessions",
  ]);
});

test("pedido que chega CFM ao canal atualiza as comandas criadas na materializacao", async () => {
  // writeChannelOrder abre tickets quando o pedido ja chega confirmado.
  // announceMaterializedOrders usa o mesmo evento; acceptFromPartner nesse
  // caso faz backfill e nao emite order.sent para acordar o KDS.
  const received = {
    event: "order.created",
    data: { orderId: "ifood-born-confirmed", source: "channel" },
  };
  assert.deepEqual(await fetchedAfter([received.event]), [
    "bar",
    "bills",
    "channel-orders",
    "kitchen",
    "orders",
    "table-sessions",
  ]);
});

test("o envio e o cancelamento continuam relendo cozinha, bar, contas e canais", async () => {
  const everything = [
    "bar",
    "bills",
    "channel-orders",
    "kitchen",
    "orders",
    "table-sessions",
  ];
  assert.deepEqual(await fetchedAfter(["order.sent"]), everything);
  assert.deepEqual(await fetchedAfter(["order.cancelled"]), everything);
  assert.deepEqual(
    await fetchedAfter(["order.item_added", "kitchen.queue_updated"]),
    everything,
  );
});
