import {
  formatDateTime,
  formatMoney,
  parseExplicitInstant,
} from '@restaurant-os/money-core';
import type {
  DocumentBranchInfo,
  DocumentEnvelope,
  TicketChannelInfo,
  TicketDocumentData,
} from '../documents/documents.types';
import { EscPosBuilder, THERMAL_COLUMNS, wrapText } from './escpos-encoder';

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
  builder
    .init()
    .align('center')
    .doubleSize(true)
    .line(envelope.branch.name)
    .doubleSize(false)
    .bold(true)
    .line(envelope.title)
    .bold(false)
    .line(clock(envelope.issuedAt, envelope.branch))
    .align('left')
    .hr();
}

function footer(builder: EscPosBuilder, envelope: DocumentEnvelope): void {
  if (envelope.footer.length > 0) {
    builder.hr().align('center');
    for (const line of envelope.footer) {
      for (const wrapped of wrapText(line)) builder.line(wrapped);
    }
    builder.align('left');
  }
  builder.feed(4).cut();
}

function renderTicket(
  builder: EscPosBuilder,
  envelope: DocumentEnvelope,
): void {
  const data = envelope.data as TicketData;
  const channel = data.channel ?? null;
  builder.align('center').doubleSize(true);
  // Pedido de canal: o rotulo grande e o numero do app ("IFOOD #1234"), que e
  // o que o entregador e o cliente chamam — "MESA 1234" mentiria sobre o que
  // ele e. Pedido da casa segue byte a byte como sempre foi.
  if (channel) {
    builder.line(
      channel.displayId
        ? `${providerLabel(channel.provider)} #${channel.displayId}`
        : providerLabel(channel.provider),
    );
  } else {
    builder.line(`MESA ${data.table}`);
  }
  builder
    .doubleSize(false)
    .align('left')
    .row(data.ticketCode, data.orderCode)
    .row(`Estação: ${data.station}`, '')
    .row(
      `Envio: ${clock(data.sentAt, envelope.branch)}`,
      data.attendant ? `Atend: ${data.attendant}`.slice(0, 20) : '',
    )
    .hr();

  for (const item of data.items) {
    builder.bold(true);
    for (const line of wrapText(`${item.quantity}x ${item.name}`)) {
      builder.line(line);
    }
    builder.bold(false);
    for (const modifier of item.modifiers) {
      for (const line of wrapText(
        `  + ${modifier.group}: ${modifier.name}`,
        THERMAL_COLUMNS,
      )) {
        builder.line(line);
      }
    }
    if (item.notes) {
      // Nota MULTILINHA ('Nome\n+ opcao\n- Sem x\nObs.: y'): cada linha do
      // cliente vira linha no papel. Achatar tudo numa so escondia o "sem
      // cebola" no meio do nome do complemento.
      const [first, ...others] = item.notes.split(/\r?\n/);
      for (const line of wrapText(`  Obs: ${first}`)) builder.line(line);
      for (const extra of others) {
        for (const line of wrapText(`  ${extra}`)) builder.line(line);
      }
    }
  }

  builder.hr().row('Total de itens', String(data.itemCount));

  if (channel) renderTicketChannel(builder, channel, envelope.branch);
}

function providerLabel(provider: string): string {
  return provider === 'IFOOD' ? 'IFOOD' : provider.toUpperCase();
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
  builder.hr().align('center').bold(true).line('ENTREGA').bold(false);
  builder.align('left');

  if (channel.displayId) {
    builder.row(`${providerLabel(channel.provider)} #`, channel.displayId);
  }
  if (channel.customerName) {
    for (const line of wrapText(`Cliente: ${channel.customerName}`)) {
      builder.line(line);
    }
  }
  if (channel.customerPhone) builder.row('Telefone', channel.customerPhone);
  if (channel.localizer) {
    // O ENTREGADOR digita este numero no 0800 do parceiro para falar com o
    // cliente (telefone intermediado). Nao e codigo que o cliente apresenta.
    builder.bold(true).row('Localizador', channel.localizer).bold(false);
    builder.line('  (digitar no 0800 do iFood p/ falar c/ cliente)');
  }
  if (channel.pickupCode) {
    builder.bold(true).row('Cod. coleta', channel.pickupCode).bold(false);
  }
  if (channel.deliveredBy) {
    builder.row(
      'Quem entrega',
      channel.deliveredBy === 'IFOOD' ? 'Entregador iFood' : 'Entrega propria',
    );
  }

  if (channel.address) {
    const { line, complement, neighborhood, reference } = channel.address;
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
    builder.hr().bold(true).line('OBS. DA ENTREGA:');
    for (const line of wrapText(channel.deliveryObservations)) {
      builder.line(line);
    }
    builder.bold(false);
  }
  // Observacao do PEDIDO (extraInfo): e a que a COZINHA precisa ler no papel.
  if (channel.orderObservations) {
    builder.hr().bold(true).line('OBS. DO PEDIDO:');
    for (const line of wrapText(channel.orderObservations)) {
      builder.line(line);
    }
    builder.bold(false);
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
    builder.row('Serviço', money(data.serviceFeeCents, envelope.branch));
  }
  if (data.discountCents > 0) {
    builder.row('Desconto', `-${money(data.discountCents, envelope.branch)}`);
  }
  builder
    .bold(true)
    .doubleSize(true)
    .row('TOTAL', money(data.totalCents, envelope.branch))
    .doubleSize(false)
    .bold(false);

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

export function renderEnvelopeToEscPos(envelope: DocumentEnvelope): Uint8Array {
  const builder = new EscPosBuilder();
  header(builder, envelope);

  switch (envelope.type) {
    case 'KITCHEN_TICKET':
    case 'BAR_TICKET':
      renderTicket(builder, envelope);
      break;
    case 'CUSTOMER_PRE_BILL':
    case 'CUSTOMER_FINAL_BILL':
      renderBill(builder, envelope);
      break;
    case 'PAYMENT_RECEIPT':
      renderPaymentReceipt(builder, envelope);
      break;
    default:
      renderGeneric(builder, envelope);
      break;
  }

  footer(builder, envelope);
  return builder.build();
}
