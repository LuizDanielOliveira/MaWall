import type { QueryClient } from "@tanstack/react-query";
import { invalidateOperationalQuery } from "./operational-query-refresh";
import {
  invalidateCourierPositionQueries,
  invalidateDeliveryQueries,
} from "./delivery-query-invalidation";

// "table-session-bill": a conta da mesa no "Novo pedido" (cartao, "Na conta" e
// "Conta da mesa fica"). Desconto, envio de outro aparelho, conta pedida,
// reaberta ou pedido cancelado chegam como evento de mesa, pedido ou conta.
const tableKeys = [
  "tables",
  "table-sessions",
  "table-session-detail",
  "table-session-bill",
];

const orderKeys = ["orders", "kitchen", "bar", "bills"];

/*
 * EVENTOS SO DE RASCUNHO NAO RELEEM A COZINHA (19/10/2026).
 *
 * Edicoes de item (`addItem`, `updateItem`, `cancelItem`) passam por
 * `getDraftOrder`. Rascunho nao tem comanda nem linha na conta: editar seus
 * itens nao muda a fila da cozinha, do bar, de aceite nem a conta.
 * Ate aqui cada toque do garcom em "adicionar item" fazia todo KDS da
 * filial reler a fila inteira (~1 MB com 600 comandas ativas).
 *
 * `order.created` tambem vem de `IntegrationSyncService` quando materializa
 * pedido de canal. Se ja chegou confirmado, a materializacao abre comandas
 * e nao ha `order.sent` posterior: a criacao precisa reler cozinha, bar e a
 * fila de aceite, alem das contas (que avisam mesa com rascunho aberto).
 * O envio (`order.sent`), o cancelamento e `order.updated` tambem seguem o
 * caminho completo.
 */
const draftOnlyOrderEvents = new Set([
  "order.item_added",
  "order.item_updated",
  "order.item_cancelled",
]);

const billKeys = [
  "bill",
  "bills",
  "cash-register-current",
  "cash-registers",
  "cash-register-summary",
  "cash-register-unlinked-payments",
  "shift-current",
  "shifts",
  "report",
];

const inventoryKeys = [
  "ingredients",
  "ingredient-detail",
  "stock-movements",
  "suppliers",
  "purchase-orders",
  "product-recipe",
  "products",
  "report",
];

const menuKeys = [
  "products",
  "categories",
  "kitchen-stations",
  "modifier-groups",
  "product-modifier-groups",
  "product-detail",
  "product-recipe",
];

type AiQueryKey = readonly ["brain" | "assistant", string];
const liveAiKeys = [
  ["brain", "state"],
  ["assistant", "briefing"],
  ["assistant", "recommendations"],
] as const satisfies readonly AiQueryKey[];

// Materialized/history queries change on their own revisions, not every order.
// Quem EMITE cada um esta em services/api/src/core-ai/common/ai-revision-events.ts
// (06/09/2026: ate entao o servidor nao emitia nenhum, e estes paineis so
// atualizavam com F5 ou no poll de 5 min).
const aiRevisionQueries: Readonly<Record<string, readonly AiQueryKey[]>> = {
  "ai.profile.updated": [["brain", "profile"]],
  // O plano de equipe e calculado SOBRE a previsao: previsao nova, plano novo.
  "ai.forecast.updated": [
    ["brain", "forecast"],
    ["assistant", "labor-plan"],
  ],
  "ai.stock.updated": [["brain", "stock"]],
  "ai.evaluation.updated": [["assistant", "eval"]],
  "ai.feedback.recorded": [
    ["assistant", "eval"],
    ["brain", "learning"],
  ],
  "ai.outcome.observed": [
    ["brain", "economics"],
    ["brain", "episodes"],
    ["brain", "learning"],
  ],
  "ai.episode.created": [["brain", "episodes"]],
  "ai.initiative.updated": [["brain", "initiative"]],
  "ai.autonomy.updated": [
    ["brain", "autonomy"],
    ["assistant", "autopilot"],
  ],
  // O bandit e materializado pelo ciclo de padroes, nao por feedback/desfecho.
  "ai.learning.updated": [["brain", "learning"]],
};

const operationalResyncKeys = Array.from(
  new Set([
    ...tableKeys,
    ...orderKeys,
    ...billKeys,
    ...inventoryKeys,
    ...menuKeys,
    "floor-map",
    "reservations",
    "waitlist",
    "operational-alerts",
    "operational-alerts-summary",
    "ai-learning",
    "brain",
    "assistant",
    "customers",
    "customer-detail",
    "customer-history",
    "branch-settings",
    "settings",
    "ready-clock",
    "delivery",
    "channel-shipping",
    "branch-regionalization",
  ]),
);

/**
 * Apos uma interrupcao do socket nao ha como provar que todos os eventos
 * intermediarios chegaram. Marca todo o snapshot operacional como stale e
 * refaz imediatamente apenas as queries ativas; as inativas serao atualizadas
 * quando voltarem a ser observadas.
 */
export function resyncOperationalQueries(queryClient: QueryClient): void {
  void invalidateOperationalQuery(queryClient, {
    queryKey: ["feature-flags", "effective"],
  });
  for (const key of operationalResyncKeys) {
    void invalidateOperationalQuery(queryClient, {
      queryKey: [key],
    });
  }
}

export function invalidateOperationalQueries(
  events: string | readonly string[],
  queryClient: QueryClient,
) {
  const eventNames = typeof events === "string" ? [events] : events;
  const keys = new Set<string>();
  const aiKeys = new Map<string, AiQueryKey>();
  const addAiKeys = (queryKeys: readonly AiQueryKey[]) => {
    queryKeys.forEach((key) => aiKeys.set(key.join("/"), key));
  };
  let capabilitiesChanged = false;
  let deliveriesChanged = false;
  let courierPositionChanged = false;
  let billPaidChanged = false;

  for (const event of eventNames) {
    // O modo do pronto da filial mudou (pronto pelo tempo, 15/11/2026): so a
    // hora do servidor e o modo. Antes do ramo `kitchen.*`, que releria os
    // pedidos e as filas da cozinha e do bar a toa. `branch-settings`
    // (16/11/2026, H3b-4): a Loja grava o tempo de preparo e solta SO este
    // evento (nunca `settings.updated`); sem ela, Configuracoes > Producao
    // aberta em outro aparelho mostrava a faixa velha ate o F5.
    if (event === "kitchen.ready_clock.updated") {
      keys.add("ready-clock");
      keys.add("branch-settings");
      continue;
    }
    const tableEvent =
      event.startsWith("table.") ||
      event.startsWith("table_session.") ||
      event.startsWith("session.") ||
      event.startsWith("floor_map.");
    const orderEvent = event.startsWith("order.");
    // Prefixo COMPOSTO: `startsWith("order.")` nao casa com `public_order.`.
    // Sem esta linha, um pedido chegado do link publico so apareceria na caixa
    // de entrada depois que alguem apertasse F5 — com um cliente esperando.
    const storefrontEvent = event.startsWith("public_order.");
    const productionEvent =
      event.startsWith("kitchen.") || event.startsWith("bar.");
    const billEvent = event.startsWith("bill.") || event.startsWith("payment.");
    const cashEvent =
      event.startsWith("cash.") ||
      event.startsWith("cash_register.") ||
      event.startsWith("shift.");
    const inventoryEvent =
      event.startsWith("ingredient.") ||
      event.startsWith("stock.") ||
      event.startsWith("waste.") ||
      event.startsWith("supplier.") ||
      event.startsWith("purchase.") ||
      event.startsWith("purchase_order.") ||
      event.startsWith("recipe.");
    const menuEvent =
      event.startsWith("product.") ||
      event.startsWith("category.") ||
      event.startsWith("modifier.") ||
      event.startsWith("modifier_group.") ||
      event === "menu.updated";
    const reservationEvent =
      event.startsWith("reservation.") ||
      event.startsWith("waitlist.") ||
      event.startsWith("table_session.opened_from_");
    const alertEvent =
      event.startsWith("alert.") ||
      event.startsWith("operational_alert.") ||
      event.startsWith("notification.") ||
      event.startsWith("ai.");
    // Plataforma de Negociacao do iFood: o sync emite 'channel.dispute'
    // pos-commit quando um HANDSHAKE_DISPUTE abre/atualiza. A disputa tem
    // prazo de resposta — perder a invalidacao aqui e descobrir a disputa
    // depois do expiresAt, quando o iFood ja decidiu sozinho.
    const channelDisputeEvent = event.startsWith("channel.dispute");
    // Avaliacoes do parceiro: o sync emite 'channel.review' pos-commit quando
    // uma avaliacao NOVA chega. Sem esta invalidacao a lista so mudaria no
    // proximo F5 — e o filtro "nao respondidas" mentiria justamente sobre o
    // que acabou de entrar na fila do dono.
    const channelReviewEvent = event.startsWith("channel.review");
    /*
     * A POSICAO DO ENTREGADOR E UM EVENTO PROPRIO, E ESTREITO (26/09/2026).
     *
     * `courier.position` e a batida de GPS do portal (a cada 30 s por
     * entregador). Ate aqui ele nao casava com prefixo nenhum e caia no chao:
     * o marcador "ao vivo" so mudava no poll seguinte. Rotea-lo como evento
     * de ENTREGA consertaria o atraso ao preco de refazer overview, summary e
     * a cotacao do roteirizador a cada quarteirao de cada motoboy. Posicao
     * muda o instantaneo do mapa e a lista de entregadores — e so isso.
     */
    const courierPositionEvent = event === "courier.position";
    // Sob Demanda + entregas proprias: 'delivery.updated' e o evento que o
    // backend emite quando REQUEST_DRIVER_SUCCESS/FAILED muda o estado do
    // entregador do iFood. O painel mostra "procurando entregador" ate aqui.
    // `courier.*` que NAO seja posicao (link enviado/revogado, se um dia
    // virar evento) muda a ficha do entregador e cai no mesmo caminho.
    const deliveryEvent =
      event.startsWith("delivery.") ||
      (event.startsWith("courier.") && !courierPositionEvent);
    const customerEvent = event.startsWith("customer.");
    const settingsEvent = event.startsWith("settings.");
    const accessEvent =
      event.startsWith("user.") ||
      event.startsWith("role.") ||
      event.startsWith("permissions.");

    if (tableEvent || orderEvent || productionEvent || billEvent) {
      tableKeys.forEach((key) => keys.add(key));
      addAiKeys(liveAiKeys);
    }

    // Operational table state is read from the tables queries above. Cooking
    // and payments do not move furniture or change the saved floor layout.
    if (tableEvent) keys.add("floor-map");

    if (draftOnlyOrderEvents.has(event)) {
      keys.add("orders");
    } else if (orderEvent || productionEvent) {
      orderKeys.forEach((key) => keys.add(key));
      // Fila de aceite dos canais externos. Sem esta chave a chamada do iFood
      // só tocaria no refetch de 30s — e o marketplace cancela sozinho por
      // decurso de prazo, então cada segundo parado é risco de perder a venda.
      keys.add("channel-orders");
    }

    if (storefrontEvent) {
      keys.add("storefront-inbox");
      // `public_order.accepted` materializa um Order de verdade: a lista de
      // pedidos e a fila da cozinha precisam refletir isso na mesma hora.
      orderKeys.forEach((key) => keys.add(key));
    }

    if (billEvent || cashEvent) {
      billKeys.forEach((key) => keys.add(key));
    }

    // O DINHEIRO QUE ENTROU NA CONTA MUDA O CARIMBO DO PEDIDO (PR S2,
    // 12/11/2026). A lista e o detalhe de Pedidos trazem `bill.paidCents`, e
    // o pedido do link pago no link fica "PAGO NO LINK -- conferir no caixa"
    // ate a conta registrar. So os dois eventos que mexem no pago, e so a
    // lista e o detalhe (chave composta): resumo e filas de pronto nao leem
    // o pago.
    if (
      event === "bill.payment_registered" ||
      event === "bill.payment_reversed"
    ) {
      billPaidChanged = true;
    }

    if (inventoryEvent) {
      inventoryKeys.forEach((key) => keys.add(key));
      addAiKeys([["brain", "stock"]]);
    }

    if (menuEvent || inventoryEvent) {
      menuKeys.forEach((key) => keys.add(key));
    }

    if (reservationEvent) {
      ["reservations", "waitlist", "tables", "table-sessions"].forEach((key) =>
        keys.add(key),
      );
    }

    if (alertEvent) {
      [
        "operational-alerts",
        "operational-alerts-summary",
        "ai-learning",
      ].forEach((key) => keys.add(key));
      addAiKeys([
        ["assistant", "briefing"],
        ["assistant", "recommendations"],
        ["brain", "initiative"],
      ]);
    }

    addAiKeys(aiRevisionQueries[event] ?? []);
    if (
      event === "feature_flag.changed" ||
      event === "release_capabilities.changed" ||
      accessEvent
    ) {
      capabilitiesChanged = true;
    }

    if (channelDisputeEvent) {
      // Prefix matching already includes ["channel-orders", "disputes"].
      // Invalidating both starts the same request twice.
      keys.add("channel-orders");
    }

    if (channelReviewEvent) {
      keys.add("channel-reviews");
    }

    if (deliveryEvent) {
      // Status/deadlines do not change origin, zones or reachability geometry.
      deliveriesChanged = true;
      keys.add("channel-shipping");
    }

    if (courierPositionEvent) {
      courierPositionChanged = true;
    }

    if (customerEvent) {
      ["customers", "customer-detail", "customer-history"].forEach((key) =>
        keys.add(key),
      );
    }

    if (settingsEvent) {
      // Settings can change origin/zones, so full invalidation is intentional.
      keys.add("delivery");
      // `branch-regionalization` alimenta a formatacao e o idioma de TODAS as
      // telas; sem ela aqui, fuso/moeda/idioma salvos em outro aparelho
      // ficavam velhos ate o proximo login. `ready-clock`: o modo do pronto
      // salvo em Configuracoes (quem le Configuracoes tambem recebe isto).
      [
        "branch-settings",
        "settings",
        "branch-regionalization",
        "ready-clock",
      ].forEach((key) => keys.add(key));
    }

    if (accessEvent) {
      [
        "admin-users",
        "admin-user",
        "admin-roles",
        "admin-role",
        "admin-permissions",
      ].forEach((key) => keys.add(key));
    }
  }

  if (deliveriesChanged && !keys.has("delivery")) {
    void invalidateDeliveryQueries(queryClient);
  } else if (courierPositionChanged && !keys.has("delivery")) {
    // Um evento de entrega no mesmo lote ja refaz o instantaneo do mapa e a
    // lista de entregadores; a invalidacao estreita so entra quando o lote e
    // SO posicao.
    void invalidateCourierPositionQueries(queryClient);
  }
  // Um evento de pedido no mesmo lote ja rele todo `orders`.
  if (billPaidChanged && !keys.has("orders")) {
    void invalidateOperationalQuery(queryClient, { queryKey: ["orders", "center"] });
    void invalidateOperationalQuery(queryClient, { queryKey: ["orders", "detail"] });
  }
  if (capabilitiesChanged) {
    void invalidateOperationalQuery(queryClient, {
      queryKey: ["feature-flags", "effective"],
    });
  }
  for (const queryKey of aiKeys.values()) {
    void invalidateOperationalQuery(queryClient, { queryKey });
  }
  for (const key of keys) {
    void invalidateOperationalQuery(queryClient, { queryKey: [key] });
  }
}
