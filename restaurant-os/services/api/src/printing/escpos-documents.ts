import {
  formatDateTime,
  formatMoney,
  parseExplicitInstant,
} from '@restaurant-os/money-core';
import type {
  DocumentBranchInfo,
  DocumentEnvelope,
  OrderReceiptDocumentData,
  TicketChannelInfo,
  TicketCharge,
  TicketDocumentData,
} from '../documents/documents.types';
import type { NfceDanfeData } from '../fiscal/documents/fiscal-danfe.service';
import { EscPosBuilder, THERMAL_COLUMNS, wrapText } from './escpos-encoder';
import { flavorHeading } from '../documents/ticket-item-layout';
import {
  renderCourierSlip,
  renderMawallSignature,
} from './escpos-courier-slip';
import {
  isPartnerDelivery,
  partnerDeliveryLabel,
} from '../orders/channel-origin';

/**
 * M4 — renderiza os envelopes da camada de documentos (thermal-80mm) em
 * bytes ESC/POS. Comandas e contas têm layout dedicado; os demais tipos caem
 * num renderizador chave→valor legível (nunca falha por tipo novo).
 */

type TicketData = TicketDocumentData;

interface BillItem {
  quantity: number;
  name: string;
  unitPriceCents: number;
  totalCents: number;
}

interface BillData {
  billCode?: string;
  table: string;
  openedAt: string;
  closedAt?: string | null;
  items: BillItem[];
  subtotalCents: number;
  serviceFeeCents: number;
  discountCents: number;
  totalCents: number;
  paidCents?: number;
  payments?: Array<{ method: string; amountCents: number }>;
  /** Ajustes (10/11/2026), ja em ASCII maiusculo. */
  discountReasonText?: string | null;
  /** "SEM SERVICO (CORTESIA)" ou "SERVICO 5% (CLIENTE FREQUENTE)". */
  serviceText?: string | null;
  approvedBy?: string[];
}

interface PaymentReceiptData {
  table: string;
  billCode: string;
  method: string;
  amountCents: number;
  tenderedCents: number;
  changeCents: number;
  createdAt: string;
  registeredBy: string | null;
  note: string | null;
  cashRegister: string | null;
}

interface ReceiptMethodData {
  method: string;
  amountCents: number;
  grossCents?: number;
  reversedCents?: number;
}

interface ReversalSummaryData {
  count: number;
  totalCents: number;
  cashCents: number;
  electronicCents: number;
  cashFromOtherRegistersCents: number;
  items: Array<{
    method: string;
    kind: string;
    amountCents: number;
    createdAt: string;
    reason: string;
  }>;
  truncated: boolean;
}

interface CashSummaryData {
  name: string;
  registerCode: string;
  partial: boolean;
  openedAt: string | null;
  closedAt: string | null;
  openedBy: string | null;
  closedBy: string | null;
  drawer: {
    opening: number;
    cashReceived: number;
    entradas: number;
    saidas: number;
    sangrias: number;
    ajustes: number;
    expected: number;
    counted: number | null;
    difference: number | null;
  };
  totals?: {
    receivedPaymentsCents: number;
    reversedPaymentsCents: number;
    netPaymentsCents: number;
  };
  payments: ReceiptMethodData[];
  refunds?: ReversalSummaryData;
  note: string | null;
}

interface DailyReportData {
  overview: {
    period: { from: string; to: string };
    sales: {
      grossSalesCents: number;
      serviceFeeCents: number;
      discountCents: number;
      netSalesCents: number;
      billsClosed: number;
      itemsSold: number;
      averageTicketCents: number;
    };
    operations: {
      sessionsCount: number;
      averageSessionMinutes: number;
      ticketsDelivered: number;
      reservationsCount: number;
    };
    inventory: { cmvCents: number; cmvPercent: number; wasteCostCents: number };
  };
  payments: {
    grossCents?: number;
    totalCents: number;
    reversedCents: number;
    methods: ReceiptMethodData[];
    refunds?: ReversalSummaryData;
  };
  topProducts: Array<{
    name: string;
    quantitySold: number;
    revenueCents: number;
  }>;
}

function money(cents: number, branch: DocumentBranchInfo): string {
  return formatMoney(cents, branch, { whitespace: 'ascii' });
}

function clock(iso: string, branch: DocumentBranchInfo): string {
  try {
    return formatDateTime(
      parseExplicitInstant(iso),
      { locale: branch.locale, timeZone: branch.timezone },
      {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      },
    );
  } catch {
    return iso;
  }
}

function header(builder: EscPosBuilder, envelope: DocumentEnvelope): void {
  builder.init().hr('=').align('center').doubleSize(true).bold(true);
  for (const name of wrapText(printableText(envelope.branch.name), 21)) {
    builder.line(name);
  }
  builder
    .bold(false)
    .doubleSize(false)
    .align('left')
    .hr('=')
    .bar(printableText(envelope.title));
  // Comanda e via do caixa levam a hora do PEDIDO no bloco QUANDO e a da
  // impressao no rodape; os demais documentos seguem com a hora no topo.
  if (!TICKET_TYPES.has(envelope.type)) {
    builder.align('center').line(clock(envelope.issuedAt, envelope.branch));
  }
  builder.align('left').hr('-');
}

const TICKET_TYPES = new Set<string>([
  'KITCHEN_TICKET',
  'BAR_TICKET',
  'ORDER_RECEIPT',
]);

function footer(
  builder: EscPosBuilder,
  envelope: DocumentEnvelope,
  via: string | null = null,
): void {
  builder.hr('=');
  if (via) {
    builder.align('center').bold(true).line(via).bold(false);
    builder.align('left').hr('=');
  }
  if (envelope.footer.length > 0) {
    builder.align('center');
    for (const line of envelope.footer) {
      for (const wrapped of wrapText(line)) builder.line(wrapped);
    }
    builder.align('left').hr('=');
  }
  renderMawallSignature(builder);
  builder.feed(4).cut();
}

/**
 * A COMANDA RESPONDE NA ORDEM EM QUE A COZINHA PERGUNTA (06/11/2026).
 *
 * 1. PARA QUEM: mesa, retirada ou entrega, em letra grande, e o nome do
 *    cliente logo abaixo — e o que a expedicao procura para juntar a sacola.
 * 2. QUANDO: a hora do pedido e o prazo prometido; o AGENDADO ganha faixa e a
 *    hora combinada em letra grande, porque e o pedido que NAO e para agora.
 * 3. O QUE: o numero de itens no titulo e cada item com o que muda o preparo.
 *    A pizza do montador sai como UMA pizza: "MEIO A MEIO (1 pizza, 2
 *    sabores)" e as metades por extenso ("1/2 Abacaxi"), longe dos
 *    complementos — a primeira meio a meio da Caserita foi lida como duas.
 *
 * A hora da IMPRESSAO vai para o rodape: no topo ela competia com a hora do
 * pedido, e reimpressao mostrava um horario que nao era o do cliente.
 * So comandos do perfil seguro do MaWall Desktop (`EscPosProfile`): negrito,
 * alinhamento e letra dupla; a altura dupla nem chega ao papel.
 */
function renderTicket(
  builder: EscPosBuilder,
  envelope: DocumentEnvelope,
): void {
  const data = envelope.data as TicketData;
  const channel = data.channel ?? null;
  const big = (text: string) => {
    builder.align('center').doubleSize(true).bold(true);
    for (const row of wrapText(text, 21)) builder.line(row);
    builder.bold(false).doubleSize(false).align('left');
  };

  // ---- 1. PARA QUEM ------------------------------------------------------
  // O titulo identifica o atendimento e nunca chama retirada/entrega de mesa.
  // Envelope antigo sem `channelType` continua com o titulo de mesa.
  if (channel) {
    big(
      channel.displayId
        ? `${providerLabel(channel.provider)} #${printableText(channel.displayId)}`
        : printableText(providerLabel(channel.provider)),
    );
  } else if (data.channelType && data.channelType !== 'DINE_IN') {
    big(fulfillmentLabel(data.channelType).toUpperCase());
    big(printableText(data.orderCode));
  } else {
    big(`MESA ${printableText(data.table)}`);
  }
  // Pedido de canal mostra o cliente no bloco ENTREGA, com telefone.
  //
  // CLIENTE IMPOSSIVEL DE NAO VER (06/11/2026). O nome ja saia em letra
  // dupla, mas em minusculas e colado ao codigo do pedido: na primeira
  // retirada da Sabor que Vicia o dono leu o papel como "sem o nome da
  // cliente". Agora tem faixa propria, MAIUSCULAS e o telefone embaixo.
  if (data.customerName && !channel) {
    builder.bar('CLIENTE');
    const name = printableText(data.customerName).toLocaleUpperCase('pt-BR');
    if (name.length <= 42) {
      big(name);
    } else {
      builder.align('center').bold(true);
      for (const line of wrapText(name)) builder.line(line);
      builder.bold(false).align('left');
    }
    if (data.customerPhone) {
      builder
        .bold(true)
        .row('Telefone', printableText(data.customerPhone))
        .bold(false);
    }
  }

  // ---- ALTERACAO DO PEDIDO (editar pedido em Pedidos) --------------------
  // Vem ANTES do horario: e a primeira coisa que a cozinha precisa saber —
  // "isto e um acrescimo", "jogue a anterior fora", "nao faca".
  const change = data.change ?? null;
  if (change) {
    builder.hr('=');
    big(CHANGE_TITLE[change.kind]);
    builder.align('center').bold(true);
    for (const line of wrapText(changeHint(change))) builder.line(line);
    builder.bold(false).align('left');
  }
  const notice = change?.kind === 'REMOVAL' || change?.kind === 'CANCELLATION';

  // ---- 2. QUANDO ---------------------------------------------------------
  builder.hr('=');
  const scheduled =
    data.scheduledFor ??
    (channel?.schedule?.orderTiming === 'SCHEDULED'
      ? (channel.schedule.scheduledTo ?? null)
      : null);
  if (scheduled) {
    builder.bar('AGENDADO');
    const window =
      !data.scheduledFor && channel?.schedule
        ? scheduleWindow(channel.schedule, envelope.branch)
        : null;
    big(window ?? clock(scheduled, envelope.branch));
    builder
      .align('center')
      .line('Pronto na hora combinada, não antes.')
      .align('left')
      .hr('-');
  }
  builder.row('Pedido feito', clock(data.sentAt, envelope.branch));
  if (data.promisedBy && !scheduled) {
    builder
      .bold(true)
      .row('Prazo do cliente', clock(data.promisedBy, envelope.branch))
      .bold(false);
  }

  // ---- de onde veio (menor) -----------------------------------------------
  builder.hr('-');
  builder.row(
    `Praça: ${printableText(data.station)}`.slice(0, 30),
    printableText(data.ticketCode),
  );
  if (channel || (data.channelType && data.channelType !== 'DINE_IN')) {
    // O codigo ja esta grande no topo; aqui fica a origem.
  } else {
    builder.row('Pedido', printableText(data.orderCode));
  }
  if (data.origin) builder.line(`Origem: ${originLabel(data.origin)}`);
  if (data.billCode) builder.line(`Comanda: ${printableText(data.billCode)}`);
  if (data.attendant) {
    for (const line of wrapText(
      `Registrado por: ${printableText(data.attendant)}`,
    )) {
      builder.line(line);
    }
  }

  if (data.orderNotes) {
    builder.hr('=').bar('OBSERVAÇÕES DO PEDIDO');
    builder.bold(true);
    for (const note of printableText(data.orderNotes).split(/\r?\n/)) {
      for (const line of wrapText(note)) builder.line(line);
    }
    builder.bold(false);
  }

  // ---- 3. O QUE ------------------------------------------------------------
  builder
    .hr('=')
    .bar(
      notice
        ? `${data.itemCount} ${data.itemCount === 1 ? 'ITEM SAIU' : 'ITENS SAÍRAM'}: NÃO FAZER`
        : `${data.itemCount} ${data.itemCount === 1 ? 'ITEM' : 'ITENS'}`,
    );
  // Balcao, retirada e entrega mostram o valor de cada linha; a mesa nao. O
  // AVISO de alteracao lista o que SAIU: sem preco ao lado do "nao faca".
  const priced = Boolean(data.charge) && !notice;
  data.items.forEach((item, index) => {
    if (index > 0) builder.hr('.');
    builder.bold(true);
    const itemPrice =
      priced && typeof item.totalCents === 'number'
        ? money(item.totalCents, envelope.branch)
        : null;
    priceRow(
      builder,
      `${item.quantity}x ${printableText(item.name)}`,
      itemPrice,
      `${item.quantity}x `.length,
    );
    builder.bold(false);
    const flavors = item.flavors ?? [];
    if (flavors.length === 1) {
      // Um sabor so: uma linha, "INTEIRA: Calabresa".
      builder.bold(true);
      for (const line of wrapText(
        `   INTEIRA: ${printableText(flavors[0].name)}`,
      )) {
        builder.line(line);
      }
      builder.bold(false);
    } else if (flavors.length > 1) {
      builder.bold(true);
      for (const line of wrapText(
        `   ${flavorHeading(flavors, item.quantity)}`,
      )) {
        builder.line(line);
      }
      for (const flavor of flavors) {
        for (const line of wrapText(
          `     ${flavor.portion} ${printableText(flavor.name)}`,
        )) {
          builder.line(line);
        }
      }
      builder.bold(false);
    }
    for (const modifier of item.modifiers) {
      // O adicional de borda e massa ao lado do complemento: "+R$ 8,00".
      priceRow(
        builder,
        `  + ${printableText(modifier.group)}: ${printableText(modifier.name)}`,
        priced && modifier.priceCents
          ? `+${money(modifier.priceCents, envelope.branch)}`
          : null,
        4,
      );
    }
    if (item.notes) {
      // Nota MULTILINHA ('Nome\n+ opcao\n- Sem x\nObs.: y'): cada linha do
      // cliente vira linha no papel. Achatar tudo numa so escondia o "sem
      // cebola" no meio do nome do complemento.
      //
      // `printableText` ANTES de partir em linhas (S-26): a observacao e texto
      // de quem pediu — do garcom no PDV, do cliente no link — e o encoder
      // repassa qualquer byte < 0x80 como esta. Sem este filtro, um ESC ou GS
      // dentro de "sem cebola" viraria corte de papel ou gaveta aberta. O `\n`
      // sobrevive porque e a quebra de linha que este bloco preserva de
      // proposito.
      const [first, ...others] = printableText(item.notes).split(/\r?\n/);
      builder.bold(true);
      for (const line of wrapText(`  Obs: ${first}`)) builder.line(line);
      for (const extra of others) {
        for (const line of wrapText(`  ${extra}`)) builder.line(line);
      }
      builder.bold(false);
    }
  });

  // Com o bloco de valores, a contagem ja esta no titulo e no subtotal.
  if (data.charge) {
    renderTicketCharge(builder, data.charge, envelope.branch);
  } else {
    builder
      .hr('=')
      .bold(true)
      .row(
        notice ? 'Itens retirados' : 'Total de itens',
        String(data.itemCount),
      )
      .bold(false);
  }
  if (channel) renderTicketChannel(builder, channel, envelope.branch);
  builder.hr('-').row('Impresso em', clock(envelope.issuedAt, envelope.branch));
}

const CHANGE_TITLE: Record<NonNullable<TicketData['change']>['kind'], string> =
  {
    ADDITION: 'ACRÉSCIMO',
    REPLACEMENT: 'PEDIDO ALTERADO',
    REMOVAL: 'RETIRAR',
    CANCELLATION: 'CANCELADO',
  };

/** Titulo e frase da alteracao: a termica e o papel do navegador dizem o mesmo. */
export function changeWords(change: NonNullable<TicketData['change']>): {
  title: string;
  hint: string;
} {
  return { title: CHANGE_TITLE[change.kind], hint: changeHint(change) };
}

function changeHint(change: NonNullable<TicketData['change']>): string {
  switch (change.kind) {
    case 'ADDITION':
      return 'Faça só estes itens. O resto segue na comanda anterior.';
    case 'REPLACEMENT':
      return change.replaces
        ? `Substitui a comanda ${printableText(change.replaces)}: jogue a anterior fora e faça só esta.`
        : 'Substitui a comanda anterior: jogue fora e faça só esta.';
    case 'REMOVAL':
      return 'NÃO faça os itens abaixo. O resto continua valendo.';
    case 'CANCELLATION':
      return 'Comanda cancelada: NÃO faça os itens abaixo.';
  }
}

/**
 * Texto a esquerda e o valor a direita na primeira linha. O que nao cabe
 * continua nas linhas de baixo, recuado `hang` colunas: "1x Pizza ... R$ 70,00"
 * e, embaixo, "   pedacos)" alinhado ao nome, nunca colado na margem.
 */
function priceRow(
  builder: EscPosBuilder,
  text: string,
  price: string | null,
  hang: number,
) {
  if (!price) {
    for (const line of wrapText(text)) builder.line(line);
    return;
  }
  const [first] = wrapText(text, THERMAL_COLUMNS - price.length - 1);
  builder.row(first, price);
  const rest = text.trimStart().slice(first.trimStart().length).trim();
  if (rest) {
    for (const line of wrapText(`${' '.repeat(hang)}${rest}`)) {
      builder.line(line);
    }
  }
}

/** Linha em letra dupla (21 colunas): rotulo a esquerda, valor a direita. */
function wideRow(builder: EscPosBuilder, label: string, value: string) {
  const width = THERMAL_COLUMNS / 2;
  const gap = Math.max(1, width - label.length - value.length);
  builder
    .doubleSize(true)
    .bold(true)
    .line(`${label}${' '.repeat(gap)}${value}`)
    .bold(false)
    .doubleSize(false);
}

/** Uma frase grande e centralizada (letra dupla, 21 colunas). */
function wideCentered(builder: EscPosBuilder, text: string) {
  builder.align('center').doubleSize(true).bold(true);
  for (const line of wrapText(text, THERMAL_COLUMNS / 2)) builder.line(line);
  builder.bold(false).doubleSize(false);
}

/**
 * VALORES E PAGAMENTO da comanda de balcao, retirada e entrega (06/11/2026).
 * O pedido inteiro, na primeira comanda dele: subtotal, taxa, desconto, o
 * TOTAL em letra dupla e, por fim, a decisao de quem entrega a sacola —
 * PAGO (nao cobrar) ou COBRAR o que falta, com a forma e o troco.
 */
function renderTicketCharge(
  builder: EscPosBuilder,
  charge: TicketCharge,
  branch: DocumentBranchInfo,
): void {
  builder.hr('=');
  if (charge.kind === 'ELSEWHERE') {
    builder.align('center').bold(true);
    for (const line of wrapText(
      `Valores e pagamento na comanda ${printableText(charge.ticketCode)}`,
    )) {
      builder.line(line);
    }
    builder.bold(false).align('left');
    return;
  }

  builder.bar('VALORES E PAGAMENTO');
  const count = charge.orderItemCount;
  builder.row(
    `Subtotal (${count} ${count === 1 ? 'item' : 'itens'})`,
    money(charge.subtotalCents, branch),
  );
  if (charge.otherTicketItems > 0) {
    const other = charge.otherTicketItems;
    builder.line(
      `  inclui ${other} ${other === 1 ? 'item' : 'itens'} de outra comanda`,
    );
  }
  for (const extra of charge.extras) {
    builder.row(printableText(extra.label), money(extra.cents, branch));
  }
  if (charge.discountCents > 0) {
    builder.row(
      charge.discountReasonText
        ? `DESCONTO (${printableText(charge.discountReasonText)})`
        : charge.discountLabel
          ? `Desconto (${printableText(charge.discountLabel)})`
          : 'Desconto',
      `-${money(charge.discountCents, branch)}`,
    );
  }
  builder.hr('-');
  wideRow(builder, 'TOTAL', money(charge.totalCents, branch));
  builder.hr('-');
  for (const name of charge.approvedBy ?? []) {
    builder.line(`APROVADO ${printableText(name)}`);
  }

  if (charge.status === 'PAID') {
    wideCentered(builder, 'PAGO');
    builder.bold(true).line('NÃO COBRAR NADA DO CLIENTE').bold(false);
    const how =
      charge.paidLabel ??
      (charge.paidMethods.length > 0
        ? `Pago na loja: ${charge.paidMethods.map(paymentMethodLabel).join(' + ')}`
        : null);
    if (how) for (const line of wrapText(how)) builder.line(line);
    builder.align('left');
    return;
  }

  if (charge.paidCents > 0) {
    builder.row('Já pago', money(charge.paidCents, branch));
  }
  wideCentered(builder, `COBRAR ${money(charge.dueCents, branch)}`);
  builder.align('left');
  builder.row('Forma de pagamento', chargeMethodLabel(charge.method));
  if (charge.method === 'CASH') {
    if (charge.cashTenderedCents && charge.cashChangeCents) {
      builder.row('Cliente paga com', money(charge.cashTenderedCents, branch));
      builder
        .bold(true)
        .row('LEVAR TROCO DE', money(charge.cashChangeCents, branch))
        .bold(false);
    } else {
      builder.bold(true).line('Sem troco: valor exato.').bold(false);
    }
  }
}

function chargeMethodLabel(
  method: Extract<TicketCharge, { kind: 'FULL' }>['method'],
): string {
  switch (method) {
    case 'CASH':
      return 'Dinheiro';
    case 'CARD':
      return 'Cartão na maquininha';
    case 'PIX':
      return 'Pix na hora (QR da loja)';
    case 'VOUCHER':
      return 'Vale-refeição';
    default:
      return 'Confirmar com o cliente';
  }
}

function fulfillmentLabel(
  channel: NonNullable<TicketData['channelType']>,
): string {
  return {
    DINE_IN: 'Mesa',
    COUNTER: 'Balcão',
    TAKEAWAY: 'Retirada',
    DELIVERY: 'Entrega',
  }[channel];
}

function renderOrderReceipt(
  builder: EscPosBuilder,
  envelope: DocumentEnvelope,
): void {
  const data = envelope.data as OrderReceiptDocumentData;
  const ticket: TicketDocumentData = {
    ticketCode: data.receiptCode,
    station: 'Caixa',
    table: data.table ?? 'Sem mesa',
    orderCode: data.orderCode,
    attendant: data.registeredBy,
    origin: data.origin,
    channelType: data.channelType,
    billCode: data.billCode,
    customerName: data.customerName,
    orderNotes: data.orderNotes,
    sentAt: data.sentAt,
    itemCount: data.itemCount,
    items: data.items,
  };
  renderTicket(builder, { ...envelope, data: ticket });
}

function originLabel(origin: NonNullable<TicketData['origin']>): string {
  return {
    INTERNAL: 'Equipe da loja',
    PUBLIC_LINK: 'Cardápio digital',
    IFOOD: 'iFood',
    NINETYNINE_FOOD: '99Food',
  }[origin];
}

function providerLabel(provider: string): string {
  if (provider === 'IFOOD') return 'IFOOD';
  // O nome do enum (`NINETYNINE_FOOD`) nao e o que o operador le no papel.
  if (provider === 'NINETYNINE_FOOD') return '99FOOD';
  return provider.toUpperCase();
}

function paymentMethodLabel(method: string | null): string {
  switch ((method ?? '').toUpperCase()) {
    case 'CREDIT':
      return 'Crédito';
    case 'DEBIT':
      return 'Débito';
    case 'CASH':
      return 'Dinheiro';
    case 'PIX':
      return 'Pix';
    case 'CREDIT_MACHINE':
      return 'Crédito na maquininha';
    case 'DEBIT_MACHINE':
      return 'Débito na maquininha';
    case 'PIX_EXTERNAL':
      return 'Pix externo';
    case 'PIX_ONLINE':
      return 'Pix online';
    case 'CARD_ONLINE':
      return 'Cartão online';
    case 'CARD_TERMINAL_CREDIT':
      return 'Crédito na maquininha do sistema';
    case 'CARD_TERMINAL_DEBIT':
      return 'Débito na maquininha do sistema';
    case 'CHANNEL_PREPAID':
      return 'Pré-pago no marketplace';
    case 'VOUCHER':
      return 'Voucher';
    case 'COURTESY':
      return 'Cortesia';
    case 'PENDING':
      return 'Pendente';
    case 'MEAL_VOUCHER':
      return 'Vale-refeição';
    case 'FOOD_VOUCHER':
      return 'Vale-alimentação';
    default:
      return method ?? 'Pagamento';
  }
}

/** Janela do agendado: "21/08 19:00-19:30" (fim so quando o espelho tem). */
function scheduleWindow(
  schedule: NonNullable<TicketChannelInfo['schedule']>,
  branch: DocumentBranchInfo,
): string | null {
  if (!schedule.scheduledTo) return null;
  const start = clock(schedule.scheduledTo, branch);
  if (!schedule.scheduledToEnd) return start;
  // Mesmo dia: so a hora do fim (a data ja esta no inicio).
  const end = clock(schedule.scheduledToEnd, branch);
  const endTime = end.slice(-5);
  return `${start}-${endTime}`;
}

/**
 * Bloco ENTREGA da comanda de canal. Tudo que a homologacao confere no papel
 * — e o que o entregador precisa ler sem abrir tela nenhuma. As observacoes
 * da entrega fecham o bloco em secao propria e em negrito: e a linha que
 * evita campainha tocada as 23h e sacola deixada no portao errado.
 */
function renderTicketChannel(
  builder: EscPosBuilder,
  channel: TicketChannelInfo,
  branch: DocumentBranchInfo,
): void {
  builder.hr('=').bar('ENTREGA');

  if (channel.displayId) {
    builder.row(`${providerLabel(channel.provider)} #`, channel.displayId);
  }
  // Numero longo do pedido no parceiro (hoje so a 99Food o envia): e por ele
  // que o suporte dela localiza o pedido, e ela exige que saia no recibo.
  if (channel.partnerOrderId) {
    builder.row('Pedido no.', printableText(channel.partnerOrderId));
  }
  // Texto de quem pediu (nome, endereco, observacoes) passa por
  // `printableText` antes do papel (S-26): o encoder nao filtra bytes de
  // controle, e este bloco imprime o que o cliente digitou no app do parceiro.
  if (channel.customerName) {
    for (const line of wrapText(
      `Cliente: ${printableText(channel.customerName)}`,
    )) {
      builder.line(line);
    }
  }
  if (channel.customerPhone) builder.row('Telefone', channel.customerPhone);
  if (channel.localizer) {
    // O ENTREGADOR digita este numero no 0800 do parceiro para falar com o
    // cliente (telefone intermediado). Nao e codigo que o cliente apresenta.
    builder.bold(true).row('Localizador', channel.localizer).bold(false);
    for (const line of wrapText(
      '  (digitar no 0800 do iFood p/ falar c/ cliente)',
    )) {
      builder.line(line);
    }
  }
  if (channel.pickupCode) {
    builder.bold(true).row('Cod. coleta', channel.pickupCode).bold(false);
  }
  if (channel.deliveredBy) {
    builder.row(
      'Quem entrega',
      isPartnerDelivery(channel.deliveredBy)
        ? `Entregador ${partnerDeliveryLabel(channel.deliveredBy)}`
        : 'Entrega propria',
    );
  }

  if (channel.address) {
    const line = printableText(channel.address.line);
    const complement = printableText(channel.address.complement);
    const neighborhood = printableText(channel.address.neighborhood);
    const reference = printableText(channel.address.reference);
    if (line) for (const row of wrapText(`End.: ${line}`)) builder.line(row);
    if (complement) {
      for (const row of wrapText(`Compl.: ${complement}`)) builder.line(row);
    }
    if (neighborhood) {
      for (const row of wrapText(`Bairro: ${neighborhood}`)) builder.line(row);
    }
    if (reference) {
      for (const row of wrapText(`Ref.: ${reference}`)) builder.line(row);
    }
  }

  if (channel.schedule?.orderTiming === 'SCHEDULED') {
    const window = scheduleWindow(channel.schedule, branch);
    builder
      .bold(true)
      .row('AGENDADO', window ?? '')
      .bold(false);
    if (channel.schedule.preparationStartAt) {
      builder.row(
        'Iniciar preparo',
        clock(channel.schedule.preparationStartAt, branch),
      );
    }
  }

  for (const method of channel.payment) {
    const label = [method.brand, paymentMethodLabel(method.method)]
      .filter(Boolean)
      .join(' ');
    const state =
      method.prepaid === true
        ? 'Pago no app'
        : method.prepaid === false
          ? 'Cobrar na entrega'
          : '';
    builder.row(`Pgto: ${label}`, state);
    if (method.changeForCents !== null) {
      builder
        .bold(true)
        .row('TROCO PARA', money(method.changeForCents, branch))
        .bold(false);
    }
  }
  for (const benefit of channel.benefits) {
    const sponsor =
      benefit.sponsor === 'IFOOD'
        ? 'Cupom iFood'
        : benefit.sponsor === 'MERCHANT'
          ? 'Cupom da loja'
          : `Cupom ${benefit.sponsor ?? ''}`.trim();
    builder.row(
      benefit.description ? `${sponsor} (${benefit.description})` : sponsor,
      `-${money(benefit.valueCents, branch)}`,
    );
  }
  if (channel.customerDocument) {
    builder.row('CPF/CNPJ na nota', channel.customerDocument);
  }

  if (channel.deliveryObservations) {
    builder.hr('=').bar('OBS. DA ENTREGA:').bold(true).doubleHeight(true);
    for (const line of wrapText(printableText(channel.deliveryObservations))) {
      builder.line(line);
    }
    builder.doubleHeight(false).bold(false);
  }
  // Observacao do PEDIDO (extraInfo): e a que a COZINHA precisa ler no papel.
  if (channel.orderObservations) {
    builder.hr('=').bar('OBS. DO PEDIDO:').bold(true).doubleHeight(true);
    for (const line of wrapText(printableText(channel.orderObservations))) {
      builder.line(line);
    }
    builder.doubleHeight(false).bold(false);
  }
}

function renderBill(builder: EscPosBuilder, envelope: DocumentEnvelope): void {
  const data = envelope.data as BillData;
  builder.row(`Mesa/canal: ${data.table}`, '');
  if (data.billCode) builder.row('Conta', data.billCode);
  builder.row('Abertura', clock(data.openedAt, envelope.branch)).hr();

  for (const item of data.items) {
    const total = money(item.totalCents, envelope.branch);
    for (const [index, line] of wrapText(
      `${item.quantity}x ${item.name}`,
      THERMAL_COLUMNS - total.length - 1,
    ).entries()) {
      if (index === 0) builder.row(line, total);
      else builder.line(line);
    }
  }

  builder.hr().row('Subtotal', money(data.subtotalCents, envelope.branch));
  if (data.serviceFeeCents > 0) {
    builder.row(
      data.serviceText ? printableText(data.serviceText) : 'Serviço',
      money(data.serviceFeeCents, envelope.branch),
    );
  } else if (data.serviceText) {
    builder.line(printableText(data.serviceText));
  }
  if (data.discountCents > 0) {
    builder.row(
      data.discountReasonText
        ? `DESCONTO (${printableText(data.discountReasonText)})`
        : 'Desconto',
      `-${money(data.discountCents, envelope.branch)}`,
    );
  }
  builder
    .hr('=')
    .bold(true)
    .doubleHeight(true)
    .row('TOTAL', money(data.totalCents, envelope.branch))
    .doubleHeight(false)
    .bold(false)
    .hr('=');

  for (const name of data.approvedBy ?? []) {
    builder.line(`APROVADO ${printableText(name)}`);
  }

  if (data.payments && data.payments.length > 0) {
    builder.hr();
    for (const payment of data.payments) {
      builder.row(payment.method, money(payment.amountCents, envelope.branch));
    }
  }
}

/** Valores deste recibo vêm do pagamento persistido, sem recalcular pela conta. */
function renderPaymentReceipt(
  builder: EscPosBuilder,
  envelope: DocumentEnvelope,
): void {
  const data = envelope.data as PaymentReceiptData;
  builder
    .row('Mesa/canal', data.table)
    .row('Conta', data.billCode)
    .row('Forma', paymentMethodLabel(data.method))
    .hr()
    .bold(true)
    .row('Valor recebido', money(data.amountCents, envelope.branch))
    .bold(false);

  if (data.changeCents > 0) {
    builder
      .row('Valor entregue', money(data.tenderedCents, envelope.branch))
      .row('Troco', money(data.changeCents, envelope.branch));
  }

  builder.hr().row('Registrado em', clock(data.createdAt, envelope.branch));
  const details: Array<[string, string | null]> = [
    ['Registrado por', data.registeredBy],
    ['Caixa', data.cashRegister],
    ['Observação', data.note],
  ];
  for (const [label, value] of details) {
    if (!value) continue;
    builder.bold(true).line(label).bold(false);
    for (const line of wrapText(value)) builder.line(line);
  }
}

/** Printed reports consume canonical cents; missing data is never a zero. */
function amount(cents: number | null | undefined, branch: DocumentBranchInfo) {
  return typeof cents === 'number' && Number.isSafeInteger(cents)
    ? money(cents, branch)
    : '--';
}

/**
 * TEXTO DE GENTE VIRA TEXTO, NUNCA COMANDO DE IMPRESSORA (S-26).
 *
 * `encodeCp860` repassa todo byte abaixo de 0x80 como esta — e ESC (0x1B) e GS
 * (0x1D) sao exatamente os prefixos de "cortar papel", "abrir gaveta" e
 * "trocar fonte". Uma observacao de item, um nome de cliente ou um endereco
 * digitado no app do parceiro chegam aqui como texto livre, e ate esta funcao
 * existir so os relatorios (`reportText`) os filtravam: a comanda de cozinha
 * imprimia a nota do item crua. Todo texto que nao nasce neste arquivo passa
 * por aqui antes de `wrapText`/`builder.line`.
 *
 * C0 inteiro menos o `\n` (quebra de linha que a comanda preserva de
 * proposito), mais DEL (0x7F) e C1 (0x80-0x9F, que o CP860 remapearia para
 * acentos de forma imprevisivel). O `\r` cai fora junto: `split(/\r?\n/)`
 * continua funcionando porque o `\n` sobrevive.
 *
 * A limpeza da ENTRADA (`public-store/sanitize.ts`) continua sendo a primeira
 * barreira; esta e a rede embaixo, para o dia em que um caminho novo gravar
 * `OrderItem.notes` sem passar por ela.
 */
export function printableText(text: string | null | undefined): string {
  if (!text) return '';
  return [...text]
    .map((char) => {
      const code = char.codePointAt(0) ?? 0;
      const controle =
        (code < 32 && code !== 10) || (code >= 127 && code <= 159);
      return controle ? ' ' : char;
    })
    .join('');
}

function reportText(builder: EscPosBuilder, text: string) {
  // Notes and reversal reasons are user text, never printer control commands.
  for (const line of wrapText(printableText(text))) builder.line(line);
}

function reportSection(builder: EscPosBuilder, title: string) {
  builder.hr('-').bar(title);
}

function renderReceiptMethods(
  builder: EscPosBuilder,
  methods: ReceiptMethodData[],
  branch: DocumentBranchInfo,
) {
  const received = methods.filter((item) => item.method !== 'PENDING');
  if (received.length === 0) return;
  reportSection(builder, 'POR FORMA DE PAGAMENTO');
  for (const method of received) {
    builder.bold(true);
    reportText(builder, paymentMethodLabel(method.method));
    builder
      .bold(false)
      .row('Recebido bruto', amount(method.grossCents, branch))
      .row('Estornos confirmados', amount(method.reversedCents, branch))
      .row('Recebido após estornos', amount(method.amountCents, branch));
  }
}

function renderReversalSummary(
  builder: EscPosBuilder,
  refunds: ReversalSummaryData | undefined,
  branch: DocumentBranchInfo,
  registerBasis: boolean,
) {
  if (!refunds) return;
  reportSection(builder, 'ESTORNOS NO PERÍODO');
  reportText(
    builder,
    registerBasis
      ? 'Pela data do estorno, inclusive de pagamentos de outros caixas. Não desconte este total novamente dos recebimentos acima.'
      : 'Pela data do estorno. Estes valores já estão descontados dos recebimentos líquidos.',
  );
  builder
    .row(
      `${refunds.count} estorno(s) confirmado(s)`,
      amount(refunds.totalCents, branch),
    )
    .row('Pix, cartão e outros meios', amount(refunds.electronicCents, branch))
    .row('Devoluções em dinheiro', amount(refunds.cashCents, branch));
  if (registerBasis && refunds.cashFromOtherRegistersCents > 0) {
    reportText(
      builder,
      `${amount(refunds.cashFromOtherRegistersCents, branch)} em devoluções de pagamentos de outro caixa ou sem caixa. Confira a origem do dinheiro: não há saída automática nesta gaveta.`,
    );
  }
  const visible = refunds.items.slice(0, 10);
  for (const refund of visible) {
    builder.hr('.');
    reportText(
      builder,
      `${refund.kind === 'VOID' ? 'Anulação' : 'Devolução'} - ${paymentMethodLabel(refund.method)}`,
    );
    builder.row(
      clock(refund.createdAt, branch),
      amount(refund.amountCents, branch),
    );
    if (refund.reason) reportText(builder, refund.reason);
  }
  if (refunds.truncated || visible.length < refunds.count) {
    reportText(
      builder,
      `Exibindo ${visible.length} de ${refunds.count} estornos. Os totais incluem todos os registros do período.`,
    );
  }
}

function renderCashSummary(builder: EscPosBuilder, envelope: DocumentEnvelope) {
  const data = envelope.data as CashSummaryData | null;
  // Older persisted envelopes may have a different schema; preserve their fallback.
  if (!data?.drawer || !Array.isArray(data.payments)) {
    renderGeneric(builder, envelope);
    return;
  }
  const branch = envelope.branch;
  reportText(builder, `${data.name} - ${data.registerCode}`);
  if (data.openedAt) builder.row('Aberto em', clock(data.openedAt, branch));
  if (data.openedBy) reportText(builder, `Aberto por: ${data.openedBy}`);
  if (data.closedAt) builder.row('Fechado em', clock(data.closedAt, branch));
  if (data.closedBy) reportText(builder, `Fechado por: ${data.closedBy}`);
  if (data.partial) reportText(builder, 'Resumo parcial: caixa ainda aberto.');
  reportSection(builder, 'DINHEIRO FÍSICO DA GAVETA');
  if (!data.partial)
    reportText(
      builder,
      'Gaveta consolidada no fechamento. Estornos posteriores aparecem nos recebimentos sem reescrever a contagem encerrada.',
    );
  const drawer = data.drawer;
  builder
    .row('Abertura', amount(drawer.opening, branch))
    .row('Dinheiro após estornos', amount(drawer.cashReceived, branch))
    .row('Entradas', amount(drawer.entradas, branch))
    .row('Saídas', amount(drawer.saidas, branch))
    .row('Sangrias', amount(drawer.sangrias, branch))
    .row('Ajustes líquidos', amount(drawer.ajustes, branch))
    .bold(true)
    .row('Esperado na gaveta', amount(drawer.expected, branch))
    .bold(false)
    .row('Contado na gaveta', amount(drawer.counted, branch))
    .row('Diferença da gaveta', amount(drawer.difference, branch));
  reportSection(builder, 'RECEBIMENTOS DESTE CAIXA');
  reportText(
    builder,
    'Pagamentos vinculados a este caixa, com seus estornos confirmados. Não é o saldo da gaveta.',
  );
  builder
    .row('Recebido bruto', amount(data.totals?.receivedPaymentsCents, branch))
    .row(
      'Estornos confirmados',
      amount(data.totals?.reversedPaymentsCents, branch),
    )
    .bold(true)
    .row(
      'Recebido após estornos',
      amount(data.totals?.netPaymentsCents, branch),
    )
    .bold(false);
  if (!data.totals)
    reportText(
      builder,
      'Detalhamento de estornos indisponível nesta consulta.',
    );
  renderReceiptMethods(builder, data.payments, branch);
  reportText(
    builder,
    'Estornos de Pix e cartão não retiram dinheiro físico da gaveta.',
  );
  renderReversalSummary(builder, data.refunds, branch, true);
  if (data.note) reportText(builder, `Observação: ${data.note}`);
}

function renderDailyReport(builder: EscPosBuilder, envelope: DocumentEnvelope) {
  const data = envelope.data as DailyReportData | null;
  if (!data?.overview?.sales || !Array.isArray(data.payments?.methods)) {
    renderGeneric(builder, envelope);
    return;
  }
  const branch = envelope.branch;
  const { sales, period, operations, inventory } = data.overview;
  if (period) {
    builder
      .row('De', clock(period.from, branch))
      .row('Até', clock(period.to, branch));
  }
  reportSection(builder, 'VENDAS');
  builder
    .row('Vendas brutas', amount(sales.grossSalesCents, branch))
    .row('Taxa de serviço', amount(sales.serviceFeeCents, branch))
    .row('Descontos', amount(sales.discountCents, branch))
    .row('Vendas líquidas', amount(sales.netSalesCents, branch))
    .row('Contas fechadas', String(sales.billsClosed))
    .row('Itens vendidos', String(sales.itemsSold))
    .row('Ticket médio', amount(sales.averageTicketCents, branch));
  reportSection(builder, 'RECEBIMENTOS');
  reportText(
    builder,
    'Recebimentos pela data do pagamento; estornos pela data da devolução ou anulação. O líquido pode ser negativo.',
  );
  builder
    .row('Recebido bruto', amount(data.payments.grossCents, branch))
    .row('Estornos confirmados', amount(data.payments.reversedCents, branch))
    .bold(true)
    .row('Recebido após estornos', amount(data.payments.totalCents, branch))
    .bold(false);
  renderReceiptMethods(builder, data.payments.methods, branch);
  renderReversalSummary(builder, data.payments.refunds, branch, false);
  if (data.topProducts?.length) {
    reportSection(builder, 'PRODUTOS MAIS VENDIDOS');
    for (const product of data.topProducts) {
      reportText(builder, `${product.quantitySold}x ${product.name}`);
      builder.row('Receita', amount(product.revenueCents, branch));
    }
  }
  if (operations) {
    reportSection(builder, 'OPERAÇÃO');
    builder
      .row('Sessões atendidas', String(operations.sessionsCount))
      .row('Tempo médio de mesa', `${operations.averageSessionMinutes} min`)
      .row('Comandas entregues', String(operations.ticketsDelivered))
      .row('Reservas', String(operations.reservationsCount));
  }
  if (inventory) {
    builder
      .row('CMV', amount(inventory.cmvCents, branch))
      .row('CMV sobre vendas', `${inventory.cmvPercent}%`)
      .row('Perdas', amount(inventory.wasteCostCents, branch));
  }
}

function renderGeneric(
  builder: EscPosBuilder,
  envelope: DocumentEnvelope,
): void {
  const data = envelope.data as Record<string, unknown>;
  for (const [key, value] of Object.entries(data)) {
    if (value === null || value === undefined) continue;
    if (Array.isArray(value)) {
      builder.bold(true).line(key).bold(false);
      for (const entry of value.slice(0, 40)) {
        for (const line of wrapText(`  ${summarize(entry)}`)) {
          builder.line(line);
        }
      }
      continue;
    }
    if (typeof value === 'object') {
      builder.row(key, '');
      for (const line of wrapText(`  ${summarize(value)}`)) builder.line(line);
      continue;
    }
    builder.row(key, scalarText(value).slice(0, 24));
  }
}

function scalarText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    typeof value === 'bigint'
  ) {
    return `${value}`;
  }
  return '';
}

function summarize(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'object') return scalarText(value);
  return Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== null && typeof entry !== 'object')
    .map(([key, entry]) => `${key}=${scalarText(entry)}`)
    .join(' ');
}

/**
 * O DANFE NFC-e no leiaute do Manual do DANFE NFC-e, em 42 colunas: o
 * emitente no topo (e nao a filial), as divisoes na ordem do manual, o QR
 * nativo da termica e os avisos de homologacao e contingencia. O QR so sai
 * quando a nota traz o endereco; sem ele, a chave e a consulta continuam.
 */
function renderNfceDanfe(
  builder: EscPosBuilder,
  envelope: DocumentEnvelope,
): void {
  const data = envelope.data as NfceDanfeData;
  const brl = (cents: number) => money(cents, envelope.branch);
  // O DANFE leva a data com o ano (e os segundos), nao o relogio curto.
  const fullClock = (iso: string) => {
    try {
      return formatDateTime(
        parseExplicitInstant(iso),
        { locale: envelope.branch.locale, timeZone: envelope.branch.timezone },
        {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        },
      );
    } catch {
      return iso;
    }
  };
  const center = (text: string, bold = false) => {
    builder.align('center').bold(bold);
    for (const line of wrapText(printableText(text))) builder.line(line);
    builder.bold(false).align('left');
  };

  builder.init();
  center(data.emitter.legalName, true);
  center(
    `CNPJ: ${data.emitter.cnpj}${data.emitter.stateRegistration ? `  IE: ${data.emitter.stateRegistration}` : ''}`,
  );
  if (data.emitter.address) center(data.emitter.address);
  if (data.emitter.city) center(data.emitter.city);
  builder.hr();
  center(
    'DANFE NFC-e - Documento Auxiliar da Nota Fiscal de Consumidor Eletrônica',
    true,
  );
  if (data.environment === 'HOMOLOGACAO') {
    builder.hr();
    center('EMITIDA EM AMBIENTE DE HOMOLOGAÇÃO - SEM VALOR FISCAL', true);
  }
  if (data.contingency) {
    builder.hr();
    center('EMITIDA EM CONTINGÊNCIA', true);
    center('Pendente de autorização');
  }
  builder.hr();

  builder.line('Código  Descrição');
  builder.row('Qtde UN x Vl.Unit', 'Vl.Total');
  builder.hr();
  for (const item of data.items) {
    for (const line of wrapText(
      printableText(`${item.code} ${item.description}`),
    )) {
      builder.line(line);
    }
    builder.row(
      `  ${item.quantity} ${item.unit} x ${brl(item.unitPriceCents)}`,
      brl(item.totalCents),
    );
  }
  builder.hr();
  builder.row('Qtde. total de itens', String(data.itemCount));
  builder.row('Valor total', brl(data.grossCents));
  if (data.discountCents > 0) {
    builder.row('Desconto', `-${brl(data.discountCents)}`);
  }
  if (data.otherCents > 0) {
    builder.row('Acréscimos', brl(data.otherCents));
  }
  builder.bold(true).row('Valor a pagar', brl(data.totalCents)).bold(false);
  builder.row('FORMA PAGAMENTO', 'VALOR PAGO');
  for (const payment of data.payments) {
    builder.row(printableText(payment.label), brl(payment.amountCents));
  }
  if (data.changeCents > 0) builder.row('Troco', brl(data.changeCents));
  builder.hr();

  if (data.approximateTaxesCents !== null) {
    center(
      `Tributos totais incidentes (Lei Federal 12.741/2012): ${brl(data.approximateTaxesCents)}`,
    );
    builder.hr();
  }

  if (data.consultUrl) {
    center('Consulte pela Chave de Acesso em', true);
    center(data.consultUrl);
  } else {
    center('Consulte pela Chave de Acesso no portal da SEFAZ', true);
  }
  center(data.accessKeyGroups);
  builder.hr();

  center(
    data.consumer
      ? `CONSUMIDOR ${data.consumer.kind}: ${data.consumer.value}`
      : 'CONSUMIDOR NÃO IDENTIFICADO',
    true,
  );
  builder.hr();

  center(
    `NFC-e nº ${data.number ?? '-'}  Série ${data.series ?? '-'}  ${fullClock(data.issuedAt)}`,
    true,
  );
  if (data.protocol) {
    center(`Protocolo de autorização: ${data.protocol}`);
    if (data.authorizedAt) {
      center(`Data de autorização: ${fullClock(data.authorizedAt)}`);
    }
  }
  if (data.qrCodeUrl && /^[\x20-\x7e]+$/u.test(data.qrCodeUrl)) {
    builder.feed(1).qr(data.qrCodeUrl).align('left');
  }
  builder.feed(4).cut();
}

/**
 * VIAS DE UMA IMPRESSAO (07/11/2026). So a comanda (cozinha e bar) e a via do
 * entregador se repetem; os outros documentos saem uma vez. A filial escolhe
 * as vias da impressao AUTOMATICA em Configuracoes > Impressao
 * (`BranchSettings.autoPrintTicketCopies/autoPrintCourierCopies`); a
 * reimpressao pedida por alguem sai com uma de cada.
 */
export type PrintCopies = { ticket: number; courier: number };

export const SINGLE_COPIES: PrintCopies = Object.freeze({
  ticket: 1,
  courier: 1,
});

export const MAX_PRINT_COPIES = 5;

/** Fora da faixa ou nao inteiro: o minimo vale para cima, 1 para o resto. */
function copiesWithin(value: number, min: number): number {
  if (!Number.isInteger(value)) return Math.max(min, 1);
  return Math.min(MAX_PRINT_COPIES, Math.max(min, value));
}

export function renderEnvelopeToEscPos(
  envelope: DocumentEnvelope,
  copies: PrintCopies = SINGLE_COPIES,
): Uint8Array {
  // Tudo que nao e NFC-e sai no perfil que o MaWall Desktop instalado aceita
  // (ver `EscPosProfile`): comanda recusada no aplicativo nao chega ao papel.
  const builder = new EscPosBuilder(
    envelope.type === 'NFCE_DANFE' ? 'full' : 'safe',
  );
  if (envelope.type === 'NFCE_DANFE') {
    renderNfceDanfe(builder, envelope);
    return builder.build();
  }
  const isTicket =
    envelope.type === 'KITCHEN_TICKET' || envelope.type === 'BAR_TICKET';
  // Cada via e um papel inteiro (cabecalho ao corte): a segunda vai para a
  // expedicao ou para a sacola. "VIA 2 DE 2" no rodape diz que e copia, para
  // ninguem preparar o pedido duas vezes.
  const ticketCopies = isTicket ? copiesWithin(copies.ticket, 1) : 1;
  for (let via = 1; via <= ticketCopies; via += 1) {
    header(builder, envelope);
    renderBody(builder, envelope);
    footer(
      builder,
      envelope,
      ticketCopies > 1 ? `VIA ${via} DE ${ticketCopies}` : null,
    );
  }
  const courier = isTicket ? (envelope.data as TicketData).courier : undefined;
  const courierCopies = courier ? copiesWithin(copies.courier, 0) : 0;
  for (let via = 0; courier && via < courierCopies; via += 1) {
    renderCourierSlip(builder, courier, envelope.branch, printableText);
  }
  return builder.build();
}

function renderBody(builder: EscPosBuilder, envelope: DocumentEnvelope): void {
  switch (envelope.type) {
    case 'KITCHEN_TICKET':
    case 'BAR_TICKET':
      renderTicket(builder, envelope);
      break;
    case 'ORDER_RECEIPT':
      renderOrderReceipt(builder, envelope);
      break;
    case 'CUSTOMER_PRE_BILL':
    case 'CUSTOMER_FINAL_BILL':
      renderBill(builder, envelope);
      break;
    case 'PAYMENT_RECEIPT':
      renderPaymentReceipt(builder, envelope);
      break;
    case 'CASH_REGISTER_SUMMARY':
      renderCashSummary(builder, envelope);
      break;
    case 'DAILY_REPORT':
      renderDailyReport(builder, envelope);
      break;
    default:
      renderGeneric(builder, envelope);
      break;
  }
}
