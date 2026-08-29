import type { BoundedContext } from './domain-events.types';

const contextTopicMap: Record<BoundedContext, string> = {
  orders: 'orders.v1',
  billing: 'billing.v1',
  'table-sessions': 'table-sessions.v1',
  production: 'production.v1',
  cash: 'cash.v1',
  inventory: 'inventory.v1',
  platform: 'platform.v1',
  realtime: 'realtime.v1',
};

/**
 * ESTE ARQUIVO E O CATALOGO DE DESTINOS, e nao uma sugestao.
 *
 * Os oito topicos acima sao exatamente os que o entrypoint do broker cria, com
 * `KAFKA_ALLOW_AUTO_TOPIC_CREATION=false` (docs/onda3-kafka-broker-railway.md,
 * secao "Topicos e retencao"), e sao os mesmos que entram na allowlist
 * `KAFKA_CONSUMER_TOPICS`. Um destino que nao esteja aqui nao existe no
 * servidor de mensagens, nao e escutado por ninguem, e o aviso publicado nele
 * morre em silencio ate virar dead-letter.
 *
 * Foi o que aconteceu entre 27 e 29/08/2026: o servico de estorno cravava
 * `restaurant.payments.v1` na propria constante, um nome que nunca existiu em
 * nenhuma das tres listas. Dezesseis avisos gerados, zero entregues, e nenhuma
 * voz discordante em tres dias — porque nenhum teste comparava o destino
 * escrito com o catalogo. `integration-topic-catalog.contract.spec.ts` passou a
 * fazer essa comparacao; quem quiser um destino novo acrescenta o contexto AQUI
 * e provisiona o topico no broker, em vez de inventar a string no chamador.
 */
const aggregateContextMap: Record<string, BoundedContext> = {
  Order: 'orders',
  OrderItem: 'orders',
  Bill: 'billing',
  TableSession: 'table-sessions',
  KitchenTicket: 'production',
  BarTicket: 'production',
  CashRegister: 'cash',
  CashMovement: 'cash',
  InventoryMovement: 'inventory',
  StockMovement: 'inventory',
  Tenant: 'platform',
  /*
   * Estorno e movimento de dinheiro sobre a conta, e nao um contexto novo.
   *
   * `RefundIntentService` reverte o pagamento pela `BillsService` e o publico
   * do aviso e o mesmo do faturamento: `realtimePermissionsForEvent` ja manda
   * qualquer evento com "payment" no nome para as salas `bill.view` e
   * `cash_register.view` (redis-realtime-effect.publisher.ts). Criar um nono
   * topico para servir essa mesma audiencia custaria provisionamento no broker,
   * particoes num volume de 5 GB e uma variavel nova em producao — entulho, nao
   * conserto. `billing.v1` ja existe, ja e escutado e ja tem retencao definida.
   */
  RefundIntent: 'billing',
};

const eventPrefixContextMap: Array<[prefix: string, context: BoundedContext]> =
  [
    ['order.', 'orders'],
    ['bill.', 'billing'],
    ['payment.', 'billing'],
    ['table_session.', 'table-sessions'],
    ['kitchen.', 'production'],
    ['bar.', 'production'],
    ['cash_register.', 'cash'],
    ['cash_movement.', 'cash'],
    ['stock.', 'inventory'],
    ['inventory.', 'inventory'],
    ['tenant.', 'platform'],
  ];

/**
 * Os destinos que existem de verdade, sem repeticao. Deliberadamente derivado
 * de `contextTopicMap`: uma segunda lista escrita a mao envelheceria calada,
 * que e a familia de defeito que este arquivo passou a impedir.
 */
export const INTEGRATION_TOPIC_CATALOG: readonly string[] = Object.freeze([
  ...new Set(Object.values(contextTopicMap)),
]);

export function topicForEvent(eventType: string, aggregateType: string) {
  const prefixMatch = eventPrefixContextMap.find(([prefix]) =>
    eventType.startsWith(prefix),
  );

  const context =
    prefixMatch?.[1] ?? aggregateContextMap[aggregateType] ?? 'realtime';

  return contextTopicMap[context];
}

export function partitionKeyForEvent(input: {
  tenantId: string;
  branchId?: string | null;
  aggregateType: string;
  aggregateId: string;
}) {
  return [
    input.tenantId,
    input.branchId ?? 'global',
    input.aggregateType,
    input.aggregateId,
  ].join(':');
}
