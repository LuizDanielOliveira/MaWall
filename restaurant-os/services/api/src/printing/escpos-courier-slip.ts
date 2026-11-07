import { formatMoney } from '@restaurant-os/money-core';
import type {
  CourierSlip,
  DocumentBranchInfo,
} from '../documents/documents.types';
import { EscPosBuilder, THERMAL_COLUMNS, wrapText } from './escpos-encoder';
import { mawallMarkRaster } from './mawall-logo';

/** Colunas uteis com letra larga (GS ! 0x11). */
const WIDE_COLUMNS = THERMAL_COLUMNS / 2;

/**
 * VIA DO ENTREGADOR: um papel separado, cortado da comanda, que o motoboy
 * leva no bolso. Lido em pe, com capacete e pressa — entao ele responde, na
 * ordem em que o entregador pergunta, a tres coisas: PARA ONDE eu vou, O QUE
 * eu faco na porta e O QUE o cliente pediu. O resto e checklist.
 */
export function renderCourierSlip(
  builder: EscPosBuilder,
  slip: CourierSlip,
  branch: DocumentBranchInfo,
  clean: (text: string | null | undefined) => string,
): void {
  const money = (cents: number) =>
    formatMoney(cents, branch, { whitespace: 'ascii' });

  // Papel proprio: a comanda de cima ja foi cortada e fica na cozinha; este
  // vai grampeado na sacola.
  builder
    .init()
    .bar('VIA DO ENTREGADOR')
    .align('center')
    .doubleSize(true)
    .bold(true)
    .line(`ENTREGA ${clean(slip.orderCode)}`.slice(0, WIDE_COLUMNS))
    .bold(false)
    .doubleSize(false)
    .line(
      `${slip.itemCount} ${slip.itemCount === 1 ? 'item' : 'itens'} na sacola`,
    )
    .align('left');

  // ---- 1. PARA ONDE ------------------------------------------------------
  step(builder, '1', 'LEVAR PARA');
  if (slip.customerName) {
    builder.bold(true).doubleHeight(true);
    for (const line of wrapText(clean(slip.customerName))) builder.line(line);
    builder.doubleHeight(false).bold(false);
  }
  if (slip.customerPhone) builder.row('Telefone', clean(slip.customerPhone));
  builder.hr('.');
  const address = slip.address;
  if (address.line) {
    // A rua e o numero sao o que se le de longe: letra larga.
    builder.doubleSize(true).bold(true);
    for (const line of wrapText(clean(address.line), WIDE_COLUMNS)) {
      builder.line(line);
    }
    builder.bold(false).doubleSize(false);
  }
  if (address.complement) {
    builder.bold(true);
    for (const line of wrapText(`Compl.: ${clean(address.complement)}`)) {
      builder.line(line);
    }
    builder.bold(false);
  }
  const place = [address.district, address.city]
    .filter((part): part is string => Boolean(part))
    .map(clean)
    .join(' - ');
  if (place) for (const line of wrapText(place)) builder.line(line);
  if (address.reference) {
    builder
      .invert(true)
      .bold(true)
      .line(' PONTO DE REFERÊNCIA ')
      .bold(false)
      .invert(false);
    builder.bold(true);
    for (const line of wrapText(clean(address.reference))) builder.line(line);
    builder.bold(false);
  }
  if (slip.distanceMeters !== null) {
    builder.row(
      'Distância pela rota',
      `${(slip.distanceMeters / 1000).toFixed(1).replace('.', ',')} km`,
    );
  }

  // O QR abre a rota no GPS do celular: sem digitar endereco no capacete.
  // No perfil seguro (o que o MaWall Desktop instalado aceita) o QR nao sai,
  // e "aponte a camera" sobre papel em branco so confundia o entregador.
  const route = routeUrl(slip);
  if (route && builder.profile !== 'safe') {
    builder.feed(1).qr(route, 6).align('center');
    builder.bold(true).line('APONTE A CÂMERA: ABRE A ROTA').bold(false);
    builder.line('no Google Maps ou no Waze do celular');
    builder.align('left');
  }

  // ---- 2. NA PORTA --------------------------------------------------------
  step(builder, '2', 'NA PORTA');
  renderPayment(builder, slip, money);

  // ---- 3. RECADO ----------------------------------------------------------
  if (slip.customerNote) {
    step(builder, '3', 'RECADO DO CLIENTE');
    builder.bold(true).doubleHeight(true);
    for (const note of clean(slip.customerNote).split(/\r?\n/)) {
      for (const line of wrapText(note)) builder.line(line);
    }
    builder.doubleHeight(false).bold(false);
  }

  // ---- CHECKLIST ----------------------------------------------------------
  builder.hr('=').bar('ANTES DE SAIR E NA ENTREGA');
  const checks = [
    slip.itemCount === 1
      ? '[ ] Conferi o 1 item e fechei a sacola'
      : `[ ] Conferi os ${slip.itemCount} itens e fechei a sacola`,
    ...(slip.payment.kind === 'CASH' && slip.payment.cashChangeCents
      ? [`[ ] Peguei o troco: ${money(slip.payment.cashChangeCents)}`]
      : []),
    ...(slip.payment.kind === 'CARD' || slip.payment.kind === 'VOUCHER'
      ? ['[ ] Peguei a maquininha com bateria']
      : []),
    '[ ] Saída da loja ........ ____:____',
    '[ ] Entregue ............. ____:____',
    ...(slip.payment.kind === 'PREPAID'
      ? []
      : ['[ ] Valor recebido e conferido']),
  ];
  for (const check of checks) {
    for (const line of wrapText(check)) builder.line(line);
  }

  builder.hr('=');
  renderMawallSignature(builder, 'Boa entrega! Dirija com cuidado.');
  builder.feed(4).cut();
}

function step(builder: EscPosBuilder, number: string, title: string) {
  builder
    .hr('=')
    .invert(true)
    .bold(true)
    .doubleSize(true)
    .text(` ${number} `)
    .doubleSize(false)
    .invert(false)
    .line(`  ${title}`)
    .bold(false)
    .hr('-');
}

function renderPayment(
  builder: EscPosBuilder,
  slip: CourierSlip,
  money: (cents: number) => string,
) {
  const payment = slip.payment;
  if (payment.kind === 'PREPAID') {
    builder.align('center').invert(true).doubleSize(true).bold(true);
    builder.line(' JÁ ESTÁ PAGO ');
    builder.bold(false).doubleSize(false).invert(false);
    builder.bold(true).line('NÃO COBRAR NADA DO CLIENTE').bold(false);
    builder.line(
      slip.paidLabel ??
        (slip.source === 'STORE'
          ? 'Pago na loja'
          : 'Pago online no cardápio digital'),
    );
    builder.align('left');
    return;
  }

  builder.align('center').bold(true).line('COBRAR NA ENTREGA').bold(false);
  builder.invert(true).doubleSize(true).bold(true);
  builder.line(` ${money(payment.totalCents)} `);
  builder.bold(false).doubleSize(false).invert(false).align('left');

  const how = {
    CASH: 'Dinheiro',
    CARD: 'Cartão na maquininha',
    PIX: 'Pix na hora (QR da loja)',
    VOUCHER: 'Vale-refeição na maquininha',
    UNKNOWN: 'Confirmar com a loja',
  }[payment.kind];
  builder.row('Forma de pagamento', how);

  if (payment.kind === 'CASH') {
    if (payment.cashTenderedCents && payment.cashChangeCents) {
      builder.row('Cliente paga com', money(payment.cashTenderedCents));
      builder.hr('.');
      builder.align('center').bold(true).line('LEVAR TROCO DE').bold(false);
      // O troco e o numero que o motoboy nao pode errar: mesma faixa preta
      // do total.
      builder.invert(true).doubleSize(true).bold(true);
      builder.line(` ${money(payment.cashChangeCents)} `);
      builder.bold(false).doubleSize(false).invert(false).align('left');
    } else {
      builder.bold(true).line('Cliente vai pagar o valor exato.').bold(false);
    }
  }
}

/** Marca da MaWall centralizada + assinatura. Tambem fecha os demais papeis. */
export function renderMawallSignature(
  builder: EscPosBuilder,
  message?: string,
): void {
  const mark = mawallMarkRaster(3);
  builder
    .feed(1)
    .align('center')
    .raster(mark.widthDots, mark.heightDots, mark.bits);
  builder.bold(true).line('MaWall').bold(false);
  if (message) builder.line(message.slice(0, THERMAL_COLUMNS));
  builder.align('left');
}

function routeUrl(slip: CourierSlip): string | null {
  if (slip.latitude !== null && slip.longitude !== null) {
    return `https://www.google.com/maps/dir/?api=1&destination=${slip.latitude.toFixed(6)},${slip.longitude.toFixed(6)}`;
  }
  const typed = [slip.address.line, slip.address.district, slip.address.city]
    .filter(Boolean)
    .join(', ');
  if (!typed) return null;
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(typed)}`;
}
