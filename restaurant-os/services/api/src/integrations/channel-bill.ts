import {
  BillStatus,
  OrderChannel,
  PaymentMethod,
  type Prisma,
} from '@prisma/client';
import {
  hasIfoodSubsidizedZeroConsumerTotal,
  loadIfoodZeroConsumerSource,
  type IfoodZeroConsumerSource,
} from './ifood-zero-consumer-bill';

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
 * Quem assina o pagamento pre-pago e a conferencia dele fora da gaveta.
 *
 * Um slug e nao um id de usuario, pela mesma forma que `createdBy: 'public-store'`
 * (`payments/payment-charges.service.ts:1111`) e `'public-order-expiry'`: nenhum
 * humano apertou nada. Escrever aqui o id de quem aceitou o pedido diria, no
 * livro do dinheiro, que uma pessoa conferiu um recebimento que ela nao viu.
 */
const CHANNEL_PREPAID_ACTOR = 'channel-prepaid';

/**
 * Sem acento, como o resto das strings operacionais do modulo de canal (o gate
 * de i18n conta acentos em `.ts`).
 */
const PREPAID_NOTE = 'Pago no aplicativo do parceiro (repasse do marketplace)';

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
 * O canal da CONTA de um pedido de canal: o do pedido, menos no salao.
 *
 * `Bill_origin_check` (migration 20260710160000_omnichannel_finance_couriers)
 * diz que conta DINE_IN e conta de MESA: tem `tableSessionId` e nao tem
 * `orderId`. A conta do pedido de canal e o oposto — nasce do pedido, sem mesa
 * —, entao o pedido de salao do iFood (orderType INDOOR/DINE_IN, materializado
 * como `OrderChannel.DINE_IN`) nao cabia nela. Ate 16/11/2026 o INSERT violava
 * a CHECK, abortava a transacao da sincronizacao e levava junto os outros
 * pedidos da loja (H-1).
 *
 * BALCAO e a leitura que nao exige migracao e que nao mente sobre o dinheiro:
 * venda presencial, sem mesa, recebida ali (ou no aplicativo). O resto do
 * sistema de contas le "DINE_IN" como "tem mesa" (a declaracao de recibo, por
 * exemplo, exige a sessao), e afrouxar a CHECK ensinaria essas leituras a
 * mentir.
 *
 * O PEDIDO continua DINE_IN, de proposito: e o canal do pedido que faz o pronto
 * obrigatorio sair para o iFood e que tira o pedido da Central de Rotas. O
 * salao do marketplace segue separavel no relatorio pela origem do pedido
 * (IFOOD/NINETYNINE_FOOD) junto com o canal DINE_IN dele.
 */
export function channelBillChannel(orderChannel: OrderChannel): OrderChannel {
  return orderChannel === OrderChannel.DINE_IN
    ? OrderChannel.COUNTER
    : orderChannel;
}

/**
 * Grava a conta do pedido de canal DENTRO da transacao do chamador.
 *
 * Dentro, e nao depois, pelo mesmo motivo que a comanda e a entrega ja estao la:
 * uma conta gravada numa segunda transacao existe numa janela em que o pedido
 * pode ter revertido, e o caixa passa a somar uma venda que nao aconteceu.
 *
 * ===== PRE-PAGO GANHA CONTA DESDE 29/08/2026, E O QUE MUDOU FOI O ENUM =====
 *
 * O comentario que ficava aqui dizia que o pre-pago NAO podia ganhar conta
 * porque registrar o pagamento "exige um valor de `PaymentMethod` que signifique
 * recebido pelo marketplace, e o enum nao tem nenhum". Isso deixou de ser
 * verdade: `PaymentMethod.CHANNEL_PREPAID` existe (schema.prisma:143, migration
 * 20260811150000) e o relatorio de pagamentos ja o LE
 * (`reports.service.ts:1702`, `channelPrepaidCents`). A peca estava inteira dos
 * dois lados e sem ninguem no meio: NADA no sistema escrevia esse valor, entao a
 * linha do relatorio era permanentemente zero e o pre-pago de marketplace nao
 * existia como receita em lugar nenhum.
 *
 * O impasse original continua valendo onde ele foi escrito
 * (`public-store/public-order-inbox.service.ts:43-57`): nao se escolhe um metodo
 * PARECIDO para tapar buraco. O que mudou nao foi a regra, foi o enum ganhar o
 * valor EXATO — e usar `CREDIT_MACHINE` ou `PIX_EXTERNAL` continuaria tao errado
 * quanto era.
 *
 * ===== AS TRES DECISOES DE DINHEIRO DESTA CONTA =====
 *
 * 1. NASCE PAID, com `paidCents = total`. Nao e enfeite: e o que impede a
 *    cobranca em dobro na porta. `DeliveryService.completeDelivery` calcula
 *    `remaining = total - pago` e so exige forma de pagamento e caixa aberto
 *    quando ele e positivo (delivery.service.ts:1937-1939, `const prepaid =
 *    remainingCents === 0`). Com o pagamento gravado o saldo nasce zero, o
 *    caminho canonico da baixa aceita a entrega sem pedir dinheiro nenhum, e
 *    fecha a conta preservando `paidCents` (delivery.service.ts:2024, `...(
 *    prepaid ? {} : { paidCents: bill.totalCents })`).
 *
 * 2. QUEM FECHA CONTINUA SENDO A BAIXA DA ENTREGA, e nao este modulo. A conta
 *    a receber nasce PAYMENT_REQUESTED e e fechada la; a pre-paga nasce PAID e e
 *    fechada no MESMO lugar. Fechar aqui reconheceria a receita no ACEITE — a
 *    venda entraria no faturamento do dia antes de a comida sair, e um
 *    cancelamento depois do aceite exigiria estorno de uma conta ja fechada.
 *
 * 3. O PAGAMENTO NASCE COM DESTINO — `reviewedOutsideCashAt` preenchido. Esta e
 *    a decisao que mais custaria se fosse esquecida. `PAYMENT_WITHOUT_DESTINATION`
 *    (`cash-registers/payment-destination.ts:37-42`) define "dinheiro sem
 *    destino" como as quatro colunas nulas, e QUATRO superficies leem esse
 *    filtro — a lista de pendencias do Caixa, o laudo `payments_without_cash`, a
 *    reconciliacao de pagamentos e o painel do dono. Um registro pre-pago com as
 *    quatro nulas apareceria nas quatro como pendencia, e nenhum gesto humano a
 *    apagaria: o dinheiro esta com o marketplace, nao ha gaveta para vincular
 *    nem carteira para guardar. Seria o alarme permanente que aquele modulo
 *    inteiro existe para nao criar (ver o cabecalho dele, linhas 26-32).
 *    "Conferido fora do caixa" e a verdade literal do caso: quem conferiu foi o
 *    marketplace, fora de qualquer gaveta desta casa.
 *
 * IDEMPOTENCIA SOB REPLAY: e a mesma do caminho a receber, e vem do banco.
 * `Bill.orderId` e unico, entao o segundo `bill.create` do mesmo pedido estoura
 * P2002 e derruba a transacao INTEIRA do chamador — o registro de pagamento
 * nasce e morre junto com a conta porque e criado no mesmo `tx`. Nao ha janela
 * em que a conta exista sem o pagamento, nem em que o pagamento exista duas
 * vezes.
 *
 * @returns o id da conta criada, ou null quando a conta nao deve nascer.
 */
export async function openChannelBillWithin(
  tx: Prisma.TransactionClient,
  scope: { tenantId: string; branchId: string },
  input: {
    orderId: string;
    channel: OrderChannel;
    /**
     * `true` = ja pago no marketplace; `false` = a receber na porta; `null` = o
     * parceiro nao informou, e nesse caso NENHUMA conta nasce (ver o corpo).
     */
    prepaid: boolean | null;
    plan: ChannelBillPlan;
    /** Source from the current sync transaction, before its order link exists. */
    ifoodSource?: IfoodZeroConsumerSource;
  },
): Promise<string | null> {
  // `null` continua sendo o lado seguro: "o parceiro nao informou se foi pago"
  // nao e pre-pago nem a receber. Registrar `CHANNEL_PREPAID` num pedido que na
  // verdade era a receber daria a conta por quitada e o dinheiro nunca seria
  // cobrado; abrir a receber um que ja foi pago cobraria de novo na porta. As
  // duas escolhas erram caro, entao a ausencia de informacao nao vira nenhuma.
  if (input.prepaid === null) return null;
  if (input.plan.totalCents < 0) return null;
  if (input.plan.totalCents === 0) {
    if (!input.prepaid || input.plan.subtotalCents <= 0) return null;
    const source =
      input.ifoodSource ??
      (await loadIfoodZeroConsumerSource(tx, scope, input.orderId));
    if (
      !source ||
      input.plan.discountCents !== input.plan.subtotalCents ||
      !hasIfoodSubsidizedZeroConsumerTotal(
        source,
        scope,
        input.plan.subtotalCents,
      )
    )
      return null;
  }

  const prepaid = input.prepaid;

  const bill = await tx.bill.create({
    data: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      // Sem mesa: o pedido de canal nunca ocupa salao, e `Bill.orderId` e
      // unico — e ele que impede o replay do mesmo evento de abrir uma segunda
      // conta para a mesma venda.
      tableSessionId: null,
      orderId: input.orderId,
      // Nunca DINE_IN: sem mesa, a CHECK do banco recusa (ver
      // `channelBillChannel`).
      channel: channelBillChannel(input.channel),
      // A RECEBER nasce PAYMENT_REQUESTED e nao OPEN: nao ha mesa consumindo, o
      // valor ja esta fechado e o proximo gesto e receber. OPEN ainda faria
      // `recalculateBill` recalcular a taxa de servico da filial sobre uma venda
      // de marketplace.
      //
      // PRE-PAGO nasce PAID pela mesma leitura levada ate o fim: o proximo gesto
      // NAO e receber, porque ja foi recebido. E o estado que `recalculateBill`
      // atribuiria sozinho no primeiro recalculo (bills.service.ts:2626-2628,
      // `PAYMENT_REQUESTED` com `total <= pago` vira `PAID`) — escreve-lo aqui
      // evita uma janela em que a conta afirma que falta dinheiro que nao falta.
      status: prepaid ? BillStatus.PAID : BillStatus.PAYMENT_REQUESTED,
      subtotalCents: input.plan.subtotalCents,
      serviceFeeCents: 0,
      discountCents: input.plan.discountCents,
      totalCents: input.plan.totalCents,
      // O ESPELHO da linha de pagamento abaixo. `paidCents` e coluna derivada, e
      // quem a recomputa (`recalculateBill`) chega exatamente neste numero: so
      // `PENDING` fica de fora da soma e nao ha estorno numa conta que acabou de
      // nascer (bills.service.ts:2605-2612).
      paidCents: prepaid ? input.plan.totalCents : 0,
    },
    select: { id: true },
  });

  // A fully subsidized order has no consumer payment. Its subsidy stays in
  // the source evidence and fiscal payment group, never a zero cash record.
  if (prepaid && input.plan.totalCents > 0) {
    await tx.externalPaymentRecord.create({
      data: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        billId: bill.id,
        method: PaymentMethod.CHANNEL_PREPAID,
        amountCents: input.plan.totalCents,
        // `tendered = amount` e `change = 0`: nao houve gaveta, nao houve troco.
        // As duas colunas sao obrigatorias e descrevem um balcao que nao existiu.
        tenderedCents: input.plan.totalCents,
        changeCents: 0,
        // Sem caixa: este dinheiro nunca passou por gaveta nenhuma desta casa.
        cashRegisterId: null,
        // O DESTINO, escrito no nascimento. Ver a decisao 3 no cabecalho: sem
        // ele o registro cairia em `PAYMENT_WITHOUT_DESTINATION` e acenderia,
        // em quatro telas, uma pendencia que nenhum humano consegue resolver.
        reviewedOutsideCashAt: new Date(),
        reviewedOutsideCashBy: CHANNEL_PREPAID_ACTOR,
        createdBy: CHANNEL_PREPAID_ACTOR,
        note: PREPAID_NOTE,
      },
    });
  }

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
