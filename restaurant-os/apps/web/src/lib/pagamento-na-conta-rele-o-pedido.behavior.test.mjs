import assert from "node:assert/strict";
import test from "node:test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { loadCjs } from "./testing/load-cjs.mjs";

/*
 * O PAGAMENTO QUE ENTRA NA CONTA RELE O PEDIDO (PR S2, 12/11/2026).
 *
 * O pedido da loja online pago no link fica "PAGO NO LINK -- conferir no
 * caixa" enquanto a conta nao registra o dinheiro. Quando o servidor registra
 * (`bill.payment_registered`) ou estorna (`bill.payment_reversed`), a lista e
 * o detalhe de Pedidos releem na hora, e nao no proximo tique de 30 s. So
 * eles: o resumo e as outras filas de Pedidos nao leem o pago. Pelo roteador
 * de verdade, sobre observadores ativos.
 */
const router = loadCjs("realtime/realtime-query-router.ts");

const keys = [
  ["orders", "center", { page: 1 }],
  ["orders", "detail", "ord-1"],
  ["orders", "summary", "today"],
  // A Tela de Tudo le o mesmo pago (14/11/2026: "ja pago no link", "falta").
  ["orders", "tudo", "READY", "2026-11-14T00:00:00.000Z"],
  ["bills", "center"],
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
        calls.push(queryKey.slice(0, 2).join("/"));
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

test("pagamento registrado ou estornado na conta rele a lista e o detalhe de Pedidos e a Tela de Tudo", async () => {
  for (const event of ["bill.payment_registered", "bill.payment_reversed"]) {
    assert.deepEqual(
      await fetchedAfter([event]),
      ["bills/center", "orders/center", "orders/detail", "orders/tudo"],
      event,
    );
  }
});

test("outro evento de conta nao rele Pedidos", async () => {
  for (const event of ["bill.updated", "bill.discount_applied", "bill.payment_requested"]) {
    assert.deepEqual(await fetchedAfter([event]), ["bills/center"], event);
  }
});

test("com evento de pedido no mesmo lote, Pedidos rele uma vez, inteiro", async () => {
  assert.deepEqual(
    await fetchedAfter(["order.updated", "bill.payment_registered"]),
    ["bills/center", "orders/center", "orders/detail", "orders/summary", "orders/tudo"],
  );
});
