import { BillStatus, type OrderChannel, type Prisma } from '@prisma/client';

/**
 * =====================================================================
 * A CONTA do pedido de canal — o consumidor de `mayCreateBilling`.
 * =====================================================================
 *
 * A matriz de autoridade resolve `mayCreateBilling` desde que ela existe, a
 * tela de integracoes o mostra e o kill switch o derruba — e ate aqui NENHUMA
 * linha do sistema o lia. Era configuracao que o dono liga e que nao faz nada.
 *
 * O que a ausencia custava nao era so o relatorio: `DeliveryService` exige a
 * conta para dar baixa na porta e responde "A entrega nao possui uma conta
 * vinculada" quando ela falta. Como os unicos dois pontos que criavam `Bill`
 * eram a venda direta e a sessao de mesa, TODA entrega de pedido de canal com
 * frota propria era irrecebivel pelo caminho canonico: o operador levava um
 * 400 na porta do cliente e a saida de campo era fechar por fora, deixando a
 * entrega, o caixa e o estoque em tres estados diferentes do mesmo fato.
 *
 * ===== POR QUE ESTE MODULO E QUASE TODO PURO =====
 *
 * `planChannelBill` nao toca no banco de proposito. Dinheiro e a parte que erra
 * caro, e as duas invariantes que o resto do sistema exige de TODA conta —
 * `subtotal = SOMA das linhas` e `total = subtotal + taxa de servico -
 * desconto` — precisam ser testaveis sem Postgres e sem credencial. Sao as
 * mesmas duas que `recalculateBill` recomputa e que o laudo `bills_integrity`
 * confere; uma conta de canal que as quebre aparece no relatorio de
 * reconciliacao do dono como divergencia, sem dizer de onde veio.
 */

/** Uma linha da conta: item do pedido, taxa de entrega ou residuo declarado. */
export type ChannelBillLine = {
  /** Null nas linhas que nao correspondem a um `OrderItem` (taxa, residuo). */
  orderItemId: string | null;
  nameSnapshot: string;
  quantity: number;
  unitPriceCents: number;
};

/** A conta inteira, ja fechada nas duas invariantes, antes de virar linha. */
export type ChannelBillPlan = {
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  lines: ChannelBillLine[];
};

/**
 * Nomes das linhas que NAO vem de um item do pedido.
 *
 * Sem acento por decisao do repositorio (o gate de i18n conta acentos em
 * `.ts`), como o resto das strings operacionais do modulo de canal.
 */
const DELIVERY_FEE_LINE = 'Taxa de entrega';
const RESIDUAL_LINE = 'Outros valores do canal';

/**
 * A conta do pedido de canal, com as duas invariantes fechadas por construcao.
 *
 * O total da conta e o total DECLARADO PELO PARCEIRO, nunca a soma dos itens: e
 * o que o cliente paga (ou deve), e e o numero que precisa bater com o extrato
 * do marketplace. A diferenca entre o declarado e a soma dos itens e real e tem
 * causa conhecida — taxa de entrega, promocao patrocinada, embalagem — e este e
 * o unico lugar do sistema que decide o que fazer com ela:
 *
 * - sobra POSITIVA e coberta primeiro pela taxa de entrega DECLARADA (ate o
 *   limite da sobra, nunca alem: uma taxa maior que a sobra criaria um desconto
 *   fantasma para "consertar" a aritmetica) e o que restar vira UMA linha
 *   generica. Chamar a sobra inteira de "taxa de entrega" seria mais bonito na
 *   tela e mentiria sobre o dinheiro;
 * - sobra NEGATIVA — o parceiro cobrou menos que a soma dos itens, que e o que
 *   um cupom faz — vira `discountCents`, o campo que existe exatamente para
 *   isso e que a formula do total ja subtrai.
 *
 * `serviceFeeCents` fica ZERO e nao e usado como valvula: ele e a taxa de
 * servico da casa (os 10% do salao) e o relatorio do dono le essa coluna como
 * gorjeta. Enfiar residuo de marketplace ali inflaria a gorjeta do mes.
 */
export function planChannelBill(input: {
  items: ChannelBillLine[];
  /** Taxa declarada pelo parceiro. Null = nao informada. */
  deliveryFeeCents: number | null;
  /** Total que o parceiro cobrou do cliente. */
  orderTotalCents: number;
}): ChannelBillPlan {
  const itemsCents = input.items.reduce(
    (total, line) => total + line.unitPriceCents * line.quantity,
    0,
  );
  const totalCents = Math.max(0, input.orderTotalCents);
  const residualCents = totalCents - itemsCents;

  const declaredFeeCents = Math.max(0, input.deliveryFeeCents ?? 0);
  const feeCents = Math.min(declaredFeeCents, Math.max(0, residualCents));
  const otherCents = Math.max(0, residualCents) - feeCents;

  const lines: ChannelBillLine[] = [...input.items];
  if (feeCents > 0) {
    lines.push({
      orderItemId: null,
      nameSnapshot: DELIVERY_FEE_LINE,
      quantity: 1,
      unitPriceCents: feeCents,
    });
  }
  if (otherCents > 0) {
    lines.push({
      orderItemId: null,
      nameSnapshot: RESIDUAL_LINE,
      quantity: 1,
      unitPriceCents: otherCents,
    });
  }

  const subtotalCents = itemsCents + feeCents + otherCents;
  return {
    subtotalCents,
    discountCents: Math.max(0, subtotalCents - totalCents),
    totalCents,
    lines,
  };
}

/**
 * Grava a conta do pedido de canal DENTRO da transacao do chamador.
 *
 * Dentro, e nao depois, pelo mesmo motivo que a comanda e a entrega ja estao la:
 * uma conta gravada numa segunda transacao existe numa janela em que o pedido
 * pode ter revertido, e o caixa passa a somar uma venda que nao aconteceu.
 *
 * ===== PRE-PAGO NAO GANHA CONTA, E ISSO E DELIBERADO =====
 *
 * Um pedido que o marketplace ja recebeu do cliente PRECISARIA nascer com o
 * pagamento registrado, senao `DeliveryService.completeDelivery` le
 * `total - pago > 0`, exige forma de pagamento e caixa aberto, e cobra de novo
 * na porta um dinheiro que ja entrou — regressao pior que o 400 de hoje.
 * Registrar o pagamento, por sua vez, exige um valor de `PaymentMethod` que
 * signifique "recebido pelo marketplace", e o enum nao tem nenhum: usar
 * `CREDIT_MACHINE` ou `PIX_EXTERNAL` colocaria na conferencia da maquininha e
 * na do Pix um dinheiro que nunca passou por elas, e `PENDING` e excluido de
 * `paidCents` por `recalculateBill` — o saldo voltaria a aberto no primeiro
 * recalculo e a cobranca em dobro voltaria junto.
 *
 * A regra do repositorio para esse impasse ja esta escrita em
 * `public-store/public-order-inbox.service.ts:43-57`: o mapa de forma de
 * pagamento e PARCIAL de proposito, e a lacuna e a parte importante — "escolher
 * um aqui gravaria registro financeiro que ninguem conferiu, e o relatorio de
 * formas de pagamento passaria a mentir com aparencia de precisao". Por isso o
 * pre-pago segue exatamente como hoje (sem conta) ate existir a forma de
 * pagamento propria, e o pedido A RECEBER — o que quebrava na porta — passa a
 * ter conta de verdade.
 *
 * @returns o id da conta criada, ou null quando a conta nao deve nascer.
 */
export async function openChannelBillWithin(
  tx: Prisma.TransactionClient,
  scope: { tenantId: string; branchId: string },
  input: {
    orderId: string;
    channel: OrderChannel;
    /** `null` = o parceiro nao informou; tratado como pre-pago (nao cobra). */
    prepaid: boolean | null;
    plan: ChannelBillPlan;
  },
): Promise<string | null> {
  // `!== false` e nao `=== true`: "nao sei se foi pago" cai do lado seguro.
  // Do lado inseguro, um payload sem `pendingCents` viraria cobranca na porta.
  if (input.prepaid !== false) return null;
  if (input.plan.totalCents <= 0) return null;

  const bill = await tx.bill.create({
    data: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      // Sem mesa: o pedido de canal nunca ocupa salao, e `Bill.orderId` e
      // unico — e ele que impede o replay do mesmo evento de abrir uma segunda
      // conta para a mesma venda.
      tableSessionId: null,
      orderId: input.orderId,
      channel: input.channel,
      // PAYMENT_REQUESTED e nao OPEN: nao ha mesa consumindo, o valor ja esta
      // fechado e o proximo gesto e receber. OPEN ainda faria `recalculateBill`
      // recalcular a taxa de servico da filial sobre uma venda de marketplace.
      status: BillStatus.PAYMENT_REQUESTED,
      subtotalCents: input.plan.subtotalCents,
      serviceFeeCents: 0,
      discountCents: input.plan.discountCents,
      totalCents: input.plan.totalCents,
    },
    select: { id: true },
  });

  await tx.billItem.createMany({
    data: input.plan.lines.map((line) => ({
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      billId: bill.id,
      orderItemId: line.orderItemId,
      nameSnapshot: line.nameSnapshot,
      quantity: line.quantity,
      unitPriceCents: line.unitPriceCents,
      totalCents: line.unitPriceCents * line.quantity,
    })),
  });

  return bill.id;
}
