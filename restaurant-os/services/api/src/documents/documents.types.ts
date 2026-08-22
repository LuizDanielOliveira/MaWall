export type DocumentType =
  | 'KITCHEN_TICKET'
  | 'BAR_TICKET'
  | 'CUSTOMER_PRE_BILL'
  | 'CUSTOMER_FINAL_BILL'
  | 'PAYMENT_RECEIPT'
  | 'CASH_REGISTER_SUMMARY'
  | 'DAILY_REPORT'
  | 'PURCHASE_ORDER';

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

export interface TicketDocumentItem {
  quantity: number;
  name: string;
  /** Pode ter varias linhas ('Nome\n+ opcao\nObs.: ...') — preservar o \n. */
  notes: string | null;
  modifiers: Array<{ group: string; name: string }>;
}

export interface TicketDocumentData {
  ticketCode: string;
  station: string;
  table: string;
  orderCode: string;
  attendant: string | null;
  sentAt: string;
  itemCount: number;
  items: TicketDocumentItem[];
  /**
   * Presente SO em pedido de canal (iFood). Ausente no pedido da casa: a
   * comanda de mesa continua byte a byte igual ao que sempre foi.
   */
  channel?: TicketChannelInfo;
}

export type PrintLogAction =
  'document.previewed' | 'document.printed' | 'document.reprinted';
