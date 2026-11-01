import type {
  OnDeliveryPayment,
  OnlineCardPayment,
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

  return {
    offered: mode !== 'disabled',
    mandatory: (online?.prepaymentRequired === true || mode === 'required') &&
      totalCents > thresholdCents,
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
/**
 * O CARTAO ONLINE, DEPOIS DE PASSAR PELA REGRA DE FALHA FECHADA.
 *
 * `offered` aqui nao repete `mode === 'offered'` do servidor: ele e a conjuncao
 * de tudo que precisa existir para o formulario poder ser desenhado sem mentir
 * para o cliente. Faltando qualquer peca, a opcao NAO APARECE — e nao aparece
 * cinza, nem com aviso: quem paga com cartao e nao encontra a opcao paga de
 * outro jeito; quem encontra a opcao, digita os dezesseis digitos e leva um
 * erro no fim, fecha a aba.
 *
 * As pecas:
 *   - a filial ligou (`mode === 'offered'`);
 *   - o TRILHO e um que esta loja sabe operar. Ver `CARD_PROVIDER` abaixo;
 *   - existe chave PUBLICA. Sem ela nao ha como tokenizar no navegador, e a
 *     unica alternativa seria o numero do cartao passar pelo nosso servidor —
 *     que e exatamente o que esta frente inteira existe para impedir.
 *
 * SUMIU A TERCEIRA PECA ANTIGA: "se a filial exige 3-D Secure, existe sessao
 * 3DS". Ela era verdadeira no trilho do PagBank, onde a autenticacao era pedida
 * ANTES da cifra e sem sessao nao havia com que autenticar. No Mercado Pago o
 * desafio volta na RESPOSTA da cobranca, entao nao ha nada para exigir aqui —
 * e uma guarda que exigisse uma sessao que ninguem mais emite desligaria o
 * cartao de todas as filiais, em silencio, com a aparencia de rigor.
 */

/**
 * O UNICO TRILHO QUE ESTA LOJA SABE TOKENIZAR.
 *
 * Constante, comparada com `===`, e sem `default`. O desenho e de falha
 * FECHADA por um cenario concreto e caro: durante a migracao convivem filiais
 * ja no Mercado Pago e envelopes antigos sem `provider`. Um `??` generoso aqui
 * — "sem provider? deve ser o de sempre" — carregaria o SDK do PagBank contra
 * a chave publica de uma conta do Mercado Pago. O cartao seria recusado no
 * ultimo toque, sem mensagem util, e a filial passaria dias achando que o
 * problema e do cliente.
 *
 * Nao oferecer cartao custa uma venda. Oferecer o cartao errado custa a venda
 * TAMBEM, mais a confianca de quem digitou dezesseis digitos a toa.
 */
export const CARD_PROVIDER = 'mercadopago';
/** O segundo trilho: a conta PagBank do restaurante, cifra no navegador. */
export const PAGBANK_CARD_PROVIDER = 'pagbank';
const CARD_PROVIDERS: readonly string[] = [CARD_PROVIDER, PAGBANK_CARD_PROVIDER];

export type OnlineCardPolicy = {
  offered: boolean;
  /** `'none'` quando a loja nao oferece cartao — ver `CARD_OFF`. */
  provider: typeof CARD_PROVIDER | typeof PAGBANK_CARD_PROVIDER | 'none';
  /** Chave publica DA CONTA DA FILIAL QUE RECEBE. */
  publicKey: string;
  /** Sempre >= 1 depois de normalizado: `0` do servidor vira `1` (a vista). */
  maxInstallments: number;
  minInstallmentCents: number;
};

/** Nunca oferecido, e o valor que todo caminho de ausencia devolve. */
const CARD_OFF: OnlineCardPolicy = Object.freeze({
  offered: false,
  provider: 'none',
  publicKey: '',
  maxInstallments: 1,
  minInstallmentCents: 0,
});

export function onlineCardPolicy(
  card: OnlineCardPayment | null | undefined,
): OnlineCardPolicy {
  if (!card || card.mode !== 'offered') return CARD_OFF;
  // `trim` antes da comparacao porque um espaco no fim de uma variavel de
  // ambiente e o defeito mais banal que existe, e aqui ele desligaria o cartao
  // de uma filial inteira sem deixar sintoma.
  const provider = (card.provider ?? '').trim();
  if (!CARD_PROVIDERS.includes(provider)) return CARD_OFF;
  const publicKey = (card.publicKey ?? '').trim();
  if (!publicKey) return CARD_OFF;
  return {
    offered: true,
    provider: provider as typeof CARD_PROVIDER | typeof PAGBANK_CARD_PROVIDER,
    publicKey,
    // `Math.max(1, ...)` e o unico tratamento: uma filial que gravou `0` quis
    // dizer "a vista", nao "nenhuma forma de pagar".
    maxInstallments: Math.max(
      1,
      Math.min(12, Math.trunc(card.maxInstallments) || 1),
    ),
    minInstallmentCents: Math.max(0, Math.trunc(card.minInstallmentCents) || 0),
  };
}

export type PaymentPolicy = OnlinePixPolicy & {
  unavailable?: boolean;
  /**
   * A politica de cartao online. SEMPRE presente depois de `paymentPolicy`, e
   * opcional so para caber num chamador que so tem a metade do Pix em maos —
   * nesse caso ausente significa DESLIGADO, como todo o resto aqui.
   */
  card?: OnlineCardPolicy;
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
  /**
   * AS TRES FORMAS CLASSICAS DA PORTA — dinheiro, cartao e Pix na entrega.
   *
   * Opcionais, e ausente significa LIGADO. E o oposto do vale logo acima, e o
   * oposto de propósito: o vale e forma NOVA, que a loja so pode prometer se
   * combinou com a operadora; estas tres ja estavam vendendo em toda filial
   * antes de existir interruptor. Ausente e o caso concreto de uma API anterior
   * a esta frente, e naquele mundo a loja aceita as tres — tratar a ausencia
   * como desligado apagaria TODA forma de pagamento da tela num rollback
   * parcial, e o cliente veria uma lista vazia sem nada para tocar.
   */
  cash?: boolean;
  cardOnDelivery?: boolean;
  pixOnDelivery?: boolean;
};

/** As duas metades da politica, montadas de uma vez a partir da loja. */
export function paymentPolicy(
  online: OnlinePayment | null | undefined,
  onDelivery: OnDeliveryPayment | null | undefined,
  totalCents: number,
): PaymentPolicy {
  return {
    ...onlinePixPolicy(online, totalCents),
    unavailable: online?.unavailable === true,
    card: onlineCardPolicy(online?.card),
    voucher: onDelivery?.voucher === true,
    // `!== false` e nao `=== true`: ausente precisa continuar significando
    // ligado. Ver o comentario dos tres campos em `PaymentPolicy`.
    cash: onDelivery?.cash !== false,
    cardOnDelivery: onDelivery?.card !== false,
    pixOnDelivery: onDelivery?.pix !== false,
  };
}

/** As formas de pagamento que ESTA loja aceita para ESTE valor, em ordem. */
export function intentsFor(policy: PaymentPolicy): PaymentIntent[] {
  if (policy.unavailable) return [];
  /*
   * AS DUAS FORMAS QUE TERMINAM O PAGAMENTO AGORA, na ordem em que a loja quer
   * ser paga: Pix primeiro.
   *
   * Nao e preferencia estetica. O Pix cai na conta na hora, sem taxa de
   * adquirente e sem contestacao; o cartao custa percentual, antecipacao e o
   * risco do chargeback, que e do lojista. Enterrar o Pix abaixo do cartao
   * transferiria margem da loja para a bandeira em cada pedido, por causa de
   * uma ordem de lista.
   */
  const online: PaymentIntent[] = [];
  if (policy.offered) online.push('PIX_ONLINE');
  if (policy.card?.offered) online.push('CARD_ONLINE');

  /*
   * O PRE-PAGAMENTO EXIGIDO APAGA O QUE SE PAGA NA PORTA — e so isso.
   *
   * A exigencia da filial e sobre o dinheiro entrar ANTES, nao sobre ser Pix:
   * devolver so `['PIX_ONLINE']` aqui esconderia o cartao de quem esta acima
   * do piso, que e justamente o pedido caro — aquele que o cliente mais quer
   * parcelar e o que mais dói perder.
   */
  if (policy.mandatory) return online;

  /*
   * A PORTA DEIXOU DE SER UMA LISTA FIXA.
   *
   * Ate esta frente as tres estavam cravadas aqui, e o comentario do contrato
   * dizia por que: elas "estao sempre disponiveis". Uma loja pode decidir que
   * nao — que so recebe pago dentro do link, sem troco na rua e sem maquininha
   * com o entregador. Mantida a lista fixa, a tela ofereceria dinheiro, o
   * cliente escolheria, preencheria endereco e telefone e levaria a recusa do
   * servidor no envio: a venda perdida no ultimo toque, que e a pior forma de
   * perde-la.
   *
   * `!== false` em `paymentPolicy` ja garante que uma API antiga continua
   * entregando as tres.
   */
  const naEntrega: PaymentIntent[] = [];
  if (policy.cash !== false) naEntrega.push('CASH_ON_DELIVERY');
  if (policy.cardOnDelivery !== false) naEntrega.push('CARD_ON_DELIVERY');
  if (policy.pixOnDelivery !== false) naEntrega.push('PIX_ON_DELIVERY');
  /*
   * O VALE ENTRA DEPOIS DO CARTAO, e nao no fim.
   *
   * Ele e vizinho do cartao na cabeca de quem paga — os dois passam pela mesma
   * maquininha, com senha —, entao e ali que o olho procura. Jogado abaixo do
   * Pix ele viraria a quarta linha de uma lista que a maioria para de ler na
   * segunda, e o cliente de almoco de dia util e exatamente quem tem pressa.
   */
  if (policy.voucher) {
    /*
     * DEPOIS DO CARTAO, e nao mais no indice 2 fixo.
     *
     * O indice literal so estava certo enquanto a lista da porta tinha as tres
     * formas sempre, nesta ordem. Com as tres podendo faltar, `splice(2, …)`
     * poe o vale em qualquer lugar — inclusive antes do dinheiro numa loja que
     * so desligou o cartao. A ancora e o VIZINHO: o vale e irmao do cartao na
     * cabeca de quem paga (mesma maquininha, mesma senha), e e ali que o olho
     * procura. Sem cartao na lista, ele vai para o fim, que continua sendo
     * depois de tudo que se paga na porta.
     */
    const depoisDoCartao = naEntrega.indexOf('CARD_ON_DELIVERY');
    if (depoisDoCartao === -1) naEntrega.push('VOUCHER_ON_DELIVERY');
    else naEntrega.splice(depoisDoCartao + 1, 0, 'VOUCHER_ON_DELIVERY');
  }
  // O online vem PRIMEIRO quando existe: e o unico que termina o pedido agora,
  // e enterra-lo abaixo de tres cartoes o transformaria num recurso que so quem
  // rola a tela inteira descobre.
  return [...online, ...naEntrega];
}

export type PaymentCard = {
  intent: PaymentIntent;
  label: string;
  hint: string;
  /**
   * `card-online` e um desenho PROPRIO, e nao o mesmo retangulo de
   * `CARD_ON_DELIVERY`.
   *
   * Pela mesma razao que o vale ganhou talher: dois cartoes identicos
   * empilhados fazem o olho pular a linha, e aqui a linha pulada e a diferenca
   * entre pagar agora e pagar na porta — a confusao mais cara desta tela, e a
   * unica que termina com o entregador cobrando de novo um pedido ja pago.
   */
  glyph: 'cash' | 'card' | 'card-online' | 'pix' | 'voucher';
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
        // A API informa a modalidade, mas nao quais bandeiras esta loja aceita.
        // O rotulo nao pode prometer uma bandeira sem configuracao verificavel.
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
    if (intent === 'CARD_ONLINE') {
      return {
        intent,
        label: t.payment.cardOnline,
        /*
         * A DICA MUDA COM O PARCELAMENTO, e nao e enfeite: "em ate 6x" e a
         * informacao que decide a compra de um pedido grande, e ela precisa
         * estar no CARD, antes do toque — descobri-la so depois de abrir o
         * formulario e descobrir tarde demais para quem ja escolheu Pix.
         *
         * `policy.card` pode faltar num chamador que so tem a metade do Pix;
         * nesse mundo esta forma nem entra na lista, entao o `?? 1` aqui e
         * defesa de tipo, nao um caso real.
         */
        hint:
          (policy.card?.maxInstallments ?? 1) > 1
            ? t.payment.cardOnlineInstallmentsHint(policy.card!.maxInstallments)
            : t.payment.cardOnlineHint,
        glyph: 'card-online' as const,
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
  // Os dois que NAO dependem da modalidade: quem paga agora ja pagou, seja para
  // buscar no balcao ou receber em casa.
  if (intent === 'PIX_ONLINE') return t.payment.pixOnline;
  if (intent === 'CARD_ONLINE') return t.payment.cardOnlinePlaced;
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
  intent: PaymentIntent | null,
  policy: PaymentPolicy,
): PaymentIntent | null {
  const permitidas = intentsFor(policy);
  if (intent !== null && permitidas.includes(intent)) return intent;
  return permitidas[0] ?? null;
}

/** Describe the selected flow without claiming that a payment already happened. */
export function paymentTimingNote(intent: PaymentIntent | null, pickup: boolean): string {
  if (intent === 'PIX_ONLINE') return t.checkout.pixTiming;
  if (intent === 'CARD_ONLINE') return t.checkout.cardTiming;
  if (intent === null) return t.payment.noneAvailable;
  return pickup ? t.checkout.pickupPaymentTiming : t.checkout.deliveryPaymentTiming;
}
