import { BadRequestException } from '@nestjs/common';
import { PaymentMethod, PublicOrderPaymentIntent } from '@prisma/client';
import {
  MAX_MONEY_INPUT_CENTS,
  MAX_PUBLIC_ORDER_CENTS,
  MoneyInvariantError,
  assertCents,
  formatMoney,
  type Regionalization,
} from '@restaurant-os/money-core';

export type PaymentIntentInput = {
  paymentIntent: PublicOrderPaymentIntent;
  cashTenderedCents?: number | null;
};

export type ResolvedPaymentIntent = {
  paymentIntent: PublicOrderPaymentIntent;
  cashTenderedCents: number | null;
  cashChangeCents: number | null;
};

/**
 * A forma que a ENTREGA grava em `DeliveryOrder.paymentMethod` a partir da
 * intencao do cliente: o que o entregador recebe na porta. Cartao fica nulo
 * (so o comprovante diz se foi credito ou debito) e o online tambem (nao ha o
 * que receber). O porque inteiro esta em `public-order-inbox.service.ts`,
 * `metodoDeEntrega`, que usa esta mesma regra; o pedido de entrega feito no
 * painel tambem.
 */
export function doorPaymentMethodOf(
  intent: PublicOrderPaymentIntent | null,
): PaymentMethod | null {
  switch (intent) {
    case PublicOrderPaymentIntent.CASH_ON_DELIVERY:
      return PaymentMethod.CASH;
    case PublicOrderPaymentIntent.PIX_ON_DELIVERY:
      return PaymentMethod.PIX_EXTERNAL;
    case PublicOrderPaymentIntent.VOUCHER_ON_DELIVERY:
      return PaymentMethod.VOUCHER;
    default:
      return null;
  }
}

/** A retirada recebe no caixa canônico, que pode proibir qualquer excedente. */
export function publicCashChangeLimit(
  settings: { publicOrderMaxChangeCents: number; allowOverpayment?: boolean },
  fulfillment: 'PICKUP' | 'DELIVERY',
): number {
  return fulfillment === 'PICKUP' && settings.allowOverpayment !== true
    ? 0
    : settings.publicOrderMaxChangeCents;
}

/**
 * Resolve a intenção de pagamento e CALCULA o troco.
 *
 * O troco é a única parte do pedido que o cliente não pode calcular sozinho —
 * não porque não saiba subtrair, mas porque o valor que ele enxerga pode estar
 * desatualizado. Se o troco viesse do corpo da requisição, bastaria informar
 * "paguei com 200, me devolva 195" num pedido de R$ 5 para transformar o
 * entregador num caixa eletrônico.
 *
 * Então: o cliente declara APENAS com quanto vai pagar. O servidor faz a conta.
 */
export function resolvePaymentIntent(
  input: PaymentIntentInput,
  totalCents: number,
  limits: {
    maxChangeCents: number;
    onlinePixEnabled: boolean;
    /**
     * A filial se credenciou com alguma operadora de vale (Sodexo, Alelo, VR,
     * Ticket)?
     *
     * Opcional e ausente = DESLIGADO, e não o contrário: um construtor de spec
     * antigo que não conhece o campo precisa continuar recusando o vale, e não
     * passar a aceitá-lo em silêncio. A regra do repositório é que cada forma
     * nasce desligada e é ligada por política da filial.
     */
    voucherEnabled?: boolean;
    /**
     * A filial pode cobrar CARTÃO no próprio link?
     *
     * Opcional e ausente = DESLIGADO, pela mesma regra do vale — e aqui a
     * regra vale o dobro. Adicionar `CARD_ONLINE` ao enum
     * `PublicOrderPaymentIntent` torna o valor imediatamente aceitável pelo
     * `@IsEnum` do DTO: sem esta recusa, um corpo montado à mão passaria a
     * criar tickets de cartão no dia em que o enum nasceu, antes de existir
     * adapter, antes de existir 3DS, e com BLK-CARD-001 (provider, KYC,
     * antifraude, escopo PCI) ainda pendente de decisão humana.
     *
     * Nenhum chamador passa este limite hoje, e isso é o desenho: o valor
     * existe no vocabulário para que os `Record<PaymentMethod, …>` forcem cada
     * consumidor a decidir o que fazer com ele, não para ser alcançável.
     */
    onlineCardEnabled?: boolean;
    /**
     * AS TRES FORMAS QUE SE PAGAM NA PORTA — e aqui, e SO aqui, ausente
     * significa LIGADO.
     *
     * Isso contraria tudo o que os limites acima documentam, e contraria de
     * proposito. A regra "nasce desligado, ausente = desligado" existe para
     * proteger forma NOVA: o vale e o cartao no link nao podem passar a ser
     * oferecidos por um chamador que nem sabe que eles existem. Estas tres nao
     * sao novas — sao dinheiro, cartao e Pix na entrega, o padrao do delivery
     * brasileiro, ja vendendo em toda filial que usa o link desde o primeiro
     * dia.
     *
     * Se ausente significasse desligado, todo construtor de spec anterior a
     * este campo — e sao dezenas — passaria a recusar o pedido em dinheiro, e
     * o mesmo aconteceria com qualquer chamador que ainda nao repasse a
     * politica. Nao seria uma recusa segura: seria a loja inteira fechada, com
     * o cliente lendo "escolha outra forma de pagamento" e nao existindo outra.
     *
     * A pergunta que decide o default nao e "qual e a regra da casa?", e sim
     * "o que o SILENCIO de um chamador desatualizado deve significar?". Para
     * forma nova, silencio e "ele nao sabe, entao nao ofereca". Para forma que
     * ja existia, silencio e "ele nao sabe, entao nao mude o que a loja ja
     * vende".
     */
    cashOnDeliveryEnabled?: boolean;
    cardOnDeliveryEnabled?: boolean;
    pixOnDeliveryEnabled?: boolean;
    regionalization: Pick<Regionalization, 'locale' | 'currency'>;
  },
): ResolvedPaymentIntent {
  const { paymentIntent } = input;

  try {
    assertCents(
      totalCents,
      { maxCents: MAX_PUBLIC_ORDER_CENTS },
      'order total',
    );
    assertCents(
      limits.maxChangeCents,
      { maxCents: MAX_MONEY_INPUT_CENTS },
      'maximum change',
    );
  } catch (error) {
    if (error instanceof MoneyInvariantError) {
      throw new BadRequestException('Valor monetário do pedido inválido');
    }
    throw error;
  }

  if (paymentIntent === PublicOrderPaymentIntent.PIX_ONLINE) {
    if (!limits.onlinePixEnabled) {
      // Fechado na v1: sem `refund` no cliente do provedor, recusar um pedido
      // já pago viraria estorno manual no painel, com o cliente no telefone.
      throw new BadRequestException(
        'Pagamento pelo link ainda não está disponível nesta loja',
      );
    }
  }

  if (paymentIntent === PublicOrderPaymentIntent.CARD_ONLINE) {
    /*
     * CARTÃO NO LINK NASCE INALCANÇÁVEL.
     *
     * Esta é a segunda das duas travas (a primeira é a capability
     * `PUBLIC_CARD_ONLINE`, hard-off em produção por BLK-CARD-001). Ela existe
     * porque as duas falham por motivos diferentes: a capability protege o
     * ambiente, esta linha protege o CAMINHO — um consumidor que não passe
     * pelo controller, ou uma filial que um dia ligue a política sem o
     * provider aprovado, continua sendo recusado aqui.
     *
     * A mensagem não menciona homologação nem PCI: quem lê está com fome e
     * precisa escolher outra forma de pagamento, não entender o nosso
     * cronograma.
     */
    if (!limits.onlineCardEnabled) {
      throw new BadRequestException(
        'Pagamento com cartão pelo link ainda não está disponível nesta loja',
      );
    }
  }

  /*
   * A LOJA SO-ONLINE — e por que a recusa mora AQUI e nao so na tela.
   *
   * Uma filial pode decidir que nao recebe mais nada na porta: so Pix ou
   * cartao pagos dentro do link. E uma decisao legitima e cara de errar nos
   * dois sentidos. A tela esconde as formas desligadas, e a tela NAO E A
   * AUTORIDADE: ela pode ter sido aberta antes de a politica mudar, e este
   * endpoint e anonimo — o corpo da requisicao e montado por quem quiser.
   *
   * Sem esta recusa, o pedido "pago em dinheiro na entrega" seria gravado numa
   * loja que decidiu nao ter troco, nao ter maquininha e nao mandar ninguem
   * cobrar na porta. O entregador descobriria isso com a comida na mao.
   *
   * UMA MENSAGEM POR FORMA, e nenhuma delas fala de configuracao. Quem le esta
   * com fome: precisa saber o que ESTA loja aceita, nao o que ela desligou.
   */
  const recusaNaPorta: Partial<
    Record<PublicOrderPaymentIntent, { permitido: boolean; aviso: string }>
  > = {
    [PublicOrderPaymentIntent.CASH_ON_DELIVERY]: {
      permitido: limits.cashOnDeliveryEnabled !== false,
      aviso: 'Esta loja não recebe em dinheiro na entrega',
    },
    [PublicOrderPaymentIntent.CARD_ON_DELIVERY]: {
      permitido: limits.cardOnDeliveryEnabled !== false,
      aviso: 'Esta loja não passa cartão na entrega',
    },
    [PublicOrderPaymentIntent.PIX_ON_DELIVERY]: {
      permitido: limits.pixOnDeliveryEnabled !== false,
      aviso: 'Esta loja não recebe Pix na entrega',
    },
  };
  const naPorta = recusaNaPorta[paymentIntent];
  if (naPorta && !naPorta.permitido) {
    // A segunda frase e o que salva a venda: sem ela o cliente fecha a aba sem
    // saber que existe caminho. Com ela, ele volta e paga pelo link.
    throw new BadRequestException(
      `${naPorta.aviso}. Pague pelo link para concluir o pedido`,
    );
  }

  if (paymentIntent === PublicOrderPaymentIntent.VOUCHER_ON_DELIVERY) {
    /*
     * VALE-REFEIÇÃO SÓ ONDE A LOJA SE CREDENCIOU.
     *
     * Sem esta recusa, um corpo montado à mão faria a loja aceitar um pedido
     * que a maquininha dela vai negar NA PORTA — com a comida já na mão do
     * cliente, que é o pior lugar possível para essa descoberta. A tela também
     * esconde a opção, mas a tela não é a autoridade: ela pode estar velha
     * (aba aberta antes de a política mudar) e não é ela quem grava.
     *
     * A mensagem NÃO diz "vale desabilitado": diz o que fazer. Quem lê isso
     * está com fome e precisa escolher outra forma, não entender a nossa
     * configuração.
     */
    if (!limits.voucherEnabled) {
      throw new BadRequestException(
        'Esta loja não recebe vale-refeição. Escolha outra forma de pagamento',
      );
    }
  }

  if (paymentIntent !== PublicOrderPaymentIntent.CASH_ON_DELIVERY) {
    // Troco só existe para dinheiro. Aceitar o campo em cartão ou Pix
    // significaria gravar um número que ninguém vai honrar.
    return {
      paymentIntent,
      cashTenderedCents: null,
      cashChangeCents: null,
    };
  }

  const tendered = input.cashTenderedCents;

  // `null`/ausente = "levo contado". É uma resposta legítima e comum, e é
  // diferente de informar zero.
  if (tendered === null || tendered === undefined) {
    return { paymentIntent, cashTenderedCents: null, cashChangeCents: null };
  }

  if (
    !Number.isSafeInteger(tendered) ||
    tendered <= 0 ||
    tendered > MAX_MONEY_INPUT_CENTS
  ) {
    throw new BadRequestException('Informe com quanto você vai pagar');
  }

  if (tendered < totalCents) {
    // Mensagem sem acusação: o cliente pode ter montado o pedido antes de somar.
    throw new BadRequestException(
      'O valor informado é menor que o total do pedido',
    );
  }

  const changeCents = tendered - totalCents;

  if (changeCents > limits.maxChangeCents) {
    throw new BadRequestException(
      `Esta loja leva troco de até ${formatMoney(limits.maxChangeCents, limits.regionalization)}`,
    );
  }

  return {
    paymentIntent,
    cashTenderedCents: tendered,
    cashChangeCents: changeCents,
  };
}
