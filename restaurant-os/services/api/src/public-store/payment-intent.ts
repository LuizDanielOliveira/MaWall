import { BadRequestException } from '@nestjs/common';
import { PublicOrderPaymentIntent } from '@prisma/client';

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
  limits: { maxChangeCents: number; onlinePixEnabled: boolean },
): ResolvedPaymentIntent {
  const { paymentIntent } = input;

  if (paymentIntent === PublicOrderPaymentIntent.PIX_ONLINE) {
    if (!limits.onlinePixEnabled) {
      // Fechado na v1: sem `refund` no cliente do provedor, recusar um pedido
      // já pago viraria estorno manual no painel, com o cliente no telefone.
      throw new BadRequestException(
        'Pagamento pelo link ainda nao esta disponivel nesta loja',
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

  if (!Number.isInteger(tendered) || tendered <= 0) {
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
      `Esta loja leva troco de ate ${formatBrl(limits.maxChangeCents)}`,
    );
  }

  return {
    paymentIntent,
    cashTenderedCents: tendered,
    cashChangeCents: changeCents,
  };
}

/** Só para a mensagem de erro — o resto do sistema fala em centavos. */
function formatBrl(cents: number) {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(cents / 100);
}
