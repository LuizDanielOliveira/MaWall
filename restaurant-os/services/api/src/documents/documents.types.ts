export type DocumentType =
  | 'KITCHEN_TICKET'
  | 'BAR_TICKET'
  | 'ORDER_RECEIPT'
  | 'CUSTOMER_PRE_BILL'
  | 'CUSTOMER_FINAL_BILL'
  | 'PAYMENT_RECEIPT'
  | 'CASH_REGISTER_SUMMARY'
  | 'DAILY_REPORT'
  | 'PURCHASE_ORDER'
  /** O DANFE NFC-e (nota fiscal F5): o documento fiscal do cliente. */
  | 'NFCE_DANFE';

export type DocumentLayout = 'thermal-80mm' | 'a4';

export interface DocumentBranchInfo {
  name: string;
  timezone: string;
  currency: string;
  locale: string;
}

export interface DocumentEnvelope<T = unknown> {
  type: DocumentType;
  title: string;
  issuedAt: string;
  layout: DocumentLayout;
  branch: DocumentBranchInfo;
  data: T;
  footer: string[];
}

/**
 * Bloco ENTREGA/CANAL da comanda de um pedido que veio de marketplace.
 *
 * Existe porque a homologacao do parceiro confere NA COMANDA IMPRESSA o que o
 * entregador e o caixa precisam: numero do pedido no app (displayId), nome do
 * cliente, localizador do 0800, codigo de coleta, endereco completo com
 * complemento e referencia, bandeira/troco, cupom com patrocinador, CPF/CNPJ,
 * janela do agendado e as OBSERVACOES DA ENTREGA em secao propria.
 *
 * Tudo anulavel: null e "o parceiro nao mandou", nunca um valor inventado.
 */
export interface TicketChannelInfo {
  /** Origem comercial ('IFOOD'). */
  provider: string;
  /** Numero curto do pedido no app do parceiro — o que o cliente ve. */
  displayId: string | null;
  /**
   * Numero LONGO do pedido no parceiro, quando ele exige que apareca junto do
   * curto. A 99Food cobra os dois (`order_id` e `order_index`) "no sistema e
   * no recibo" antes de liberar producao: o curto se repete todo dia em cada
   * loja, e e pelo longo que o suporte dela acha o pedido. Ausente ou `null`
   * para o iFood, cuja comanda nao muda.
   */
  partnerOrderId?: string | null;
  customerName: string | null;
  customerPhone: string | null;
  /** Localizador de 8 digitos que o ENTREGADOR digita no 0800 do parceiro. */
  localizer: string | null;
  /** Codigo que o entregador informa na COLETA. */
  pickupCode: string | null;
  /** 'MERCHANT' = frota propria; 'IFOOD' = entregador do parceiro. */
  deliveredBy: string | null;
  address: {
    line: string | null;
    complement: string | null;
    neighborhood: string | null;
    reference: string | null;
  } | null;
  payment: Array<{
    method: string | null;
    brand: string | null;
    /** true = pago no app; false = cobrar na entrega; null = nao informado. */
    prepaid: boolean | null;
    changeForCents: number | null;
  }>;
  benefits: Array<{
    valueCents: number;
    sponsor: string | null;
    description: string | null;
  }>;
  customerDocument: string | null;
  schedule: {
    orderTiming: string | null;
    scheduledTo: string | null;
    /** Fim da janela; vem do espelho do payload (sem coluna no vinculo). */
    scheduledToEnd: string | null;
    preparationStartAt: string | null;
  } | null;
  /** delivery.observations do parceiro — secao propria e destacada. */
  deliveryObservations: string | null;
  /**
   * Observacao do PEDIDO (`extraInfo` do parceiro) — o que o cliente pediu a
   * LOJA ("sem talher", "cortar em 8"). Secao propria: a cozinha le esta; o
   * entregador le a de cima.
   */
  orderObservations: string | null;
}

/** Como o motoboy resolve a porta. PREPAID = pago online, nada a cobrar. */
export interface CourierSlipPayment {
  kind: 'PREPAID' | 'CASH' | 'CARD' | 'PIX' | 'VOUCHER' | 'UNKNOWN';
  totalCents: number;
  /** So em dinheiro: quanto o cliente disse que vai entregar. */
  cashTenderedCents: number | null;
  /** So em dinheiro: o troco COMBINADO, congelado no pedido. */
  cashChangeCents: number | null;
}

/** VIA DO ENTREGADOR do pedido de entrega (cardapio digital ou painel). */
export interface CourierSlip {
  orderCode: string;
  itemCount: number;
  /**
   * De onde veio a entrega. Ausente = cardapio digital (envelopes antigos).
   * `STORE` = lancada pela equipe no painel: o "ja esta pago" nao pode dizer
   * "pago online no cardapio digital".
   */
  source?: 'PUBLIC_LINK' | 'STORE';
  /** Frase do "ja esta pago" quando a comanda ja sabe de onde veio o pago. */
  paidLabel?: string | null;
  customerName: string | null;
  customerPhone: string | null;
  address: {
    line: string | null;
    complement: string | null;
    district: string | null;
    city: string | null;
    reference: string | null;
  };
  latitude: number | null;
  longitude: number | null;
  distanceMeters: number | null;
  customerNote: string | null;
  payment: CourierSlipPayment;
}

export interface TicketDocumentItem {
  quantity: number;
  name: string;
  /** Pode ter varias linhas ('Nome\n+ opcao\nObs.: ...') — preservar o \n. */
  notes: string | null;
  /** `priceCents`: adicional por unidade do item, so na comanda com valores. */
  modifiers: Array<{ group: string; name: string; priceCents?: number }>;
  /**
   * Valor da linha (preco unitario com complementos x quantidade). So na
   * comanda de balcao, retirada e entrega; a mesa nao imprime preco.
   */
  totalCents?: number;
  /**
   * Pizza do montador: os SABORES, um por fracao ("1/2 Abacaxi"), fora de
   * `modifiers`. Ausente nos demais produtos e nos envelopes antigos
   * (`ticket-item-layout.ts`).
   */
  flavors?: Array<{ portion: string; name: string }>;
}

export interface TicketDocumentData {
  ticketCode: string;
  station: string;
  table: string;
  orderCode: string;
  attendant: string | null;
  /** Operational provenance; optional for older cached document envelopes. */
  origin?: 'INTERNAL' | 'PUBLIC_LINK' | 'IFOOD' | 'NINETYNINE_FOOD';
  channelType?: 'DINE_IN' | 'COUNTER' | 'TAKEAWAY' | 'DELIVERY';
  billCode?: string | null;
  customerName?: string | null;
  /** Telefone do cliente (pedido da casa ou do link; o iFood tem o dele). */
  customerPhone?: string | null;
  orderNotes?: string | null;
  sentAt: string;
  /**
   * QUANDO, alem do envio. `scheduledFor` e a hora COMBINADA de um pedido
   * agendado (`Order.promisedAt`: nulo e "para agora"); `promisedBy` e o prazo
   * prometido ao cliente num pedido para agora (`Order.promisedDeadlineAt`).
   * Opcionais: envelope antigo nao tem.
   */
  scheduledFor?: string | null;
  promisedBy?: string | null;
  /**
   * Comanda de ALTERACAO do pedido (`orders/order-amend.service.ts`). Ausente na
   * comanda normal. `replaces` e o codigo da comanda que a REPLACEMENT
   * substitui; nos avisos REMOVAL/CANCELLATION os itens listados sao os que
   * SAIRAM.
   */
  change?: {
    kind: 'ADDITION' | 'REPLACEMENT' | 'REMOVAL' | 'CANCELLATION';
    replaces?: string | null;
    /** O titulo e a frase do papel, as mesmas da termica (`escpos-documents`). */
    title?: string;
    hint?: string;
  };
  itemCount: number;
  items: TicketDocumentItem[];
  /**
   * Presente somente em pedido de canal (iFood). A origem dos demais
   * pedidos fica nos campos operacionais acima, sem inventar um marketplace.
   */
  channel?: TicketChannelInfo;
  /**
   * Via do entregador: so na PRIMEIRA comanda de um pedido de entrega do
   * cardapio digital. Sai em papel proprio, cortado da comanda.
   */
  courier?: CourierSlip;
  /**
   * VALORES E PAGAMENTO (balcao, retirada e entrega; a mesa nao tem). Ver
   * `ticket-charge.ts`.
   */
  charge?: TicketCharge;
}

/** Valores do pedido inteiro, na PRIMEIRA comanda dele. */
export interface TicketChargeFull {
  kind: 'FULL';
  /** Itens do pedido inteiro (todas as comandas). */
  orderItemCount: number;
  /** Itens do pedido que estao em OUTRA comanda (bar, outra praca). */
  otherTicketItems: number;
  /** Comida: soma das linhas dos itens. */
  subtotalCents: number;
  /** Linhas da conta sem item ("Taxa de entrega"). */
  extras: Array<{ label: string; cents: number }>;
  discountCents: number;
  /** "cupom BEMVINDO10", "cupom iFood". */
  discountLabel: string | null;
  /**
   * Desconto do PAINEL com motivo (10/11/2026), ja em ASCII maiusculo
   * ("CORTESIA"). Sai como `DESCONTO (CORTESIA)`; nulo = sem motivo.
   */
  discountReasonText?: string | null;
  /** Quem aprovou ajustes deste pedido (gerente), ASCII maiusculo. */
  approvedBy?: string[];
  totalCents: number;
  /** Ja pago na conta. */
  paidCents: number;
  /** O que falta cobrar (0 quando pago). */
  dueCents: number;
  status: 'PAID' | 'TO_CHARGE';
  /** Frase do pago quando ele nao veio do caixa ("Pago no app do iFood"). */
  paidLabel: string | null;
  /** Formas ja registradas na conta (`PaymentMethod`). */
  paidMethods: string[];
  /** A cobrar: a forma que o cliente escolheu, ou UNKNOWN. */
  method: 'CASH' | 'CARD' | 'PIX' | 'VOUCHER' | 'UNKNOWN' | null;
  /** Dinheiro: quanto o cliente vai dar e o troco sobre o que falta. */
  cashTenderedCents: number | null;
  cashChangeCents: number | null;
}

/** As outras comandas do pedido so dizem em qual papel estao os valores. */
export interface TicketChargeElsewhere {
  kind: 'ELSEWHERE';
  ticketCode: string;
}

export type TicketCharge = TicketChargeFull | TicketChargeElsewhere;

/** One accepted order's manually selected service items, routed to the cashier. */
export interface OrderReceiptDocumentData {
  orderId: string;
  receiptCode: string;
  orderCode: string;
  billId: string | null;
  billCode: string | null;
  table: string | null;
  registeredBy: string | null;
  origin: 'INTERNAL' | 'PUBLIC_LINK' | 'IFOOD' | 'NINETYNINE_FOOD';
  channelType: 'DINE_IN' | 'COUNTER' | 'TAKEAWAY' | 'DELIVERY';
  customerName: string | null;
  orderNotes: string | null;
  sentAt: string;
  itemCount: number;
  items: TicketDocumentItem[];
}

export type PrintLogAction =
  'document.previewed' | 'document.printed' | 'document.reprinted';
