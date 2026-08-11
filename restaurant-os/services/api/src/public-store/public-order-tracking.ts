import {
  DeliveryStatus,
  OrderChannel,
  OrderStatus,
  PaymentChargeStatus,
  PublicOrderTicketStatus,
} from '@prisma/client';
import { sanitizeText } from './sanitize';

/**
 * A JORNADA QUE O CLIENTE VÊ — e a allow-list do que atravessa a fronteira.
 *
 * Módulo PURO de propósito: entra um retrato do que o banco disse, sai o corpo
 * do `GET /t/:token`. Sem Prisma, sem Nest, sem `Date.now()`. O motivo não é
 * elegância — é que este é o único ponto onde o domínio interno (o `Order` da
 * cozinha, a `DeliveryOrder` da Central) encosta numa resposta anônima. Com a
 * tradução espalhada pelo controller, a próxima refatoração que "só" acrescenta
 * um `select` vaza endereço, telefone do entregador ou id interno para um link
 * que circula em grupo de família. Aqui o vazamento tem de ser escrito à mão,
 * dentro de um tipo fechado, e o teste de conjunto exato quebra na hora.
 *
 * A ALLOW-LIST É ESTE ARQUIVO. `PublicTrackingView` tem seis campos e o
 * mapeador é a única fábrica deles. O que NÃO sai, e por quê:
 *
 *   - nome/telefone/placa do entregador → o link é compartilhado; rastrear
 *     pessoa exige política de privacidade que não começou;
 *   - endereço e coordenada → quem tem o link passaria a saber onde mora quem
 *     pediu, e o cliente já sabe o próprio endereço;
 *   - id interno do pedido e nome do operador → nada disso ajuda quem espera
 *     comida, e os dois são munição para engenharia social contra a loja.
 *
 * Sem mapa e sem geometria nesta primeira passada: a decisão está registrada em
 * `docs/plano-link-publico.md` (§8.2/K3) e é do dono, não de quem implementa.
 */

/**
 * O VOCABULÁRIO PÚBLICO. Sete degraus mais três desfechos.
 *
 * Os degraus são os do plano (§B2): o cliente sente `PRONTO` — principalmente
 * na retirada, onde ele é quem vai buscar. A modalidade decide a palavra do
 * quarto degrau (`PRONTO` na entrega, `PRONTO_PARA_RETIRAR` no balcão) e a
 * retirada termina ali.
 *
 * OS TRÊS DESFECHOS, E NÃO UM. O plano lista só `RECUSADO`, porque olhou o
 * caminho feliz e a recusa. O dado produz mais dois estados terminais hoje, e
 * colapsá-los em `RECUSADO` faria a tela mentir de um jeito caro:
 *
 *   - `EXPIRADO` é o ticket que ninguém revisou em 6 h. Dizer "a loja não pôde
 *     aceitar" nesse caso afirma uma decisão que não houve — e a frase de cada
 *     um manda o cliente fazer coisas diferentes (esperar contato x pedir de
 *     novo);
 *   - `CANCELADO` é o pedido interno cancelado depois do aceite. Sem ele a tela
 *     ficaria parada em "em preparo" para sempre, que é exatamente o defeito
 *     que o §B3 existe para fechar do lado da recusa. Desde a §C3a ele tem uma
 *     SEGUNDA origem, e nenhuma das duas e a loja recusando: a desistencia do
 *     proprio cliente antes da revisao — ver `CANCELADO_PELO_CLIENTE`.
 */
export const JOURNEY_STEPS = [
  'PENDING_REVIEW',
  'ACEITO',
  'EM_PREPARO',
  'PRONTO',
  'PRONTO_PARA_RETIRAR',
  'SAIU_PARA_ENTREGA',
  'ENTREGUE',
  'RECUSADO',
  'EXPIRADO',
  'CANCELADO',
] as const;

export type JourneyStep = (typeof JOURNEY_STEPS)[number];

/**
 * QUEM "REVISOU" O TICKET QUANDO QUEM DESISTIU FOI O CLIENTE (C3a).
 *
 * `PublicOrderTicketStatus` tem quatro valores e nenhum deles e "cancelado" —
 * acrescentar um exigiria migracao do enum, que e artefato de valor unico e
 * pertence a outra frente (§8.3 do plano). Entao o cancelamento do cliente
 * grava o desfecho que ja existe (`REJECTED`, que significa "morreu sem virar
 * comida") e MARCA O AUTOR em `reviewedBy`.
 *
 * `reviewedBy` e o campo certo para isso, e nao um remendo: ele responde "quem
 * decidiu este ticket", a resposta aqui e "o proprio cliente", e o campo ja
 * carrega um sentinela do mesmo tipo (`auto-accept`, do aceite automatico).
 * `reviewedBy` de operador e sempre um UUID de usuario, entao nao ha colisao
 * possivel.
 *
 * A MARCA NAO E COSMETICA. Sem ela o cliente que cancelou abriria a tela de
 * acompanhamento e leria "A loja nao pode aceitar seu pedido" com um motivo
 * escrito por ninguem — o sistema culpando a loja por uma decisao do cliente.
 * O escritor esta em `public-order-inbox.service.ts`; o leitor, logo abaixo.
 * Os dois moram no mesmo arquivo de proposito: separados, a proxima correcao
 * iria para um so.
 */
export const CANCELADO_PELO_CLIENTE = 'customer-cancel';

/**
 * O que fica gravado em `rejectReason` no cancelamento do cliente.
 *
 * NAO viaja para a tela do cliente (a projecao so devolve `rejectReason` no
 * desfecho `RECUSADO`); existe para a fila do operador, que le a mesma coluna.
 * Sem a frase, o ticket sumiria da caixa de entrada como "recusado" sem motivo
 * nenhum e o proximo turno procuraria o colega que recusou em silencio.
 */
export const MOTIVO_CANCELAMENTO_DO_CLIENTE =
  'Cancelado pelo cliente pelo link, antes da revisao da loja';

/** Janela prometida, em ISO-8601. Duas pontas ou nenhuma. */
export type PromisedWindow = { from: string; to: string };

/**
 * O PAGAMENTO ONLINE na língua do cliente. Quatro palavras, e cada uma manda
 * fazer uma coisa diferente: esperar, nada, pagar de novo, conferir a volta do
 * dinheiro. O ledger interno tem seis estados e mais um jornal de estorno —
 * nada disso atravessa: `SETTLED` é "pago" para quem pediu, e a diferença entre
 * pago e conciliado é problema do caixa, não de quem está com fome.
 */
export type PublicPaymentStatus = 'PENDING' | 'PAID' | 'EXPIRED' | 'REFUNDED';

/** O corpo inteiro do `GET /t/:token`. Seis campos, nem um a mais. */
export type PublicTrackingView = {
  journeyStep: JourneyStep;
  promisedWindow: PromisedWindow | null;
  totalCents: number;
  placedAt: string;
  rejectReason: string | null;
  /** `null` quando o pedido não tem cobrança online — o caso comum. */
  paymentStatus: PublicPaymentStatus | null;
};

/**
 * O retrato que o controller lê do banco. Cada peça é opcional porque cada uma
 * pode legitimamente não existir: ticket não aceito não tem `Order`; retirada
 * não tem corrida; e entrega aceita sem coordenada confirmada TAMBÉM não tem
 * corrida (o furo A1 do plano) — a jornada precisa continuar honesta nos três
 * casos, em vez de travar esperando uma linha que nunca vai nascer.
 */
export type TrackingSnapshot = {
  ticket: {
    status: PublicOrderTicketStatus;
    channel: OrderChannel;
    totalCents: number;
    createdAt: Date;
    reviewedAt: Date | null;
    rejectReason: string | null;
    /**
     * Quem decidiu o ticket. Entra no retrato SO para distinguir a recusa da
     * loja do cancelamento do cliente (ver `CANCELADO_PELO_CLIENTE`) — e nunca
     * atravessa para a resposta: e um id de usuario da loja.
     *
     * Opcional porque quem monta o retrato de um ticket ainda em
     * `PENDING_REVIEW` nao tem o que preencher, e um campo obrigatorio ali
     * viraria `null` digitado a mao em toda chamada.
     */
    reviewedBy?: string | null;
  };
  order: { status: OrderStatus } | null;
  delivery: {
    status: DeliveryStatus;
    promisedAt: Date | null;
    promisedDeadlineAt: Date | null;
  } | null;
  /** Faixa de preparo da filial, usada quando não há promessa congelada. */
  prepMinutes: { min: number; max: number } | null;
  /** A cobrança do pré-pagamento, quando o pedido teve uma. */
  charge: { status: PaymentChargeStatus; paidAt: Date | null } | null;
};

/** Teto de gravação do motivo (`public-order-inbox.service.ts`), repetido aqui. */
export const REJECT_REASON_MAX = 280;

export function projectPublicTracking(
  snapshot: TrackingSnapshot,
): PublicTrackingView {
  const step = journeyStepOf(snapshot);

  // A ORDEM DAS CHAVES É PARTE DO CONTRATO: a prova do storefront compara
  // `Object.keys(body)` com a lista inteira, e é assim que uma chave nova
  // acrescentada "só para a tela" derruba o teste em vez de estrear em
  // produção.
  return {
    journeyStep: step,
    promisedWindow: promisedWindowOf(snapshot, step),
    totalCents: snapshot.ticket.totalCents,
    placedAt: snapshot.ticket.createdAt.toISOString(),
    // Só no desfecho que tem motivo. Motivo em pedido aceito seria resto de
    // uma recusa anterior do mesmo ticket aparecendo por baixo do aceite.
    rejectReason:
      step === 'RECUSADO'
        ? publicRejectReason(snapshot.ticket.rejectReason)
        : null,
    paymentStatus: publicPaymentStatus(snapshot.charge),
  };
}

/**
 * O ESTADO DA COBRANÇA, traduzido para o que o cliente precisa FAZER.
 *
 * `SETTLED` é `PAID`: o dinheiro entrou e a diferença (conciliado com a conta
 * do caixa) não muda nada para quem pediu.
 *
 * `CANCELLED` é o estado ambíguo e por isso `paidAt` decide. Cobrança cancelada
 * DEPOIS de paga é estorno — o dinheiro está voltando, e a tela precisa dizer
 * isso ou o cliente liga achando que perdeu. Cancelada sem nunca ter sido paga
 * é um código morto, e para o cliente é indistinguível de vencido: nos dois
 * casos aquele Pix não serve mais.
 *
 * `FAILED` cai no mesmo balde de vencido pela mesma régua: o que o cliente faz
 * é combinar o pagamento com a loja, não descobrir qual erro o provedor deu.
 */
export function publicPaymentStatus(
  charge: TrackingSnapshot['charge'],
): PublicPaymentStatus | null {
  if (!charge) return null;
  switch (charge.status) {
    case PaymentChargeStatus.PAID:
    case PaymentChargeStatus.SETTLED:
      return 'PAID';
    case PaymentChargeStatus.PENDING:
      return 'PENDING';
    case PaymentChargeStatus.CANCELLED:
      return charge.paidAt ? 'REFUNDED' : 'EXPIRED';
    default:
      return 'EXPIRED';
  }
}

/**
 * Onde o pedido está, na língua do cliente.
 *
 * A ordem das perguntas é a regra: primeiro o que o TICKET decidiu (é ele quem
 * sabe se houve recusa, expiração ou aceite), depois o pedido interno, e a
 * corrida só entra para dizer que a comida saiu da loja.
 */
export function journeyStepOf(snapshot: TrackingSnapshot): JourneyStep {
  const { ticket, order, delivery } = snapshot;

  if (ticket.status === PublicOrderTicketStatus.REJECTED) {
    // A MESMA LINHA DO BANCO, DUAS HISTORIAS DIFERENTES. `REJECTED` com a marca
    // do cliente e desistencia dele; sem a marca e decisao da loja. Colapsar as
    // duas em "RECUSADO" faria a tela dizer "a loja nao pode aceitar" para quem
    // apertou Cancelar — e o cliente ligaria para reclamar de uma recusa que
    // nao houve.
    return ticket.reviewedBy === CANCELADO_PELO_CLIENTE
      ? 'CANCELADO'
      : 'RECUSADO';
  }
  if (ticket.status === PublicOrderTicketStatus.EXPIRED) return 'EXPIRADO';
  if (ticket.status === PublicOrderTicketStatus.PENDING_REVIEW) {
    return 'PENDING_REVIEW';
  }

  // Aceito, mas o pedido interno não veio: ou o `orderId` ainda não foi ligado,
  // ou alguém apagou o pedido. Nos dois casos "aceito" é a última coisa
  // verdadeira que dá para dizer — inventar preparo aqui seria prometer uma
  // cozinha que ninguém consultou.
  if (!order) return 'ACEITO';

  if (order.status === OrderStatus.CANCELLED) return 'CANCELADO';

  const pickup = ticket.channel !== OrderChannel.DELIVERY;

  /*
   * A CORRIDA VENCE A COZINHA quando a comida já saiu — e só aí.
   *
   * Corrida CANCELADA não é pedido cancelado: a Central pode cancelar a corrida
   * e a loja refazer o despacho, e hoje ninguém sequer escreve esse estado
   * (§C3/F1 do plano). Quem decide o desfecho do cliente é o pedido interno,
   * conferido logo acima.
   */
  if (delivery) {
    if (delivery.status === DeliveryStatus.DELIVERED) return 'ENTREGUE';
    if (delivery.status === DeliveryStatus.DISPATCHED) {
      return 'SAIU_PARA_ENTREGA';
    }
  }

  switch (order.status) {
    case OrderStatus.DELIVERED:
      return 'ENTREGUE';
    case OrderStatus.READY:
      return pickup ? 'PRONTO_PARA_RETIRAR' : 'PRONTO';
    case OrderStatus.PARTIALLY_READY:
    case OrderStatus.IN_PREPARATION:
      return 'EM_PREPARO';
    default:
      // DRAFT e SENT: a comanda existe e a praça ainda não pegou o item.
      return 'ACEITO';
  }
}

/**
 * A JANELA PROMETIDA — congelada quando existe, derivada quando não.
 *
 * A promessa congelada (`promisedAt`/`promisedDeadlineAt` da corrida) é a
 * fonte preferida: é o número que a loja assumiu no aceite e o mesmo que a
 * pontualidade mede. Enquanto os escritores dela não existirem (§A3/F5 — hoje
 * NENHUMA linha do storefront os escreve, conferido por grep), a janela sai da
 * faixa de preparo da filial ancorada no instante do aceite: é exatamente o que
 * o cliente já leu na loja ("Pronto em 20–40 min"), só que contado a partir de
 * quando a loja assumiu o pedido em vez de flutuar com o relógio de quem olha.
 *
 * `null` antes do aceite e nos desfechos, porque nesses estados não há promessa
 * nenhuma — e uma janela em pedido recusado seria a tela mandando esperar.
 */
export function promisedWindowOf(
  snapshot: TrackingSnapshot,
  step: JourneyStep = journeyStepOf(snapshot),
): PromisedWindow | null {
  if (snapshot.ticket.status !== PublicOrderTicketStatus.ACCEPTED) return null;
  if (step === 'CANCELADO') return null;

  const base = snapshot.ticket.reviewedAt ?? null;
  const frozen = snapshot.delivery?.promisedDeadlineAt ?? null;
  const prep = snapshot.prepMinutes;

  const from =
    base && prep ? new Date(base.getTime() + prep.min * 60_000) : null;
  const to =
    frozen ??
    (base && prep ? new Date(base.getTime() + prep.max * 60_000) : null);

  if (!from || !to) return null;

  // Promessa congelada mais apertada que o piso do preparo produziria uma
  // janela invertida na tela ("entre 19:40 e 19:20"). Quem manda é a promessa.
  return {
    from: (from > to ? to : from).toISOString(),
    to: to.toISOString(),
  };
}

/**
 * O MOTIVO DA RECUSA, tratado na SAÍDA — que é a única chance que existe.
 *
 * O texto é escrito por um operador autenticado e gravado cru: `reject()` faz
 * `trim().slice(0, 280)` e nada mais. A casa sanitiza na entrada justamente
 * porque há vários consumidores, mas essa gravação não passa por
 * `sanitizeText`, e este arquivo não pode consertar aquele — então trata aqui,
 * antes de o texto virar tela de cliente, mensagem de WhatsApp (§B4) ou linha
 * de comanda.
 *
 * REMOVE a marcação em vez de escapá-la em entidades: o consumidor não é
 * necessariamente HTML — o storefront é React, que escaparia de novo e
 * mostraria `&lt;b&gt;` literal ao cliente. Sem `<` nem `>` no texto, nenhum
 * consumidor pode ser enganado, e a frase continua legível.
 *
 * Reusa `sanitizeText`, e com ela vem a remoção de URL. É perda declarada: um
 * "peça pelo nosso site" perde o endereço. Um segundo sanitizador aqui seria
 * uma segunda verdade sobre o que é texto seguro nesta fronteira, e a próxima
 * correção iria para um só dos dois.
 */
export function publicRejectReason(raw: string | null): string | null {
  if (!raw) return null;
  const cleaned = sanitizeText(
    // Tag inteira primeiro (`<b>x</b>` vira `x`), depois qualquer sinal solto
    // que tenha sobrado — senão `<script` sem fechamento atravessaria.
    raw.replace(/<[^>]*>/g, ' ').replace(/[<>]/g, ' '),
    REJECT_REASON_MAX,
  );
  return cleaned.length > 0 ? cleaned : null;
}
