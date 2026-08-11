import type { OnlinePayment, PaymentIntent } from '../api.ts';
import { t } from '../strings.ts';

/**
 * PAGAR DENTRO DO SITE — quem decide e a loja, nunca esta tela.
 *
 * Tres estados que sao operacionalmente diferentes:
 *
 *   - `disabled`: a filial nao combinou pre-pagamento com ninguem. A opcao NAO
 *     EXISTE — nao aparece cinza, nao aparece com aviso: nao aparece. Mostrar
 *     um Pix que o servidor vai recusar e prometer ao cliente que ele resolveu
 *     o pagamento quando nao resolveu;
 *   - `offered`: escolha dele. Atrito zero para quem prefere pagar na entrega;
 *   - `required` ACIMA DE UM PISO: as outras formas somem e a tela explica por
 *     que, em uma frase. Exigir de todo mundo trocaria fraude por faturamento,
 *     e a perda seria invisivel (o pedido que nao aconteceu nao aparece em
 *     relatorio nenhum).
 *
 * A COMPARACAO E A MESMA DO SERVIDOR: `total > piso`, estritamente maior
 * (`public-order.service.ts`). Um `>=` aqui esconderia formas de pagamento que
 * o servidor aceita; um `>` la e `>=` aqui deixaria o cliente escolher dinheiro
 * e levar 400 depois de preencher tudo. Duas reguas para o mesmo limite e como
 * a tela e a regra divergem sem ninguem perceber.
 */
export type OnlinePixPolicy = {
  /** O cartao de Pix online aparece? */
  offered: boolean;
  /** Ele e a UNICA forma possivel para este valor? */
  mandatory: boolean;
  /** O piso que tornou obrigatorio — so faz sentido quando `mandatory`. */
  thresholdCents: number;
};

export function onlinePixPolicy(
  online: OnlinePayment | null | undefined,
  totalCents: number,
): OnlinePixPolicy {
  // Ausente = API mais antiga que esta tela (rollback, deploy pela metade). O
  // padrao seguro e o comportamento de sempre: paga na entrega.
  const mode = online?.pix ?? 'disabled';
  const thresholdCents = online?.requiredAboveCents ?? 0;

  if (mode === 'disabled') {
    return { offered: false, mandatory: false, thresholdCents };
  }

  return {
    offered: true,
    mandatory: mode === 'required' && totalCents > thresholdCents,
    thresholdCents,
  };
}

/** As formas de pagamento que ESTA loja aceita para ESTE valor, em ordem. */
export function intentsFor(policy: OnlinePixPolicy): PaymentIntent[] {
  if (policy.mandatory) return ['PIX_ONLINE'];
  const naEntrega: PaymentIntent[] = [
    'CASH_ON_DELIVERY',
    'CARD_ON_DELIVERY',
    'PIX_ON_DELIVERY',
  ];
  // O online vem PRIMEIRO quando existe: e o unico que termina o pedido agora,
  // e enterra-lo abaixo de tres cartoes o transformaria num recurso que so quem
  // rola a tela inteira descobre.
  return policy.offered ? ['PIX_ONLINE', ...naEntrega] : naEntrega;
}

export type PaymentCard = {
  intent: PaymentIntent;
  label: string;
  hint: string;
  glyph: 'cash' | 'card' | 'pix';
};

/**
 * OS CARTOES QUE A TELA DESENHA — lista fechada, montada aqui e nao no
 * componente.
 *
 * Nao e organizacao: e a unica forma de PROVAR o que aparece. Esta loja nao tem
 * renderizador de DOM nos testes (o gate de navegador do repositorio sobe
 * `apps/web` e nao a enxerga, §8.4), entao um cartao descrito dentro do JSX
 * seria um cartao que nenhum comando consegue conferir — e o cartao errado aqui
 * e o cliente achando que pagou quando o servidor vai recusar o pre-pagamento.
 *
 * Os nomes internos do enum dizem `ON_DELIVERY`, mas a MODALIDADE decide o que
 * o cliente le: numa retirada, "Cartao na entrega" promete um entregador que
 * nao vai sair.
 */
export function paymentCardsFor(
  policy: OnlinePixPolicy,
  pickup: boolean,
): PaymentCard[] {
  return intentsFor(policy).map((intent) => {
    if (intent === 'CARD_ON_DELIVERY') {
      return {
        intent,
        label: pickup ? t.payment.cardPickup : t.payment.card,
        hint: pickup ? t.payment.atPickup : t.payment.cardHint,
        glyph: 'card' as const,
      };
    }
    if (intent === 'PIX_ON_DELIVERY') {
      return {
        intent,
        label: pickup ? t.payment.pixPickup : t.payment.pix,
        hint: pickup ? t.payment.atPickup : t.payment.pixHint,
        glyph: 'pix' as const,
      };
    }
    if (intent === 'PIX_ONLINE') {
      return {
        intent,
        label: t.payment.pixOnline,
        hint: t.payment.pixOnlineHint,
        glyph: 'pix' as const,
      };
    }
    return {
      intent,
      label: t.payment.cash,
      hint: pickup ? t.payment.atPickup : t.payment.cashHint,
      glyph: 'cash' as const,
    };
  });
}

/**
 * A forma escolhida continua valendo depois de o valor mudar?
 *
 * O cliente escolhe "dinheiro" com R$ 80 na sacola, acrescenta uma sobremesa e
 * passa do piso da loja. Sem esta correcao ele so descobriria no envio, com o
 * formulario inteiro preenchido, por um 400 do servidor.
 */
export function coerceIntent(
  intent: PaymentIntent,
  policy: OnlinePixPolicy,
): PaymentIntent {
  const permitidas = intentsFor(policy);
  if (permitidas.includes(intent)) return intent;
  return permitidas[0];
}
