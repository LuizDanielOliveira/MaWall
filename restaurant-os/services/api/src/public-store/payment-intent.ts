import { BadRequestException } from '@nestjs/common';
import { PublicOrderPaymentIntent } from '@prisma/client';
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
        'Pagamento pelo link ainda nao esta disponivel nesta loja',
      );
    }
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
        'Esta loja nao recebe vale-refeicao. Escolha outra forma de pagamento',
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
    throw new BadRequestException('Informe com quanto voce vai pagar');
  }

  if (tendered < totalCents) {
    // Mensagem sem acusação: o cliente pode ter montado o pedido antes de somar.
    throw new BadRequestException(
      'O valor informado e menor que o total do pedido',
    );
  }

  const changeCents = tendered - totalCents;

  if (changeCents > limits.maxChangeCents) {
    throw new BadRequestException(
      `Esta loja leva troco de ate ${formatMoney(limits.maxChangeCents, limits.regionalization)}`,
    );
  }

  return {
    paymentIntent,
    cashTenderedCents: tendered,
    cashChangeCents: changeCents,
  };
}
