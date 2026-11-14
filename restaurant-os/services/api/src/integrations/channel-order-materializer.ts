import { OrderChannel, OrderItemStatus, OrderStatus } from '@prisma/client';
import { isPartnerDelivery } from '../orders/channel-origin';

/**
 * Traduz um pedido de canal externo em um plano de escrita canonica.
 *
 * Modulo PURO de proposito: decidir o que gravar e a parte que erra caro
 * (venda com valor errado, item vinculado ao produto errado, conta que nao
 * fecha), e essa decisao precisa ser testavel sem banco, sem rede e sem
 * credencial.
 *
 * A regra que organiza tudo: ou o pedido materializa INTEIRO, ou nao
 * materializa. Um pedido pela metade — dois itens de tres, porque o terceiro
 * nao tinha mapeamento — vira uma conta menor que a venda real, e a diferenca
 * so aparece no fechamento do caixa.
 */

/**
 * Complemento de um item como o adapter entrega.
 *
 * Todo campo e opcional porque este payload vem do ESPELHO (Json gravado por
 * uma versao anterior do adapter, ou por outro canal): tipar como obrigatorio
 * faria o TypeScript prometer uma garantia que o dado nao tem.
 */
export type ChannelOrderItemOptionPayload = {
  externalRef?: string | null;
  /** Null e legitimo: opcao sem nome ainda pode ter PRECO, e o preco conta. */
  name?: string | null;
  quantity?: number | null;
  /** Null = o parceiro nao informou. NUNCA colapsa para zero. */
  unitPriceCents?: number | null;
  groupName?: string | null;
  /** Objeto cru do parceiro — evidencia para ajustar o parser depois. */
  raw?: Record<string, unknown> | null;
};

/** Item como o adapter entrega, ja normalizado no contrato canonico. */
export type ChannelOrderItemPayload = {
  externalRef: string | null;
  name: string;
  quantity: number;
  /** Preco do item BASE, sem complemento — e assim que o iFood publica. */
  unitPriceCents: number | null;
  /** Complementos escolhidos. Ausente = lista vazia, nunca null-pointer. */
  options?: ChannelOrderItemOptionPayload[] | null;
  /** Soma dos complementos que o PARCEIRO declara para o item. */
  optionsPriceCents?: number | null;
  /** Total da linha que o PARCEIRO declara — usado como arbitro, ver abaixo. */
  totalPriceCents?: number | null;
  /** Texto livre do cliente no item ("sem cebola", "bem passado"). */
  observations?: string | null;
};

export type ChannelOrderPayload = {
  status?: string;
  providerStatus?: string;
  displayId?: string;
  customerName?: string | null;
  customerPhone?: string | null;
  totalCents?: number | null;
  items?: ChannelOrderItemPayload[];
  deliveredBy?: string | null;
  deliveryFeeCents?: number | null;
  /** Soma dos itens declarada pelo parceiro (antes de taxa e cupom). */
  subTotalCents?: number | null;
  /** Taxas adicionais do parceiro (servico, embalagem). */
  additionalFeesCents?: number | null;
  /** Cupons/beneficios abatidos do total (valor positivo). */
  benefitsCents?: number | null;
  pendingCents?: number | null;
  deliveryObservations?: string | null;
  /**
   * Observacao do PEDIDO (`extraInfo` do iFood): o que o cliente escreveu
   * para a loja, nao para o entregador ("sem talher", "cortar em 8"). Ate
   * 22/08/2026 o adapter nem lia o campo — a informacao existia no parceiro
   * e nunca chegava a cozinha nem a comanda.
   */
  orderObservations?: string | null;
  /**
   * Instante em que o PARCEIRO criou o pedido (ISO cru do iFood). E o
   * relogio do SLA de aceite: o parceiro conta os 8 min daqui, e o nosso
   * `createdAt` local so existe depois do polling (ate 30 s de atraso).
   */
  createdAt?: string | null;
  /** Codigo que o ENTREGADOR informa na coleta (deliveredBy=IFOOD). */
  pickupCode?: string | null;
  /** Localizador do 0800 intermediado do cliente (expira ~3h pos-entrega). */
  customerPhoneLocalizer?: string | null;
  orderType?: string | null;
  deliveryAddress?: {
    formatted?: string | null;
    /**
     * Partes do endereco, para montar a linha quando o parceiro omite
     * `formattedAddress` (o sandbox ja mandou so `streetName`/`streetNumber`).
     */
    street?: string | null;
    number?: string | null;
    city?: string | null;
    state?: string | null;
    postalCode?: string | null;
    neighborhood?: string | null;
    complement?: string | null;
    /**
     * Ponto de referencia ("portao azul", "em frente a padaria"). Exibicao
     * OBRIGATORIA na homologacao: o entregador acha a casa por ele.
     */
    reference?: string | null;
    latitude?: number | null;
    longitude?: number | null;
  } | null;
  /** ===== Contrato (2) da homologacao onda 1 — campos novos do adapter ===== */
  /** 'IMMEDIATE' | 'SCHEDULED'. Ausente = null, nunca inventado. */
  orderTiming?: string | null;
  /** Inicio da janela de entrega prometida (ISO), pedido SCHEDULED. */
  scheduledTo?: string | null;
  /** Fim da janela de entrega prometida (ISO) — a comanda imprime a JANELA. */
  scheduledToEnd?: string | null;
  /** Momento de COMECAR o preparo (ISO): deliveryDateTimeStart - deliveryTime. */
  preparationStartAt?: string | null;
  /** CPF/CNPJ que o cliente pediu na nota. */
  customerDocument?: string | null;
  /** [{method, brand, prepaid, changeForCents}] — bandeira e troco. */
  paymentMethodsDetail?: Array<{
    method?: string | null;
    brand?: string | null;
    prepaid?: boolean | null;
    changeForCents?: number | null;
  }> | null;
  /** [{valueCents, sponsor, description}] — cupom com patrocinador. */
  benefits?: Array<{
    valueCents?: number | null;
    sponsor?: string | null;
    description?: string | null;
  }> | null;
};

/** Texto util ou nada — string vazia nao e endereco. */
function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** Numero utilizavel ou nada. Evita `Number(null) === 0` virar dado. */
function finite(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** `externalRef` do produto no parceiro -> id do produto local. */
export type ProductMappingLookup = ReadonlyMap<string, string>;

export type MissingProductMapping = {
  externalRef: string | null;
  name: string;
  quantity: number;
  /**
   * Preco BASE do item no parceiro (sem complemento). Opcional porque a
   * pendencia tambem nasce de chamadores que nao o conhecem; quem le e o
   * produto criado sozinho (`channel-auto-products.ts`).
   */
  unitPriceCents?: number | null;
};

export type MaterializationPlan = {
  order: {
    channel: OrderChannel;
    code: string | null;
    customerName: string | null;
    customerPhone: string | null;
    status: OrderStatus;
    subtotalCents: number;
    totalCents: number;
  };
  items: Array<{
    productId: string;
    quantity: number;
    /** Item BASE + complementos da unidade: e o que a conta multiplica. */
    unitPriceCents: number;
    status: OrderItemStatus;
    /** Nome do parceiro + complementos + observacao, como a cozinha le. */
    notes: string | null;
  }>;
  /**
   * Diferenca entre o total informado pelo parceiro e a soma dos itens.
   * Zero na maioria dos casos; diferente de zero quando ha taxa de entrega,
   * desconto ou promocao que o payload nao detalha item a item.
   *
   * Complemento NAO entra mais aqui: ele virou preco do item. Enquanto entrava,
   * esta linha acusava "divergencia de R$ 5,00" em todo pedido com adicional e
   * ninguem conseguia separar adicional de erro de preco de verdade.
   */
  totalDivergenceCents: number;
  /**
   * O pedido depende de alguem daqui aceitar antes de virar producao.
   *
   * Quem consome usa isto para NAO abrir comanda e NAO confirmar no parceiro:
   * os dois sao consequencia do aceite, nao da chegada.
   */
  awaitingAcceptance: boolean;
  /**
   * Observacao do PEDIDO (para a loja), separada da observacao da ENTREGA
   * (para o entregador) porque quem le e outra pessoa: esta vai para a
   * cozinha e a comanda; a da entrega vai para a rua.
   */
  orderObservations: string | null;
  /** Entrega: dados que so fazem sentido quando o pedido e aceito. */
  delivery: {
    /** `MERCHANT` = frota propria; `IFOOD` = entregador do parceiro. */
    deliveredBy: string | null;
    addressLine: string | null;
    neighborhood: string | null;
    complement: string | null;
    /** Ponto de referencia do endereco; null = o parceiro nao mandou. */
    reference: string | null;
    latitude: number | null;
    longitude: number | null;
    feeCents: number | null;
    /** Taxas adicionais do parceiro (servico, embalagem); null = nao mandou. */
    additionalFeesCents: number | null;
    /** Zero significa que o marketplace ja recebeu do cliente. */
    pendingCents: number | null;
    observations: string | null;
  };
};

export type MaterializationOutcome =
  | { kind: 'PLANNED'; plan: MaterializationPlan }
  /** Falta mapear produto: o pedido fica em espelho ate alguem resolver. */
  | { kind: 'MAPPING_REQUIRED'; missing: MissingProductMapping[] }
  /** O pedido nao deve produzir efeito canonico nenhum. */
  | { kind: 'SKIPPED'; reason: string }
  /** O payload nao descreve um pedido utilizavel. */
  | { kind: 'UNUSABLE'; reason: string };

export const MATERIALIZATION_REASONS = {
  NO_ITEMS: 'channel_order_without_items',
  CANCELLED: 'channel_order_cancelled_at_source',
  INVALID_QUANTITY: 'channel_order_invalid_quantity',
  INVALID_PRICE: 'channel_order_invalid_unit_price',
} as const;

/**
 * Status do parceiro -> status canonico.
 *
 * Deliberadamente NAO ha default permissivo: status desconhecido cai em
 * `null` e o pedido nao materializa. Adivinhar "deve ser confirmado" faria um
 * estado novo do parceiro virar venda aberta sem ninguem decidir.
 */
const STATUS_MAP: Record<string, OrderStatus> = {
  // PLACED e o pedido que o cliente acabou de fazer e NINGUEM aceitou ainda.
  // Ele entra como DRAFT de proposito: e o estado que significa "existe, mas
  // ainda nao foi para a producao". Nascer SENT mandaria o item direto para a
  // cozinha antes de o restaurante decidir se consegue atender — e recusar
  // depois ja teria custado insumo.
  PLC: OrderStatus.DRAFT,
  PLACED: OrderStatus.DRAFT,

  // Os demais ja foram aceitos, aqui ou pelo aplicativo do parceiro. Chegam
  // como enviados porque a producao ja e legitima.
  CFM: OrderStatus.SENT,
  RTP: OrderStatus.SENT,
  DSP: OrderStatus.SENT,
  CON: OrderStatus.DELIVERED,
  CONFIRMED: OrderStatus.SENT,
  READY: OrderStatus.SENT,
  DISPATCHED: OrderStatus.SENT,
  CONCLUDED: OrderStatus.DELIVERED,
  // startPreparation: so acontece DEPOIS do confirm no parceiro — o pedido ja
  // e producao legitima. O adapter so publica o codigo se a sonda de eventos o
  // confirmar; aqui o mapeamento e defensivo, nunca inventa estado novo.
  SPS: OrderStatus.SENT,
  PREPARATION_STARTED: OrderStatus.SENT,
};

/** Estados em que o pedido ainda depende de uma decisao humana aqui. */
const AWAITING_ACCEPTANCE = new Set(['PLC', 'PLACED']);

/**
 * Status do parceiro que ja significam "aceito LA" — o pedido nasce em SENT.
 *
 * DERIVADO do proprio `STATUS_MAP`, e nao de uma segunda lista escrita a mao.
 * Uma lista paralela envelhece no primeiro estado novo que o iFood publicar: o
 * `STATUS_MAP` ganha a linha (senao o pedido nem materializa) e a varredura de
 * recuperacao nao ganha — e o pedido nesse estado volta a ficar sem baixa de
 * estoque e sem `DeliveryOrder`, que e exatamente o defeito que a varredura
 * existe para cobrir. Manter as duas coladas e o que impede a divergencia.
 */
export const PARTNER_COMMITTED_STATUSES: readonly string[] = Object.entries(
  STATUS_MAP,
)
  .filter(([, status]) => status === OrderStatus.SENT)
  .map(([code]) => code);

/**
 * Status do parceiro que ja significam "CONCLUIDO la" — o pedido nasce
 * DELIVERED.
 *
 * DERIVADO do `STATUS_MAP` pelo mesmo motivo (e com a mesma disciplina) de
 * `PARTNER_COMMITTED_STATUSES`, e existe porque aquela lista, por construcao,
 * EXCLUI o pedido que ja chegou concluido: ela so junta os codigos que viram
 * SENT. Com PLC+CFM+CON na mesma pagina de eventos, o pedido nascia DELIVERED
 * e a varredura de recuperacao — que so olhava a lista de SENT — nunca mais o
 * reencontrava: estoque intacto, conta em aberto, e uma comanda
 * IN_PREPARATION de um prato que o cliente ja comeu.
 */
export const PARTNER_CONCLUDED_STATUSES: readonly string[] = Object.entries(
  STATUS_MAP,
)
  .filter(([, status]) => status === OrderStatus.DELIVERED)
  .map(([code]) => code);

/**
 * Pendencia de reconciliacao do pedido que NASCEU CONCLUIDO.
 *
 * Ela existe porque o dinheiro desse pedido nao tem saida automatica honesta:
 * a conta "a receber" nasce esperando uma baixa na porta que nunca vai
 * acontecer (ninguem entrega um pedido ja entregue), e fecha-la sozinho seria
 * dar por recebido um valor que talvez o marketplace nunca repasse. Estoque e
 * comanda o codigo resolve; o dinheiro fica com um humano, com o pedido
 * apontado pelo nome.
 */
export const CHANNEL_ORDER_BORN_CONCLUDED_ISSUE =
  'CHANNEL_ORDER_BORN_CONCLUDED';

/** Status em que o pedido ja nasceu morto: espelha, nao materializa. */
const TERMINAL_WITHOUT_EFFECT = new Set(['CANCELLED', 'CAN']);

/**
 * =====================================================================
 * Complementos do item — texto para a cozinha e dinheiro para a conta.
 * =====================================================================
 *
 * ===== POR QUE O COMPLEMENTO VIRA `notes`, E NAO LINHA FILHA =====
 *
 * O schema TEM uma linha filha: `OrderItemModifier`. Ela nao serve aqui, e o
 * motivo e a chave estrangeira: `modifierId` aponta para `Modifier` com
 * `onDelete: Restrict`, ou seja, so existe complemento de pedido para
 * complemento que ja existe no cardapio LOCAL. Uma opcao que chega do iFood
 * nao tem esse vinculo — o mapeamento de integracao cobre PRODUTO, nao
 * modificador. Sobrariam dois caminhos, os dois piores que o atual:
 * criar `Modifier` local a cada nome novo que o parceiro mandar (cardapio
 * poluido por dado de fora), ou tratar a opcao como mapeamento faltante — e
 * pela regra do topo do arquivo (tudo ou nada) o pedido INTEIRO pararia de
 * materializar por causa de um "sem cebola".
 *
 * `notes` e tambem onde a cozinha realmente le: o cartao do KDS imprime
 * `orderItem.notes` no ticket. O dinheiro nao depende dessa escolha — ele
 * entra em `unitPriceCents` (abaixo), entao a conta fecha igual em qualquer
 * uma das duas formas.
 */

/** Complemento ja normalizado: o que a comanda e a conta consomem. */
export type ChannelOrderOption = {
  externalRef: string | null;
  name: string | null;
  quantity: number;
  unitPriceCents: number | null;
  groupName: string | null;
};

/** Mesmo teto do adapter: protecao contra payload absurdo, nao corte de dado. */
const MAX_ITEM_OPTIONS = 50;

/**
 * Le os complementos de um item do payload canonico.
 *
 * Tolerante por contrato (o espelho pode ter sido gravado por uma versao
 * anterior do adapter): entrada que nao e objeto e descartada, quantidade
 * invalida vira 1 e preco fora de formato vira null — jamais zero, que e um
 * preco VALIDO e faria complemento pago virar cortesia silenciosa.
 *
 * Entrada sem nome E sem preco e descartada: nao ha o que imprimir nem o que
 * cobrar. Com um dos dois ela fica, porque cada um sozinho ja e informacao.
 */
export function readChannelItemOptions(
  item: ChannelOrderItemPayload,
): ChannelOrderOption[] {
  const raw = Array.isArray(item.options) ? item.options : [];
  const options: ChannelOrderOption[] = [];
  for (const entry of raw.slice(0, MAX_ITEM_OPTIONS)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const name = text(entry.name);
    const unitPriceCents = intCents(entry.unitPriceCents);
    if (name === null && unitPriceCents === null) continue;
    const quantity = Number(entry.quantity);
    options.push({
      externalRef: text(entry.externalRef),
      name,
      quantity: Number.isSafeInteger(quantity) && quantity >= 1 ? quantity : 1,
      unitPriceCents,
      groupName: text(entry.groupName),
    });
  }
  return options;
}

/**
 * Quanto de complemento cabe em UMA unidade do item.
 *
 * Esta e a funcao que fecha a divergencia: sem ela, um "bacon extra" de R$ 5
 * ficava fora do subtotal e reaparecia no fim do pedido como
 * `totalDivergenceCents = 500`, indistinguivel de taxa de entrega ou de erro
 * real de preco. Quem lia a nota via "divergencia de R$ 5,00" e nao tinha como
 * saber que era o adicional que o cliente pediu.
 *
 * Ordem das fontes, da mais autoritativa para a menos:
 * 1. `optionsPriceCents` — a soma que o PROPRIO parceiro declara para o item;
 * 2. a soma das opcoes com preco conhecido (`unitPrice x quantity`).
 *
 * Opcao com preco null NAO entra na soma. Trata-la como zero seria afirmar
 * "cortesia" sobre um dado que o parceiro simplesmente nao mandou; ficando de
 * fora, o valor sobra como divergencia — que e visivel e investigavel.
 *
 * `totalPriceCents` entra como ARBITRO, nao como fonte: a documentacao nao
 * diz se `optionsPrice` e por unidade ou pela linha, e o palpite errado
 * dobraria (ou dividiria) o adicional de todo pedido com quantidade > 1.
 * Quando o total da linha declarado pelo parceiro so fecha com a leitura POR
 * LINHA, e ele que manda — e so quando divide exato, porque um centavo
 * arredondado aqui vira conta que nao bate.
 */
export function channelItemOptionsUnitCents(
  item: ChannelOrderItemPayload,
  options: readonly ChannelOrderOption[],
): number {
  const declared = intCents(item.optionsPriceCents);
  const summed = options.reduce(
    (total, option) =>
      option.unitPriceCents === null
        ? total
        : total + option.unitPriceCents * option.quantity,
    0,
  );
  let unitCents = declared ?? summed;

  const quantity = Number(item.quantity);
  const baseCents = intCents(item.unitPriceCents);
  const lineCents = intCents(item.totalPriceCents);

  // Complemento JA embutido no preco base.
  //
  // Quando o parceiro nao declara `optionsPrice` mas declara o total da linha,
  // e esse total ja fecha so com o preco base, as opcoes ja estao dentro do
  // unitario — somar a lista de novo cobraria o adicional duas vezes. Entre
  // arriscar cobrar a mais e arriscar uma divergencia visivel, a divergencia
  // e sempre a escolha: ela aparece na nota do pedido e alguem investiga;
  // cobranca a mais chega no extrato do cliente.
  if (
    declared === null &&
    unitCents > 0 &&
    baseCents !== null &&
    lineCents !== null &&
    Number.isSafeInteger(quantity) &&
    quantity >= 1 &&
    baseCents * quantity === lineCents
  ) {
    return 0;
  }

  if (
    unitCents > 0 &&
    Number.isSafeInteger(quantity) &&
    quantity > 1 &&
    baseCents !== null &&
    lineCents !== null
  ) {
    const closesPerUnit = (baseCents + unitCents) * quantity === lineCents;
    const closesPerLine = baseCents * quantity + unitCents === lineCents;
    if (!closesPerUnit && closesPerLine && unitCents % quantity === 0) {
      unitCents = unitCents / quantity;
    }
  }

  // O TOTAL DA LINHA declarado pelo parceiro e o que o cliente pagou por ela.
  // Quando nem o optionsPrice declarado nem a soma das opcoes fecham com esse
  // total (o sandbox do iFood manda customizacoes de terceiro nivel fora do
  // optionsPrice: 500 + 800 declarados para uma linha de 1600), a linha
  // vence: o resto e o complemento que faltou contar. So sobe, nunca desce —
  // cobrar menos que o declarado e exatamente o erro que o caixa nao pega.
  if (
    Number.isSafeInteger(quantity) &&
    quantity >= 1 &&
    baseCents !== null &&
    lineCents !== null &&
    lineCents % quantity === 0
  ) {
    const impliedUnitCents = lineCents / quantity - baseCents;
    if (impliedUnitCents > unitCents) unitCents = impliedUnitCents;
  }
  return unitCents;
}

/**
 * Palavras que abrem uma REMOCAO ("sem cebola", "no onion").
 *
 * O sinal e cosmetico e assumidamente heuristico: ele muda o `+` para `-`, e
 * nada mais. As PALAVRAS do parceiro nunca sao alteradas nem omitidas, entao o
 * pior caso de um acerto errado e um "+ Sem cebola" na comanda — que qualquer
 * cozinheiro le certo.
 */
const REMOVAL_PREFIX = /^(sem|no|s\/)\s+/i;

/**
 * A personalizacao do item como a COZINHA le, em texto.
 *
 * Formato:
 *   Pizza Margherita
 *   + Adicionais: Bacon extra (2x)
 *   - Sem cebola
 *   Obs.: bem passada
 *
 * O nome do grupo entra quando existe porque ele costuma ser o que da sentido
 * a escolha — "Mal passado" sozinho e ambiguo, "Ponto da carne: Mal passado"
 * nao e. A quantidade so aparece quando e maior que 1: "(1x)" em toda linha
 * seria ruido numa lista que precisa ser lida de relance.
 *
 * PRECO fica de fora de proposito: a comanda e da producao, nao do caixa — o
 * dinheiro ja esta em `unitPriceCents` e sai na conta.
 *
 * Sem teto de linhas: `OrderItem.notes` e texto sem limite no banco, e o unico
 * corte possivel aqui seria justamente o de baixo da lista, onde mora o "sem
 * amendoim". Preferimos comanda longa a comanda que esconde alergia.
 */
export function buildChannelItemNotes(
  item: ChannelOrderItemPayload,
  options: readonly ChannelOrderOption[],
): string | null {
  const lines: string[] = [];
  const name = text(item.name);
  if (name) lines.push(name);

  for (const option of options) {
    // Opcao sem nome so tinha preco: ela ja entrou no dinheiro, e nao ha
    // texto nenhum para imprimir — o grupo, quando existe, e o que sobra.
    const label = option.name
      ? option.groupName
        ? `${option.groupName}: ${option.name}`
        : option.name
      : option.groupName;
    if (!label) continue;
    const marker = REMOVAL_PREFIX.test(option.name ?? '') ? '-' : '+';
    const quantity = option.quantity > 1 ? ` (${option.quantity}x)` : '';
    lines.push(`${marker} ${label}${quantity}`);
  }

  const observations = text(item.observations);
  if (observations) lines.push(`Obs.: ${observations}`);

  return lines.length > 0 ? lines.join('\n') : null;
}

export function planChannelOrderMaterialization(
  payload: ChannelOrderPayload,
  productMappings: ProductMappingLookup,
): MaterializationOutcome {
  const sourceStatus = (payload.status ?? payload.providerStatus ?? '')
    .toString()
    .trim()
    .toUpperCase();

  if (TERMINAL_WITHOUT_EFFECT.has(sourceStatus)) {
    // Cancelado na origem nunca virou venda aqui. Materializar para em
    // seguida cancelar produziria movimento de estoque e comanda que nunca
    // deveriam ter existido.
    return { kind: 'SKIPPED', reason: MATERIALIZATION_REASONS.CANCELLED };
  }

  const mappedStatus = STATUS_MAP[sourceStatus];
  if (!mappedStatus) {
    return {
      kind: 'SKIPPED',
      reason: `channel_order_status_unmapped:${sourceStatus || 'EMPTY'}`,
    };
  }
  const channel = channelFromOrderType(text(payload.orderType));
  // TOTEM / salao (DINE_IN): o cliente ja esta sentado e o pedido nao passa
  // por aceite — nao ha "recusar" um cliente na mesa, e o parceiro confirma
  // o pedido de Totem sozinho. Quando o PLC chega ISOLADO na pagina (o CFM
  // do parceiro vem no polling seguinte), materializa-lo como DRAFT deixava
  // um "Aceitar" na fila para um pedido que ninguem precisa aceitar e a
  // cozinha parada ate alguem clicar. Nasce confirmado: o sync o leva pelo
  // pipeline do aceite vindo do parceiro (sem ecoar ACCEPT_ORDER).
  const dineIn = channel === OrderChannel.DINE_IN;
  const status =
    dineIn && mappedStatus === OrderStatus.DRAFT
      ? OrderStatus.SENT
      : mappedStatus;

  const items = payload.items ?? [];
  if (items.length === 0) {
    return { kind: 'UNUSABLE', reason: MATERIALIZATION_REASONS.NO_ITEMS };
  }

  const missing: MissingProductMapping[] = [];
  const planned: MaterializationPlan['items'] = [];
  let subtotalCents = 0;

  for (const item of items) {
    const quantity = Number(item.quantity);
    if (!Number.isSafeInteger(quantity) || quantity < 1) {
      return {
        kind: 'UNUSABLE',
        reason: MATERIALIZATION_REASONS.INVALID_QUANTITY,
      };
    }
    // `Number(null)` e `0`, e zero e um preco VALIDO. Sem descartar
    // nulo/indefinido antes da conversao, "preco ausente" viraria "item de
    // graca" — e a venda fecharia com valor menor sem nada acusar.
    const unitPriceCents =
      item.unitPriceCents === null || item.unitPriceCents === undefined
        ? Number.NaN
        : Number(item.unitPriceCents);
    if (!Number.isSafeInteger(unitPriceCents) || unitPriceCents < 0) {
      return {
        kind: 'UNUSABLE',
        reason: MATERIALIZATION_REASONS.INVALID_PRICE,
      };
    }

    // Codigo primeiro, NOME como rede.
    //
    // O sandbox do iFood sorteia o codigo do item a cada pedido: os mesmos dois
    // produtos chegaram com 7847/6364, depois 3307/4360, depois 7827/3476. Um
    // vinculo preso ao codigo resolve UM pedido e nunca o proximo. O nome, ali,
    // nao mudou uma vez.
    //
    // A ordem importa: onde o codigo e estavel (SKU de cardapio publicado) ele
    // continua sendo a verdade, porque o restaurante pode renomear um item sem
    // que ele vire outro produto.
    const productId =
      (item.externalRef ? productMappings.get(item.externalRef) : undefined) ??
      productMappings.get(productNameKey(item.name));
    if (!productId) {
      missing.push({
        externalRef: item.externalRef,
        name: item.name,
        quantity,
        unitPriceCents,
      });
      continue;
    }

    // O complemento entra no PRECO DO ITEM, nao numa linha avulsa.
    //
    // `OrderItem` so tem quantidade e preco unitario: a conta, o fechamento de
    // caixa e o relatorio multiplicam os dois. Guardar o item pelo preco base e
    // o adicional em outro lugar faria a venda fechar com valor menor que o que
    // o cliente pagou — e a diferenca so apareceria no caixa.
    const options = readChannelItemOptions(item);
    const optionsUnitCents = channelItemOptionsUnitCents(item, options);
    const effectiveUnitPriceCents = unitPriceCents + optionsUnitCents;

    subtotalCents += effectiveUnitPriceCents * quantity;
    planned.push({
      productId,
      quantity,
      unitPriceCents: effectiveUnitPriceCents,
      // Ja produzido do lado do parceiro no momento em que chega aqui: entra
      // como enviado, nao como rascunho a ser disparado de novo.
      status: OrderItemStatus.SENT,
      notes: buildChannelItemNotes(item, options),
    });
  }

  // Tudo ou nada. Ver o comentario do topo: pedido parcial e conta errada.
  if (missing.length > 0) return { kind: 'MAPPING_REQUIRED', missing };

  // Mesma armadilha do preco: `Number(null) === 0` faria "total nao informado"
  // virar "pedido de valor zero" em vez de cair para a soma dos itens.
  const declaredTotal =
    payload.totalCents === null || payload.totalCents === undefined
      ? Number.NaN
      : Number(payload.totalCents);
  const totalCents = Number.isSafeInteger(declaredTotal)
    ? declaredTotal
    : subtotalCents;

  return {
    kind: 'PLANNED',
    plan: {
      order: {
        // `orderType` do payload decide a forma de atendimento: TAKEOUT e
        // retirada no balcao — materializa-lo como DELIVERY fazia a central
        // exibir semantica de entrega (destino vazio, fluxo de codigo de
        // entrega) e o operador esperar um motoboy que nao existe, com o
        // cliente parado no balcao. Ausente/desconhecido cai para DELIVERY,
        // o comportamento historico do canal.
        // DINE_IN (o "FOOD_SELF_SERVICE" do gerador de testes do iFood) e
        // consumo no salao: sem endereco, sem entrega, e com readyToPickup
        // obrigatorio como o TAKEOUT. Materializa-lo como DELIVERY (ate
        // 22/08/2026) mandava o pedido para a Central de Rotas esperando um
        // motoboy para um cliente sentado na mesa.
        channel,
        code: payload.displayId?.toString().trim() || null,
        customerName: payload.customerName?.toString().trim() || null,
        customerPhone: payload.customerPhone?.toString().trim() || null,
        status,
        subtotalCents,
        totalCents,
      },
      items: planned,
      // Publicado em vez de corrigido, mas LIQUIDO do que o parceiro explica:
      // taxa de entrega, taxas adicionais e cupom entram na conta do parceiro
      // (orderAmount = subTotal + deliveryFee + additionalFees - benefits) e
      // nao sao divergencia. Ate 22/08/2026 a taxa de entrega inteira aparecia
      // como "Divergencia de R$ X" na nota do pedido — o analista da
      // homologacao le isso como erro de soma. So o que sobrar depois de
      // abater o explicado e divergencia de verdade.
      totalDivergenceCents:
        totalCents -
        subtotalCents -
        (intCents(payload.deliveryFeeCents) ?? 0) -
        (intCents(payload.additionalFeesCents) ?? 0) +
        (intCents(payload.benefitsCents) ?? 0),
      // DINE_IN nunca aguarda aceite (ver `dineIn` acima).
      awaitingAcceptance: !dineIn && AWAITING_ACCEPTANCE.has(sourceStatus),
      orderObservations: text(payload.orderObservations),
      delivery: extractChannelDelivery(payload),
    },
  };
}

/**
 * Instante em que o PARCEIRO criou o pedido, ou null quando o payload nao o
 * traz ou o traz ilegivel. Nunca inventa: um SLA contado de um relogio
 * errado e pior que um contado do relogio local.
 */
export function extractChannelPartnerCreatedAt(
  payload: ChannelOrderPayload,
): Date | null {
  const raw = text(payload.createdAt);
  if (!raw) return null;
  const at = new Date(raw);
  return Number.isFinite(at.getTime()) ? at : null;
}

/**
 * Bloco de entrega do payload do canal, numa funcao PURA e exportada.
 *
 * Exportada porque o ACEITE tambem precisa dela: e o aceite que cria a
 * entrega na Central de Rotas, e reler o payload com um segundo parser
 * divergiria do que a materializacao entendeu — endereco de um jeito na nota
 * do pedido e de outro na rota.
 *
 * `0,0` e descartado como ausente: e um ponto valido no Golfo da Guine, e o
 * sandbox do iFood manda exatamente isso. Plotar o pedido no Atlantico e pior
 * que nao ter pino — quem olha o mapa confia no pino.
 */
export function extractChannelDelivery(payload: ChannelOrderPayload) {
  const address = payload.deliveryAddress ?? {};
  const latitude = finite(address.latitude);
  const longitude = finite(address.longitude);
  const nullIsland = latitude === 0 && longitude === 0;
  return {
    deliveredBy: text(payload.deliveredBy),
    addressLine: text(address.formatted) ?? composeAddressLine(address),
    neighborhood: text(address.neighborhood),
    complement: text(address.complement),
    // Referencia preservada: antes era descartada aqui e o entregador saia
    // sem o "portao azul" que o cliente digitou — e o analista da homologacao
    // confere exatamente esse campo na tela e na comanda.
    reference: text(address.reference),
    latitude: nullIsland ? null : latitude,
    longitude: nullIsland ? null : longitude,
    feeCents: finite(payload.deliveryFeeCents),
    additionalFeesCents: finite(payload.additionalFeesCents),
    pendingCents: finite(payload.pendingCents),
    observations: text(payload.deliveryObservations),
  };
}

/**
 * Linha de endereco montada das PARTES, quando o parceiro nao manda o
 * `formattedAddress` (o sandbox do iFood ja entregou pedido so com
 * `streetName`/`streetNumber`/`city`). Ate 22/08/2026 o pedido nascia SEM
 * endereco na nota e na rota — com as partes todas no payload.
 *
 * Formato: `rua, numero · complemento · bairro · cidade/UF · CEP` — o mesmo
 * conteudo que o `formattedAddress` do parceiro carrega quando vem. Parte
 * ausente some com o separador; nenhuma parte = null (nao e endereco).
 */
export function composeAddressLine(
  address: NonNullable<ChannelOrderPayload['deliveryAddress']>,
): string | null {
  const street = text(address.street);
  const number = text(address.number);
  const city = text(address.city);
  const state = text(address.state);
  const streetPart =
    street && number ? `${street}, ${number}` : (street ?? number);
  const cityPart = city && state ? `${city}/${state}` : (city ?? state);
  const parts = [
    streetPart,
    text(address.complement),
    text(address.neighborhood),
    cityPart,
    text(address.postalCode),
  ].filter((part): part is string => Boolean(part));
  return parts.length > 0 ? parts.join(' · ') : null;
}

/**
 * =====================================================================
 * Financeiro do pedido de canal — ESTIMATIVA congelada por pedido (v2).
 * =====================================================================
 *
 * O modulo financeiro do iFood (Financial v3) exige homologacao propria e
 * responde 404 no sandbox: a comissao REAL nao chega junto com o pedido. A
 * formula aqui e uma estimativa derivada da configuracao da conexao — e a tela
 * precisa dizer isso (`financeSource: 'ESTIMATE'`), porque apresentar
 * estimativa como valor apurado mentiria para o dono sobre a margem. Quando a
 * conciliacao (channel-finance-reconciliation.service.ts) consegue os eventos
 * reais, ela sobrescreve os numeros e marca `financeSource: 'PARTNER'` — e
 * PARTNER nunca volta a ESTIMATE.
 *
 * Formula v2 (Plano Entrega Flex do iFood):
 * - bps efetivo = deliveredBy==='IFOOD' ? commissionBpsIfoodDelivery
 *                                       : commissionBps
 *   (o parceiro cobra comissao diferente conforme QUEM entrega);
 * - comissao = round(gross * bps / 10000), sobre o bruto;
 * - taxa de pagamento online (paymentFeeBps, ex. 320 = 3,2%) SO em pedido
 *   pago no aplicativo (prepaid=true); prepaid=false => taxa zero REAL;
 *   prepaid null => "nao sei", taxa null;
 * - liquido = gross - comissao - taxa pagamento - (taxa de entrega, apenas
 *   quando o parceiro entrega — a taxa e dele, nunca foi receita da casa).
 *
 * Fica neste modulo puro pelo mesmo motivo do resto do arquivo: dinheiro e a
 * parte que erra caro, e a formula precisa ser testavel sem banco e sem
 * credencial. O backfill (scripts/backfill-channel-finance.mjs) importa DAQUI
 * (via dist) — um segundo parser divergiria do que a sincronizacao gravou.
 */

/** Teto da comissao configuravel: 5000 bps = 50%. Acima disso e erro de digitacao. */
export const MAX_COMMISSION_BPS = 5000;

/**
 * O marketplace ja recebeu do cliente?
 *
 * `pendingCents === 0` significa que sim; `null` continua `null`, porque "nao
 * sei se foi pago" e diferente de "a receber". Numa funcao so, e nao repetida
 * em cada leitor, porque os dois consumidores decidem DINHEIRO com ela: a taxa
 * de pagamento online (`computeChannelFinance`) e a criacao da conta
 * (`channel-bill.ts`). Duas copias divergiriam no dia em que o iFood mudasse o
 * campo, e o sintoma seria o entregador cobrar de novo na porta um pedido que o
 * app ja tinha cobrado.
 */
export function channelOrderPrepaid(
  pendingCents: number | null,
): boolean | null {
  return pendingCents === null ? null : pendingCents === 0;
}

/**
 * Taxas configuradas da conexao, todas opcionais e independentes.
 *
 * As taxas oficiais vigentes (Basico 12%, Entrega 23%, Flex 12%/23%, pagamento
 * online 3,2%) VARIAM por contrato/regiao/categoria — por isso sao presets
 * editaveis por conexao, nunca constantes fixas no codigo.
 */
export type ChannelFinanceRates = {
  /** Comissao quando O RESTAURANTE entrega (deliveredBy != IFOOD). */
  commissionBps: number | null;
  /** Comissao quando o IFOOD entrega (deliveredBy === IFOOD). */
  commissionBpsIfoodDelivery: number | null;
  /** Taxa de pagamento online — so incide em pedido pago no app. */
  paymentFeeBps: number | null;
};

export type ChannelOrderFinance = {
  /** Total cobrado do cliente no canal. Null = payload nao informou. */
  grossCents: number | null;
  /** Taxa de entrega declarada no payload (informativa mesmo quando fica com o parceiro). */
  deliveryFeeCents: number | null;
  /** Comissao estimada. Null = comissao NAO configurada (nunca "zero em silencio"). */
  commissionCents: number | null;
  /** Basis points usados no calculo — congela QUAL configuracao gerou o numero. */
  commissionBpsApplied: number | null;
  /** Taxa de pagamento online estimada. Zero REAL quando o pedido nao e prepago. */
  paymentFeeCents: number | null;
  /** Bps da taxa de pagamento usados — null quando nao houve o que calcular. */
  paymentFeeBpsApplied: number | null;
  /** O que sobra para a casa. Null sempre que faltar comissao ou taxa: liquido pela metade seria chute. */
  netCents: number | null;
  /** true = pago no aplicativo; false = cobrar na entrega; null = payload nao disse. */
  prepaid: boolean | null;
  /** De onde vieram os numeros. A formula local so produz 'ESTIMATE'. */
  financeSource: 'ESTIMATE';
};

/**
 * Bps utilizavel ou nada.
 *
 * Estrito de proposito: so aceita NUMERO inteiro entre 0 e 5000. Qualquer
 * outra coisa (string, decimal, negativo, acima do teto) vira null — que o
 * resto do sistema trata como "nao configurado" e a tela pede configuracao.
 * Falhar para null e seguro; interpretar lixo como taxa nao e.
 */
function usableBps(raw: unknown): number | null {
  if (typeof raw !== 'number') return null;
  if (!Number.isSafeInteger(raw) || raw < 0 || raw > MAX_COMMISSION_BPS) {
    return null;
  }
  return raw;
}

/** Le `commissionBps` do config Json da conexao (compatibilidade v1). */
export function readCommissionBps(config: unknown): number | null {
  return readChannelFinanceRates(config).commissionBps;
}

/**
 * Le as tres taxas configuraveis do config Json da conexao.
 *
 * Cada uma falha para null separadamente: configurar so a comissao de entrega
 * propria nao inventa comissao para a entrega do parceiro.
 */
export function readChannelFinanceRates(config: unknown): ChannelFinanceRates {
  const source =
    config && typeof config === 'object' && !Array.isArray(config)
      ? (config as Record<string, unknown>)
      : {};
  return {
    commissionBps: usableBps(source.commissionBps),
    commissionBpsIfoodDelivery: usableBps(source.commissionBpsIfoodDelivery),
    paymentFeeBps: usableBps(source.paymentFeeBps),
  };
}

/** Centavos inteiros ou nada. `Math.round` porque truncar rouba centavos. */
function cents(value: number | null): number | null {
  return value === null ? null : Math.round(value);
}

/**
 * Patrocinadores de cupom cujo valor SAI do bolso da loja. O parceiro escreve
 * `MERCHANT` em `sponsorshipValues[].name`; `LOJA` cobre o dialeto em
 * portugues que a doc publica ja mostrou. `IFOOD` e qualquer outro nome e
 * dinheiro do parceiro — nao toca o liquido da casa.
 */
export const MERCHANT_SPONSOR_NAMES: ReadonlySet<string> = new Set([
  'MERCHANT',
  'LOJA',
]);

/**
 * Soma dos cupons bancados pela LOJA (centavos). Null quando o payload nao
 * trouxe `benefits[]` — zero so quando trouxe e nenhum e da loja.
 */
export function merchantSponsoredBenefitsCents(
  payload: ChannelOrderPayload,
): number | null {
  if (!Array.isArray(payload.benefits)) return null;
  let total = 0;
  for (const raw of payload.benefits) {
    if (!raw || typeof raw !== 'object') continue;
    const sponsor = text(raw.sponsor)?.toUpperCase() ?? '';
    if (!MERCHANT_SPONSOR_NAMES.has(sponsor)) continue;
    total += intCents(raw.valueCents) ?? 0;
  }
  return total;
}

/**
 * Calcula o financeiro congelavel de um pedido de canal (formula v3).
 *
 * A BASE da comissao e da taxa de pagamento e a SACOLA (`subTotalCents`, a
 * soma dos itens antes de taxa de entrega, taxa de servico e cupom) — e o
 * que o parceiro comissiona de fato. Ate 22/08/2026 a formula incidia sobre o
 * total PAGO, que inclui a taxa de servico (que e do iFood) e ja descontou o
 * cupom (que pode ser do iFood): a estimativa divergia do extrato em todo
 * pedido com cupom ou taxa de servico. `grossCents` (total pago) continua
 * congelado como informacao; quando o payload nao traz a sacola, ele e o
 * fallback da base.
 *
 * Exemplo REAL da sonda do Financial v3 (sandbox, 22/08/2026):
 *   sacola 59,80 · cupom 10,00 patrocinado pelo IFOOD · taxa de servico 0,99
 *   (do iFood, passagem) · cliente pagou 50,79 no Pix
 *   comissao 12% x 59,80 = 7,176 -> 7,18
 *   taxa de pagamento 3,2% x 59,80 = 1,9136 -> 1,91
 *   liquido da casa = 59,80 - 0 (cupom da loja) - 7,18 - 1,91 = 50,71
 *   (= `saleBalance` que o parceiro publica; a taxa de servico e o cupom do
 *   iFood nao entram, e o cupom da LOJA entraria como desconto).
 *
 * Regras (decididas, nao heuristicas):
 * - a comissao muda conforme QUEM entrega (`commissionBpsIfoodDelivery` vs
 *   `commissionBps`) e incide sobre a SACOLA (fallback: total pago);
 * - a taxa de pagamento online so existe em pedido prepago; `prepaid=false`
 *   produz taxa ZERO (valor real), `prepaid=null` produz taxa null ("nao sei");
 *   incide sobre a MESMA base da comissao;
 * - o liquido da casa = base - cupons patrocinados pela LOJA - comissao -
 *   taxa de pagamento - (taxa de entrega, so quando o parceiro entrega — na
 *   entrega propria ela e receita da casa); taxa de servico do parceiro e
 *   cupom do parceiro NUNCA entram (sao passagem);
 * - liquido exige base + comissao + taxa de pagamento conhecidos; qualquer
 *   ausencia derruba o liquido para null, NUNCA para um numero pela metade;
 *   quando o PARCEIRO entrega, a taxa de entrega entra na mesma regra —
 *   desconhecida (null) derruba o liquido, porque `?? 0` ali afirmaria
 *   "entrega gratis" e inflaria o liquido pela taxa inteira;
 * - Zero e valor valido em tudo (comissao 0%, total zero, entrega gratis);
 *   null e "nao informado". Os dois nunca se misturam.
 */
export function computeChannelFinance(
  payload: ChannelOrderPayload,
  rates: ChannelFinanceRates,
): ChannelOrderFinance {
  // Mesmo extrator da materializacao/aceite: um segundo parser divergiria.
  const delivery = extractChannelDelivery(payload);
  const grossCents = cents(finite(payload.totalCents));
  // Base comissionada: a sacola. Sem ela no payload, o total pago (a unica
  // base que existe) — e a estimativa fica marcada pela propria ausencia.
  const subTotalCents = cents(finite(payload.subTotalCents));
  const baseCents = subTotalCents ?? grossCents;
  // Cupom da LOJA e desconto que a casa deu; do iFood e passagem.
  const merchantBenefitsCents = merchantSponsoredBenefitsCents(payload) ?? 0;
  const deliveryFeeCents = cents(delivery.feeCents);
  const pendingCents = cents(delivery.pendingCents);

  const prepaid = channelOrderPrepaid(pendingCents);

  const partnerDelivery = isPartnerDelivery(delivery.deliveredBy);
  // Guarda dupla: mesmo que um chamador pule readChannelFinanceRates, lixo
  // nao pode virar taxa.
  const bps = usableBps(
    partnerDelivery ? rates.commissionBpsIfoodDelivery : rates.commissionBps,
  );
  const paymentFeeBps = usableBps(rates.paymentFeeBps);

  // Math.round, nunca truncamento: 12,5% de R$ 49,99 da 624,875 centavos, e
  // truncar sistematicamente roubaria um centavo de cada pedido.
  const commissionCents =
    bps !== null && baseCents !== null
      ? Math.round((baseCents * bps) / 10000)
      : null;

  // Taxa de pagamento: pedido NAO prepago tem taxa zero REAL (o parceiro so
  // cobra 3,2% no pagamento pelo app). Prepago sem bps configurado e "nao
  // sei" — null, nunca zero em silencio.
  const paymentFeeCents =
    prepaid === true
      ? paymentFeeBps !== null && baseCents !== null
        ? Math.round((baseCents * paymentFeeBps) / 10000)
        : null
      : prepaid === false
        ? 0
        : null;
  const paymentFeeBpsApplied =
    prepaid === true && paymentFeeCents !== null ? paymentFeeBps : null;

  const netCents =
    baseCents !== null &&
    commissionCents !== null &&
    paymentFeeCents !== null &&
    // Taxa de entrega desconhecida com entrega do PARCEIRO e uma parcela que
    // falta: `?? 0` a chamaria de entrega gratis e inflaria o liquido.
    !(partnerDelivery && deliveryFeeCents === null)
      ? baseCents -
        merchantBenefitsCents -
        commissionCents -
        paymentFeeCents -
        (partnerDelivery ? (deliveryFeeCents ?? 0) : 0)
      : null;

  return {
    grossCents,
    deliveryFeeCents,
    commissionCents,
    commissionBpsApplied: commissionCents !== null ? bps : null,
    paymentFeeCents,
    paymentFeeBpsApplied,
    netCents,
    prepaid,
    financeSource: 'ESTIMATE',
  };
}

/**
 * =====================================================================
 * Logistica do pedido de canal — identidade e linha do tempo.
 * =====================================================================
 */

/** Identidade logistica lida do payload canonico (contrato do item (1)). */
export type ChannelLogisticsIdentity = {
  pickupCode: string | null;
  customerPhoneLocalizer: string | null;
  deliveredBy: string | null;
};

export function extractChannelLogisticsIdentity(
  payload: ChannelOrderPayload,
): ChannelLogisticsIdentity {
  return {
    pickupCode: text(payload.pickupCode),
    customerPhoneLocalizer: text(payload.customerPhoneLocalizer),
    deliveredBy: text(payload.deliveredBy),
  };
}

/**
 * =====================================================================
 * Agendamento + exibicao obrigatoria (homologacao onda 1, contrato (2)).
 * =====================================================================
 */

/** Agendamento congelado no vinculo. Datas invalidas viram null, nunca chute. */
export type ChannelOrderSchedule = {
  /** 'IMMEDIATE' | 'SCHEDULED' | null (payload nao informou). */
  orderTiming: string | null;
  scheduledTo: Date | null;
  /**
   * Fim da janela prometida. NAO tem coluna no vinculo (sem migration nesta
   * onda): quem precisa dele le o espelho do payload, como a comanda faz.
   */
  scheduledToEnd: Date | null;
  preparationStartAt: Date | null;
};

/** ISO utilizavel -> Date; qualquer outra coisa -> null. */
function isoDate(value: unknown): Date | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

export function extractChannelSchedule(
  payload: ChannelOrderPayload,
): ChannelOrderSchedule {
  return {
    orderTiming: text(payload.orderTiming),
    scheduledTo: isoDate(payload.scheduledTo),
    scheduledToEnd: isoDate(payload.scheduledToEnd),
    preparationStartAt: isoDate(payload.preparationStartAt),
  };
}

/**
 * O preparo deste pedido ainda NAO pode comecar?
 *
 * A regra da homologacao e literal: agendado nunca abre cozinha antes de
 * `preparationStartAt`. Null = pedido imediato (ou sem agendamento conhecido)
 * — preparo liberado, que e o comportamento de sempre.
 */
/**
 * QUANDO o preparo de um pedido de canal pode comecar — inclusive quando o
 * parceiro nao disse.
 *
 * `preparationStartDateTime` e OPCIONAL no payload do iFood: chega agendado
 * com `orderTiming: SCHEDULED` e janela de entrega para amanha as 20h, e sem
 * o campo do preparo. Como `preparationStartsInFuture(null)` significa "pedido
 * imediato", o aceite (ainda mais o AUTOMATICO, sem ninguem no circuito)
 * mandava a cozinha produzir HOJE um pedido prometido para amanha — e baixava
 * o estoque junto. E violacao literal do criterio de homologacao "nunca
 * iniciar o preparo antes da hora".
 *
 * Sem o campo do parceiro, o inicio da janela de entrega e o unico instante
 * defensavel: atrasado, talvez, mas NUNCA antes da hora. Inventar um tempo de
 * preparo aqui ("comeca 40min antes") seria chutar o cardapio da casa.
 */
export function resolveScheduledPreparationStart(
  link:
    | {
        orderTiming?: string | null;
        scheduledTo?: Date | string | null;
        preparationStartAt?: Date | string | null;
      }
    | null
    | undefined,
  now = new Date(),
): Date | null {
  if (!link) return null;
  if (link.preparationStartAt) {
    const declared =
      link.preparationStartAt instanceof Date
        ? link.preparationStartAt
        : new Date(link.preparationStartAt);
    return Number.isFinite(declared.getTime()) ? declared : null;
  }
  if (String(link.orderTiming ?? '').toUpperCase() !== 'SCHEDULED') return null;
  if (!link.scheduledTo) return null;
  const scheduled =
    link.scheduledTo instanceof Date
      ? link.scheduledTo
      : new Date(link.scheduledTo);
  if (!Number.isFinite(scheduled.getTime())) return null;
  // Janela ja vencida (pedido antigo, relogio corrido): preparo liberado —
  // segurar a comanda de um agendado cuja hora ja passou so atrasaria mais.
  return scheduled.getTime() > now.getTime() ? scheduled : null;
}

export function preparationStartsInFuture(
  preparationStartAt: Date | string | null | undefined,
  now = new Date(),
): boolean {
  if (!preparationStartAt) return false;
  const start =
    preparationStartAt instanceof Date
      ? preparationStartAt
      : new Date(preparationStartAt);
  if (!Number.isFinite(start.getTime())) return false;
  return start.getTime() > now.getTime();
}

/** Metodo de pagamento como a homologacao manda exibir: bandeira e troco. */
export type ChannelPaymentMethodDetail = {
  method: string | null;
  brand: string | null;
  prepaid: boolean | null;
  changeForCents: number | null;
};

/** Cupom com patrocinador — 'IFOOD' | 'MERCHANT' | outro texto do parceiro. */
export type ChannelBenefit = {
  valueCents: number;
  sponsor: string | null;
  description: string | null;
};

/** O bloco de exibicao obrigatoria congelado no vinculo. */
export type ChannelPaymentContext = {
  customerDocument: string | null;
  /** {methods:[...]} ou null quando o payload nao detalhou pagamento. */
  paymentContext: { methods: ChannelPaymentMethodDetail[] } | null;
  /** Lista de cupons ou null quando o payload nao trouxe beneficios. */
  benefits: ChannelBenefit[] | null;
};

/**
 * Centavos inteiros >= 0 ou null. `Number(null) === 0` nunca vira troco.
 *
 * String VAZIA tambem nao: `Number('') === 0` transformaria um campo que o
 * parceiro mandou em branco num valor monetario legitimo — troco de R$ 0,00,
 * complemento de cortesia — e zero e indistinguivel de valor real depois disso.
 */
function intCents(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

/**
 * Le CPF/CNPJ, metodos de pagamento (bandeira/troco) e beneficios do payload
 * canonico (contrato (2)). Tolerante por contrato: entrada sem nada util e
 * descartada, campo ausente e null — a tela distingue "nao informado" de
 * "informado como zero", e a homologacao cobra exatamente essa honestidade.
 */
export function extractChannelPaymentContext(
  payload: ChannelOrderPayload,
): ChannelPaymentContext {
  const rawMethods = Array.isArray(payload.paymentMethodsDetail)
    ? payload.paymentMethodsDetail
    : [];
  const methods: ChannelPaymentMethodDetail[] = [];
  for (const raw of rawMethods.slice(0, 10)) {
    if (!raw || typeof raw !== 'object') continue;
    const method = text(raw.method);
    const brand = text(raw.brand);
    const prepaid = typeof raw.prepaid === 'boolean' ? raw.prepaid : null;
    const changeForCents = intCents(raw.changeForCents);
    // Entrada sem NENHUM campo util nao descreve pagamento.
    if (
      method === null &&
      brand === null &&
      prepaid === null &&
      changeForCents === null
    ) {
      continue;
    }
    methods.push({ method, brand, prepaid, changeForCents });
  }

  const rawBenefits = Array.isArray(payload.benefits) ? payload.benefits : [];
  const benefits: ChannelBenefit[] = [];
  for (const raw of rawBenefits.slice(0, 20)) {
    if (!raw || typeof raw !== 'object') continue;
    const valueCents = intCents(raw.valueCents);
    // Beneficio sem valor nao e exibivel: melhor omitir que inventar zero.
    if (valueCents === null) continue;
    benefits.push({
      valueCents,
      sponsor: text(raw.sponsor),
      description: text(raw.description),
    });
  }

  return {
    customerDocument: text(payload.customerDocument),
    paymentContext:
      methods.length > 0 || rawMethods.length > 0 ? { methods } : null,
    benefits: rawBenefits.length > 0 ? benefits : null,
  };
}

/**
 * FULLCODEs do grupo DELIVERY confirmados na documentacao oficial.
 *
 * Case por FULLCODE, nunca por codigo curto: so ADR e DAR estao confirmados
 * como codigos curtos, e um case em codigo nao confirmado quebraria em
 * producao sem aviso.
 */
export const DELIVERY_EVENT_FULLCODES = new Set([
  'ASSIGN_DRIVER',
  'GOING_TO_ORIGIN',
  'ARRIVED_AT_ORIGIN',
  'COLLECTED',
  'ARRIVED_AT_DESTINATION',
  'DELIVERY_DRIVER_DEALLOCATED',
  'DELIVERY_RETURNING_TO_ORIGIN',
  'DELIVERY_RETURNED_TO_ORIGIN',
  'DELIVERY_ADDRESS_CHANGE_REQUESTED',
  'DELIVERY_PICKUP_CODE_REQUESTED',
  'DELIVERY_DROP_CODE_REQUESTED',
  'DELIVERY_PICKUP_CODE_VALIDATION_SUCCESS',
  'DELIVERY_DROP_CODE_VALIDATION_SUCCESS',
]);

/**
 * FULLCODEs de PEDIDO que tambem entram na linha do tempo do vinculo.
 *
 * `CANCELLATION_REQUEST_FAILED`: o parceiro RECUSOU o cancelamento que a
 * recusa local enfileirou. Ele nao reverte a recusa local (a decisao da casa
 * ja foi tomada e auditada) — mas precisa ficar visivel na timeline, senao o
 * operador acredita que o iFood aceitou e o cliente segue esperando.
 */
export const ORDER_TIMELINE_FULLCODES = new Set([
  'CANCELLATION_REQUEST_FAILED',
  // Os PEDIDOS de cancelamento, que ate 22/08/2026 eram so confirmados (ack)
  // e sumiam: o eco do nosso proprio pedido (CANCELLATION_REQUESTED), o
  // cliente pedindo pelo app (CONSUMER_CANCELLATION_REQUESTED, que abre uma
  // janela de decisao da loja) e a logistica do parceiro pedindo
  // (DELIVERY_CANCELLATION_REQUESTED). Sem eles na linha do tempo o
  // operador descobre o pedido de cancelamento pelo CAN, quando ja e tarde.
  'CANCELLATION_REQUESTED',
  'CONSUMER_CANCELLATION_REQUESTED',
  'DELIVERY_CANCELLATION_REQUESTED',
  'CONSUMER_CANCELLATION_ACCEPTED',
  'CONSUMER_CANCELLATION_DENIED',
  // 99Food (orderPartialCancel): parte dos itens saiu do pedido. Sem
  // detalhe no evento; a tela avisa para conferir o pedido no aplicativo.
  'ORDER_PARTIALLY_CANCELLED',
  // O CAN em si. O status do pedido ja era aplicado por ele, mas o METADATA
  // (quem cancelou, por que, com que codigo) era descartado no ack: a tela
  // dizia "Cancelado no canal pelo parceiro" sem origem nem motivo, e o
  // operador ligava para o iFood para descobrir o que o evento ja trazia.
  'CANCELLED',
]);

/**
 * Codigo curto do evento de CICLO DE VIDA do pedido (polling do iFood) ->
 * status externo, no MESMO vocabulario que o adapter grava em
 * `payload.status` (`STATUS_BY_CODE`). Os dois precisam coincidir: o status
 * do vinculo e lido por `TERMINAL_ORDER_STATUS`/`PARTNER_CONFIRMED_STATUS`
 * no sync tanto quando vem do registro quanto quando vem so do evento.
 */
export const PARTNER_STATUS_BY_EVENT_CODE: Readonly<Record<string, string>> = {
  PLC: 'PLACED',
  CFM: 'CONFIRMED',
  RTP: 'READY',
  DSP: 'DISPATCHED',
  CON: 'CONCLUDED',
  CAN: 'CANCELLED',
};

/** Evento de status do pedido vindo do polling, ja saneado. */
export type ChannelOrderStatusEvent = {
  /** Codigo curto do parceiro (PLC, CFM, ...). */
  code: string;
  /** Status externo normalizado (PLACED, CONFIRMED, ...). */
  externalStatus: string;
  /** ISO do instante do evento; null quando o parceiro nao o informou. */
  at: string | null;
  /** Metadata enxuto (CANCEL_*), quando o evento o trouxe. */
  metadata?: Record<string, string>;
};

/**
 * Eventos de STATUS do pedido (`page.channelEvents`), o mais NOVO por pedido.
 *
 * E a ponte do item A-05: para pedido JA vinculado o adapter nao rele o
 * detalhe a cada CFM/RTP/DSP/CON/CAN (orcamento de 10 leituras por pedido do
 * iFood) e emite so o evento. O sync aplica o status por aqui, sem registro.
 *
 * Mesmo criterio de cronologia do adapter: `createdAt` decide; sem ele vale a
 * ordem da pagina (o ultimo sobrescreve), porque perder um CAN entregue por
 * ultimo e pior que regredir um estado intermediario.
 */
export function groupOrderStatusEventsByOrder(
  events: unknown,
): Map<string, ChannelOrderStatusEvent> {
  // O instante de comparacao mora AO LADO do evento, nao dentro dele. Antes
  // ele era um campo extra misturado ao proprio evento e precisava ser
  // arrancado depois com um descarte sem nome (`createdAtMs: _ignored`); com a
  // caixa em volta, o que sai do laco ja e exatamente o evento publicado —
  // e um campo novo em `ChannelOrderStatusEvent` passa a viajar sozinho, sem
  // ninguem precisar lembrar de repeti-lo aqui.
  const byOrder = new Map<
    string,
    { createdAtMs: number | null; event: ChannelOrderStatusEvent }
  >();
  if (!Array.isArray(events)) return new Map();
  for (const raw of events) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const entry = raw as Record<string, unknown>;
    const code = typeof entry.code === 'string' ? entry.code.trim() : '';
    const externalStatus = PARTNER_STATUS_BY_EVENT_CODE[code];
    if (!externalStatus) continue;
    const orderId =
      typeof entry.orderId === 'string' ? entry.orderId.trim() : '';
    if (!orderId) continue;
    const atRaw =
      typeof entry.createdAt === 'string'
        ? entry.createdAt
        : typeof entry.at === 'string'
          ? entry.at
          : null;
    const parsedMs = atRaw ? Date.parse(atRaw) : Number.NaN;
    const createdAtMs = Number.isNaN(parsedMs) ? null : parsedMs;
    const current = byOrder.get(orderId);
    const olderThanCurrent =
      current !== undefined &&
      current.createdAtMs !== null &&
      createdAtMs !== null &&
      createdAtMs < current.createdAtMs;
    if (olderThanCurrent) continue;
    const metadata = slimMetadata(entry.metadata);
    byOrder.set(orderId, {
      createdAtMs,
      event: {
        code,
        externalStatus,
        at: createdAtMs !== null ? new Date(createdAtMs).toISOString() : null,
        ...(metadata ? { metadata } : {}),
      },
    });
  }
  const result = new Map<string, ChannelOrderStatusEvent>();
  for (const [orderId, { event }] of byOrder) {
    result.set(orderId, event);
  }
  return result;
}

/**
 * Motivo do cancelamento vindo do parceiro, composto do metadata do CAN.
 *
 * `Cancelado no canal pelo parceiro.` continua sendo a base (e o que a tela,
 * a auditoria e os relatorios ja conhecem); origem e motivo entram quando o
 * evento os trouxe. Sem metadata, a frase fixa de sempre — nunca inventa.
 */
export function describePartnerCancellation(
  metadata: Record<string, string> | null | undefined,
): string {
  const base = 'Cancelado no canal pelo parceiro';
  if (!metadata) return `${base}.`;
  const origin = metadata.CANCEL_ORIGIN;
  const reason = metadata.CANCEL_REASON;
  const code = metadata.CANCEL_CODE;
  const occurrence = metadata.CANCELLATION_OCCURRENCE_TYPE;
  const parts: string[] = [];
  if (origin) parts.push(`origem: ${origin}`);
  if (code) parts.push(`codigo ${code}`);
  if (occurrence) parts.push(`ocorrencia: ${occurrence}`);
  const head = parts.length > 0 ? `${base} (${parts.join(', ')})` : base;
  return reason ? `${head}: ${reason}` : `${head}.`;
}

/**
 * Metadata do ULTIMO `CANCELLED` da linha do tempo do vinculo — e de la que
 * o caminho por REGISTRO (detalhe do pedido) le origem e motivo, porque o
 * detalhe do iFood nao carrega o evento, so o polling.
 */
export function latestCancellationMetadata(
  timeline: readonly ChannelLogisticsEvent[],
): Record<string, string> | null {
  for (let index = timeline.length - 1; index >= 0; index -= 1) {
    const event = timeline[index];
    if (event.fullCode === 'CANCELLED') return event.metadata ?? null;
  }
  return null;
}

/** Entrada da linha do tempo persistida em `ChannelOrderLink.logisticsEvents`. */
export type ChannelLogisticsEvent = {
  fullCode: string;
  /** ISO 8601 — o instante que o parceiro publicou, nao o nosso relogio. */
  at: string;
  metadata?: Record<string, string>;
};

/** Teto da linha do tempo: alem disso e ruido, nao historia. */
export const MAX_LOGISTICS_EVENTS = 50;

/**
 * Chaves de metadata que valem guardar — o resto e descartado de proposito
 * (o contrato pede objeto ENXUTO; payload cru do parceiro no Json do link
 * viraria um deposito sem dono).
 */
const LOGISTICS_METADATA_KEYS = [
  'deliveryId',
  'deliveryType',
  'workerName',
  'workerPhotoUrl',
  'workerVehicleType',
  'workerExternalUuid',
  'HANDSHAKE_VALIDATION_TYPE',
  'code',
  // Metadata dos eventos de cancelamento do iFood (CANCEL_* em caixa alta,
  // como o parceiro publica). E o "por que" que a linha do tempo mostra.
  'CANCEL_CODE',
  'CANCEL_REASON',
  'CANCEL_ORIGIN',
  'CANCEL_STAGE',
  'CANCEL_USER',
  // Tipo da ocorrencia do CAN (ex.: ORDER_CANCELLED_BY_CONSUMER): junto com
  // CANCEL_ORIGIN/CANCEL_CODE/CANCEL_REASON compoe o `cancelReason` do pedido.
  'CANCELLATION_OCCURRENCE_TYPE',
  // Prazo de decisao do CONSUMER_CANCELLATION_REQUESTED, SE o parceiro o
  // publicar (a doc nao fixa o nome; os dois formatos conhecidos ficam). Sem
  // ele o card da loja mostra o pedido sem contador — nunca um prazo inventado.
  'expiresAt',
  'EXPIRES_AT',
] as const;

function slimMetadata(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined;
  }
  const source = value as Record<string, unknown>;
  const slim: Record<string, string> = {};
  for (const key of LOGISTICS_METADATA_KEYS) {
    const entry = source[key];
    if (typeof entry === 'string' && entry.trim()) {
      slim[key] = entry.trim().slice(0, 191);
    }
  }
  return Object.keys(slim).length > 0 ? slim : undefined;
}

/**
 * Le os eventos DELIVERY que o adapter anexou ao payload canonico.
 *
 * Tolerante por contrato: aceita `logisticsEvents` ou `deliveryEvents` (lista)
 * e cada entrada com `at` ou `createdAt`. Entrada sem fullCode DELIVERY
 * confirmado ou sem instante parseavel e descartada — inventar timestamp
 * colapsaria o dedupe (fullCode+at) e duplicaria a linha do tempo.
 */
export function extractLogisticsEvents(
  payload: unknown,
): ChannelLogisticsEvent[] {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return [];
  }
  const source = payload as Record<string, unknown>;
  const list = Array.isArray(source.logisticsEvents)
    ? source.logisticsEvents
    : Array.isArray(source.deliveryEvents)
      ? source.deliveryEvents
      : [];
  const events: ChannelLogisticsEvent[] = [];
  for (const raw of list) {
    const event = sanitizeLogisticsEntry(raw);
    if (event) events.push(event);
  }
  return events;
}

/** Uma entrada crua (do payload OU do polling) -> evento DELIVERY saneado. */
function sanitizeLogisticsEntry(raw: unknown): ChannelLogisticsEvent | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const entry = raw as Record<string, unknown>;
  const fullCode =
    typeof entry.fullCode === 'string' ? entry.fullCode.trim() : '';
  if (
    !DELIVERY_EVENT_FULLCODES.has(fullCode) &&
    !ORDER_TIMELINE_FULLCODES.has(fullCode)
  ) {
    return null;
  }
  const atRaw =
    typeof entry.at === 'string'
      ? entry.at
      : typeof entry.createdAt === 'string'
        ? entry.createdAt
        : null;
  if (!atRaw) return null;
  const at = new Date(atRaw);
  if (!Number.isFinite(at.getTime())) return null;
  const metadata = slimMetadata(entry.metadata);
  return {
    fullCode,
    at: at.toISOString(),
    ...(metadata ? { metadata } : {}),
  };
}

/**
 * Eventos DELIVERY crus do POLLING (`page.channelEvents` do adapter iFood),
 * agrupados por pedido.
 *
 * E a PONTE que liga o polling ao vinculo: os eventos DELIVERY nao viram
 * registro canonico (nao sao estado de pedido) e o payload do detalhe do
 * pedido nao os carrega — sem este agrupamento a sincronizacao confirmaria
 * (ack) eventos que nunca chegaram ao `ChannelOrderLink.logisticsEvents`, e
 * o iFood nao reentrega evento confirmado: a linha do tempo ficaria vazia
 * para sempre.
 *
 * Entrada sem `orderId`, sem fullCode DELIVERY confirmado ou sem instante
 * parseavel e descartada — mesma tolerancia do `extractLogisticsEvents`.
 */
export function groupLogisticsEventsByOrder(
  events: unknown,
): Map<string, ChannelLogisticsEvent[]> {
  const byOrder = new Map<string, ChannelLogisticsEvent[]>();
  if (!Array.isArray(events)) return byOrder;
  for (const raw of events) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const orderId = (raw as Record<string, unknown>).orderId;
    if (typeof orderId !== 'string' || !orderId.trim()) continue;
    const event = sanitizeLogisticsEntry(raw);
    if (!event) continue;
    const list = byOrder.get(orderId.trim()) ?? [];
    list.push(event);
    byOrder.set(orderId.trim(), list);
  }
  return byOrder;
}

/**
 * Mescla eventos novos na linha do tempo persistida.
 *
 * APPEND-ONLY com dedupe por (fullCode, at): o polling do iFood reentrega a
 * mesma pagina ate o ack funcionar, e sem dedupe cada ciclo dobraria a linha
 * do tempo. Ordena por instante para a tela ler como historia; corta nos
 * MAIS RECENTES quando passa do teto — o fim da entrega importa mais que o
 * comeco quando algo deu errado.
 */
export function mergeLogisticsTimeline(
  current: unknown,
  incoming: readonly ChannelLogisticsEvent[],
): { timeline: ChannelLogisticsEvent[]; changed: boolean } {
  const existing = Array.isArray(current)
    ? (current as unknown[]).flatMap((entry) => {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
          return [];
        }
        const event = entry as Record<string, unknown>;
        if (
          typeof event.fullCode !== 'string' ||
          typeof event.at !== 'string'
        ) {
          return [];
        }
        const metadata = slimMetadata(event.metadata);
        return [
          {
            fullCode: event.fullCode,
            at: event.at,
            ...(metadata ? { metadata } : {}),
          } satisfies ChannelLogisticsEvent,
        ];
      })
    : [];
  const byKey = new Map<string, ChannelLogisticsEvent>();
  for (const event of existing) {
    byKey.set(`${event.fullCode}@${event.at}`, event);
  }
  let changed = false;
  for (const event of incoming) {
    const key = `${event.fullCode}@${event.at}`;
    if (byKey.has(key)) continue;
    byKey.set(key, event);
    changed = true;
  }
  const timeline = [...byKey.values()].sort((a, b) =>
    a.at === b.at ? a.fullCode.localeCompare(b.fullCode) : a.at < b.at ? -1 : 1,
  );
  const bounded =
    timeline.length > MAX_LOGISTICS_EVENTS
      ? timeline.slice(timeline.length - MAX_LOGISTICS_EVENTS)
      : timeline;
  return {
    timeline: bounded,
    changed: changed || bounded.length !== existing.length,
  };
}

/**
 * =====================================================================
 * Plataforma de Negociacao (HANDSHAKE) — eventos de disputa do polling.
 * =====================================================================
 */

/** Um HANDSHAKE_DISPUTE/HANDSHAKE_SETTLEMENT ja saneado do polling. */
export type ChannelDisputeEvent = {
  kind: 'DISPUTE' | 'SETTLEMENT';
  /** Pedido no parceiro (orderId do evento). */
  externalOrderId: string;
  disputeId: string;
  /** metadata.action, como veio ('ACCEPT_OR_REJECT', ...). */
  action: string | null;
  /** Cenario (AFTER_DELIVERY / PREPARATION_TIME / DELAY...), tolerante. */
  scenario: string | null;
  expiresAt: Date | null;
  /** Instante de publicacao do evento (ISO) ou null. */
  at: string | null;
  /** Metadata INTEGRAL do parceiro — evidencia, nunca resumida aqui. */
  metadata: Record<string, unknown>;
};

/**
 * Le os eventos HANDSHAKE do lote cru do polling (`page.channelEvents`).
 *
 * Mesma tolerancia dos eventos DELIVERY: entrada sem orderId ou sem disputeId
 * e descartada (nao ha o que abrir nem como responder). O metadata segue
 * INTEGRAL para o Json da disputa — o prazo, o cenario e os valores permitidos
 * sao do parceiro, e resumir aqui perderia exatamente o que a resposta precisa.
 */
export function extractChannelDisputeEvents(
  events: unknown,
): ChannelDisputeEvent[] {
  if (!Array.isArray(events)) return [];
  const parsed: ChannelDisputeEvent[] = [];
  for (const raw of events) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const entry = raw as Record<string, unknown>;
    const fullCode =
      typeof entry.fullCode === 'string' ? entry.fullCode.trim() : '';
    if (
      fullCode !== 'HANDSHAKE_DISPUTE' &&
      fullCode !== 'HANDSHAKE_SETTLEMENT'
    ) {
      continue;
    }
    const externalOrderId =
      typeof entry.orderId === 'string' && entry.orderId.trim()
        ? entry.orderId.trim()
        : null;
    if (!externalOrderId) continue;
    const metadata =
      entry.metadata &&
      typeof entry.metadata === 'object' &&
      !Array.isArray(entry.metadata)
        ? (entry.metadata as Record<string, unknown>)
        : {};
    // disputeId pode vir no metadata (documentado) ou no topo (tolerancia).
    const disputeId =
      text(metadata.disputeId) ??
      text((entry as { disputeId?: unknown }).disputeId);
    if (!disputeId) continue;
    parsed.push({
      kind: fullCode === 'HANDSHAKE_DISPUTE' ? 'DISPUTE' : 'SETTLEMENT',
      externalOrderId,
      disputeId,
      action: text(metadata.action),
      // O nome exato do campo de cenario varia na doc; leitura tolerante e o
      // metadata integral preserva a verdade seja qual for.
      scenario:
        text(metadata.handshakeType) ??
        text(metadata.scenario) ??
        text(metadata.type),
      expiresAt: isoDate(metadata.expiresAt),
      at: typeof entry.createdAt === 'string' ? entry.createdAt : null,
      metadata,
    });
  }
  return parsed;
}

/** Motoboy do parceiro, como o ASSIGN_DRIVER descreve. */
export type ChannelCourier = {
  name: string;
  vehicleType: string | null;
  photoUrl: string | null;
};

/**
 * Extrai o motoboy VIGENTE da linha do tempo.
 *
 * O ultimo ASSIGN_DRIVER, nao o primeiro: o iFood realoca entregador
 * (DELIVERY_DRIVER_DEALLOCATED seguido de novo ASSIGN_DRIVER), e mostrar o
 * motoboy antigo mandaria o restaurante entregar a sacola para a pessoa
 * errada.
 *
 * Um DELIVERY_DRIVER_DEALLOCATED SEM novo ASSIGN_DRIVER depois encerra a
 * busca com null: o entregador foi desalocado e nao ha vigente — manter o
 * antigo na tela faria o balcao entregar a sacola a quem nao e mais o
 * entregador do pedido.
 */
export function courierFromTimeline(
  timeline: readonly ChannelLogisticsEvent[],
): ChannelCourier | null {
  for (let index = timeline.length - 1; index >= 0; index -= 1) {
    const event = timeline[index];
    // Desalocacao mais recente que qualquer alocacao: nao ha motoboy vigente.
    if (event.fullCode === 'DELIVERY_DRIVER_DEALLOCATED') return null;
    if (event.fullCode !== 'ASSIGN_DRIVER') continue;
    const name = event.metadata?.workerName;
    if (!name) continue;
    return {
      name,
      vehicleType: event.metadata?.workerVehicleType ?? null,
      photoUrl: event.metadata?.workerPhotoUrl ?? null,
    };
  }
  return null;
}

/** orderType do parceiro -> forma de atendimento local. */
export function channelFromOrderType(orderType: string | null): OrderChannel {
  switch (orderType?.toUpperCase()) {
    case 'TAKEOUT':
      return OrderChannel.TAKEAWAY;
    case 'DINE_IN':
    case 'INDOOR':
      return OrderChannel.DINE_IN;
    default:
      // Ausente/desconhecido cai para DELIVERY, o comportamento historico.
      return OrderChannel.DELIVERY;
  }
}

/**
 * Chave de vinculo por NOME do produto no parceiro.
 *
 * O prefixo isola o espaco: sem ele, um parceiro cujo SKU fosse literalmente
 * "pizza" colidiria com o vinculo por nome de outro item.
 *
 * Normaliza caixa, acento e espaco repetido porque a diferenca entre
 * "PRODUTO 1" e "Produto  1" nao e uma diferenca de produto.
 */
export function productNameKey(name: string) {
  const normalized = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  return `nome:${normalized}`;
}
