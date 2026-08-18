import type {
  OnDeliveryPayment,
  OnlinePayment,
  PaymentIntent,
} from '../api.ts';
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

/**
 * A POLITICA INTEIRA DE PAGAMENTO DESTA LOJA — o online e o que rola na porta.
 *
 * Sao dois assuntos e por isso duas origens no payload (`onlinePayment` e
 * `onDeliveryPayment`), mas UMA politica para a tela: quem desenha os cartoes
 * precisa das duas respostas ao mesmo tempo, e passar dois objetos separados
 * por quatro niveis de componente e como um dos dois chega desatualizado.
 */
export type PaymentPolicy = OnlinePixPolicy & {
  /**
   * A loja recebe vale-refeicao na porta?
   *
   * OPCIONAL, e ausente significa DESLIGADO. Ausente e o caso real de uma API
   * anterior a esta frente (rollback, deploy pela metade), e tambem o de um
   * chamador que so tem a politica de Pix em maos. Nos dois, oferecer vale
   * mandaria o entregador ate a porta para descobrir la que a maquininha da
   * loja recusa — com a comida ja na mao do cliente.
   */
  voucher?: boolean;
};

/** As duas metades da politica, montadas de uma vez a partir da loja. */
export function paymentPolicy(
  online: OnlinePayment | null | undefined,
  onDelivery: OnDeliveryPayment | null | undefined,
  totalCents: number,
): PaymentPolicy {
  return {
    ...onlinePixPolicy(online, totalCents),
    voucher: onDelivery?.voucher === true,
  };
}

/** As formas de pagamento que ESTA loja aceita para ESTE valor, em ordem. */
export function intentsFor(policy: PaymentPolicy): PaymentIntent[] {
  if (policy.mandatory) return ['PIX_ONLINE'];
  const naEntrega: PaymentIntent[] = [
    'CASH_ON_DELIVERY',
    'CARD_ON_DELIVERY',
    'PIX_ON_DELIVERY',
  ];
  /*
   * O VALE ENTRA DEPOIS DO CARTAO, e nao no fim.
   *
   * Ele e vizinho do cartao na cabeca de quem paga — os dois passam pela mesma
   * maquininha, com senha —, entao e ali que o olho procura. Jogado abaixo do
   * Pix ele viraria a quarta linha de uma lista que a maioria para de ler na
   * segunda, e o cliente de almoco de dia util e exatamente quem tem pressa.
   */
  if (policy.voucher) {
    naEntrega.splice(2, 0, 'VOUCHER_ON_DELIVERY');
  }
  // O online vem PRIMEIRO quando existe: e o unico que termina o pedido agora,
  // e enterra-lo abaixo de tres cartoes o transformaria num recurso que so quem
  // rola a tela inteira descobre.
  return policy.offered ? ['PIX_ONLINE', ...naEntrega] : naEntrega;
}

export type PaymentCard = {
  intent: PaymentIntent;
  label: string;
  hint: string;
  glyph: 'cash' | 'card' | 'pix' | 'voucher';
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
  policy: PaymentPolicy,
  pickup: boolean,
): PaymentCard[] {
  return intentsFor(policy).map((intent) => {
    if (intent === 'VOUCHER_ON_DELIVERY') {
      return {
        intent,
        // As BANDEIRAS no rotulo, e nao so "Vale-refeicao": ninguem diz "vou
        // pagar com vale-refeicao", diz "tem Sodexo?". O cliente procura o
        // nome do cartao que esta na carteira dele.
        label: t.payment.voucher,
        hint: pickup ? t.payment.atPickup : t.payment.voucherHint,
        glyph: 'voucher' as const,
      };
    }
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
 * O NOME DA FORMA ESCOLHIDA, na tela de confirmação.
 *
 * MORA AQUI, e não dentro de `App.tsx`, por uma falha real encontrada ao
 * acrescentar o vale-refeição: a versão anterior vivia no componente, tratava
 * três intenções com `if` e devolvia "Pix na entrega" no `return` final. Uma
 * forma nova que ninguém lembrasse de tratar não quebrava nada — ela saía como
 * Pix na confirmação de um pedido que ia ser pago de outro jeito, e o cliente
 * só descobria a divergência com o entregador na porta.
 *
 * Num módulo puro a cobertura vira comando: o teste percorre todas as intenções
 * que `intentsFor` consegue produzir e exige um nome distinto para cada uma.
 * Dentro do `.tsx` isso era impossível — esta loja não tem renderizador de DOM
 * nos testes e o gate de navegador do repositório sobe `apps/web`, não ela.
 */
export function paymentLabelOf(intent: PaymentIntent, pickup: boolean): string {
  if (intent === 'CASH_ON_DELIVERY') return t.payment.cash;
  // O unico que NAO depende da modalidade: quem paga agora ja pagou, seja para
  // buscar no balcao ou receber em casa.
  if (intent === 'PIX_ONLINE') return t.payment.pixOnline;
  if (intent === 'CARD_ON_DELIVERY') {
    return pickup ? t.payment.cardPickup : t.payment.card;
  }
  // Sem as bandeiras aqui: quem ja escolheu nao precisa mais reconhecer o
  // cartao da carteira, precisa de uma linha curta que confirme a escolha.
  if (intent === 'VOUCHER_ON_DELIVERY') return t.payment.voucherPlaced;
  return pickup ? t.payment.pixPickup : t.payment.pix;
}

/**
 * A forma escolhida continua valendo depois de o valor mudar?
 *
 * O cliente escolhe "dinheiro" com R$ 80 na sacola, acrescenta uma sobremesa e
 * passa do piso da loja. Sem esta correcao ele so descobriria no envio, com o
 * formulario inteiro preenchido, por um 400 do servidor.
 *
 * Vale o mesmo para o vale-refeicao numa aba velha: a loja desligou a forma
 * enquanto o cliente montava a sacola, e a escolha dele volta para a primeira
 * que a loja ainda aceita em vez de virar um 400 no envio.
 */
export function coerceIntent(
  intent: PaymentIntent,
  policy: PaymentPolicy,
): PaymentIntent {
  const permitidas = intentsFor(policy);
  if (permitidas.includes(intent)) return intent;
  return permitidas[0];
}
