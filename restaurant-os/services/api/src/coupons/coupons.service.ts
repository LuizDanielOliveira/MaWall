import {
  ConflictException,
  Injectable,
  Logger,
  UnprocessableEntityException,
} from '@nestjs/common';
import { CouponType, Prisma, PublicOrderTicketStatus } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import {
  COUPON_REFUSAL,
  decideCoupon,
  normalizeCouponCode,
  type CouponFulfillment,
  type CouponRefusal,
  type CouponSnapshot,
} from './coupon-rules';

/** As colunas que `decideCoupon` le. Uma lista so, usada nas duas consultas. */
const COUPON_FIELDS = {
  id: true,
  code: true,
  type: true,
  active: true,
  percentOff: true,
  amountOffCents: true,
  minSubtotalCents: true,
  startsAt: true,
  endsAt: true,
  maxRedemptions: true,
  maxRedemptionsPerPhone: true,
  redeemedCount: true,
  appliesToPickup: true,
  appliesToDelivery: true,
  /*
   * OS DOIS DA LOJA APP v5 que decidem ANTES de `decideCoupon`: a quem o cupom
   * pertence (recompensa do clube presa a uma conta — S-13) e se ele so vale
   * no primeiro pedido (S-05). Nenhum dos dois entra em `CouponSnapshot`, que
   * continua sendo a regra pura de dinheiro; eles sao regras de IDENTIDADE e
   * moram no servico, que e quem enxerga conta, telefone e IP.
   */
  storeCustomerAccountId: true,
  firstOrderOnly: true,
  rewardProductId: true,
} as const;

export type CouponScope = { tenantId: string; branchId: string };

/**
 * A janela em que o MESMO IP conta como "a mesma pessoa" para `firstOrderOnly`
 * sem login (S-05). O telefone digitado e trocavel de graca; o IP e a segunda
 * amarra, curta de proposito: CGNAT compartilha endereco, e 24 h e o bastante
 * para o laco de "primeiro pedido" em serie nao render nada.
 */
const FIRST_ORDER_IP_WINDOW_MS = 24 * 3_600_000;

/**
 * Ticket que NUNCA virou pedido nao gasta o "primeiro pedido" de ninguem:
 * recusado pela loja, vencido sem revisao ou desfeito pelo proprio cliente.
 */
const TICKETS_THAT_NEVER_HAPPENED = [
  PublicOrderTicketStatus.REJECTED,
  PublicOrderTicketStatus.EXPIRED,
  PublicOrderTicketStatus.CANCELLED_BY_CUSTOMER,
];

/**
 * O cupom aplicado, como o storefront o mostra e como o token o congela.
 *
 * `rule` viaja para a TELA de proposito. Nao e vazamento: quem esta lendo isso
 * ja provou conhecer o codigo, e sem a regra a tela nao consegue recalcular o
 * desconto quando o cliente acrescenta uma sobremesa depois de aplicar o cupom
 * — ela teria de pedir outra cotacao a cada toque no "+", e cotacao de entrega
 * custa geocoder e roteador PAGOS a cada chamada. O numero que vale continua
 * sendo o que o servidor recalcula no envio, contra o subtotal de verdade.
 */
export type AppliedCoupon = {
  couponId: string;
  code: string;
  discountCents: number;
  rule: {
    type: CouponType;
    percentOff: number | null;
    amountOffCents: number | null;
    minSubtotalCents: number;
    rewardProductId?: string;
  };
};

/**
 * O cupom que estava no token deixou de valer entre a cotacao e o envio.
 *
 * 422 e nao 400 pelo mesmo motivo do token de entrega vencido (ver
 * `PublicOrderService.requireQuote`): o corpo esta sintaticamente correto e a
 * sacola esta certa. O que nao se sustenta e o cupom — e a tela precisa mandar
 * o cliente para o campo do cupom, nao para a lista de itens.
 */
export class CouponUnavailableException extends UnprocessableEntityException {
  constructor() {
    super({
      code: 'PUBLIC_COUPON_UNAVAILABLE',
      message:
        'Não foi possível aplicar este cupom a este pedido. Confira ou remova o cupom antes de enviar novamente.',
    });
  }
}

/** O aceite tentou debitar um cupom que acabou. Conflito de ESTADO, nao de dado. */
export class CouponExhaustedException extends ConflictException {
  constructor() {
    super('Este cupom atingiu o limite de usos e nao pode mais ser aplicado.');
  }
}

/**
 * =====================================================================
 * CUPOM E FRETE GRATIS ACIMA DE X (D1) — a camada ACIMA do medidor.
 * =====================================================================
 *
 * ONDE ISTO MORA, E POR QUE NAO MORA NO MEDIDOR DE DISTANCIA. `delivery/
 * delivery-distance.service.ts` mede rua e devolve metros; ele nao sabe o que e
 * cupom e nao vai saber. A regra vale para os dois planos (K6) e a consequencia
 * de quebra-la e concreta: o balcao usa o MESMO medidor, entao um medidor que
 * conhecesse cupom levaria promocao do link publico para dentro da cotacao de
 * uma entrega tirada no PDV, onde nenhum cliente digitou codigo nenhum.
 *
 * O CONSUMO E DEBITADO NO ACEITE, NAO NA COTACAO. Esta e a decisao que separa
 * uma promocao de um prejuizo: cotar e anonimo, barato e ilimitado, entao um
 * laco de cotacoes zeraria o teto de um cupom de R$ 20 sem vender um prato — e
 * o dono descobriria pela promocao que "acabou" sem nenhuma venda no relatorio.
 * `redeemOnAccept` e o unico ponto que mexe no contador, ele roda dentro da
 * transacao do aceite, e ele sobe o contador por CAS.
 *
 * SEM ORACULO DE ENUMERACAO. Nenhum metodo daqui devolve motivo para fora: a
 * cotacao devolve `null` para codigo inexistente, expirado, esgotado e fora da
 * modalidade — a MESMA resposta. Ver `COUPON_REFUSAL` para o porque.
 */
@Injectable()
export class CouponsService {
  private readonly logger = new Logger(CouponsService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * O cupom da COTACAO: o que o cliente vai ver na tela antes de decidir.
   *
   * `null` para tudo que nao aplica, sem distinguir os casos. O telefone nao
   * existe aqui (a cotacao e anonima), entao a cota por pessoa NAO e conferida
   * agora — ela e conferida no envio, quando o telefone existe. A consequencia
   * e conhecida e aceita: quem ja gastou a cota pessoal ve o desconto na tela e
   * o perde no envio. A alternativa seria pedir o telefone na tela de endereco
   * para poder recusar o cupom antes — cobrar PII de todo mundo para melhorar a
   * mensagem de erro de poucos.
   *
   * QUANDO O CODIGO DIGITADO FALHA, A PROMOCAO DA CASA CONTINUA VALENDO. Frete
   * gratis acima de X e um cupom automatico da filial, e ele nao pode sumir
   * porque o cliente errou uma letra num codigo que nem era esse — o cliente
   * atribuiria o sumico ao proprio erro de digitacao e o pedido ficaria mais
   * caro sem que ninguem tenha decidido isso.
   */
  async resolveForQuote(
    scope: CouponScope,
    input: {
      items?: { productId: string; quantity: number }[];
      code: string | null | undefined;
      fulfillment: CouponFulfillment;
      subtotalCents: number;
      deliveryFeeCents: number;
      now?: Date;
      /**
       * A CONTA DO CLIENTE quando ha Bearer (Loja App v5, S-13), `null` ou
       * ausente na cotacao anonima. Um cupom preso a OUTRA conta — ou a alguma
       * conta, sem sessao — cai no mesmo `null` de "nao vale": confirmar que o
       * codigo e de alguem ja e informacao demais para um anonimo.
       */
      accountId?: string | null;
    },
  ): Promise<AppliedCoupon | null> {
    const now = input.now ?? new Date();
    const code = normalizeCouponCode(input.code);

    if (code) {
      const typed = await this.prisma.coupon.findFirst({
        where: { tenantId: scope.tenantId, branchId: scope.branchId, code },
        select: COUPON_FIELDS,
      });

      // Codigo que nao existe cai no MESMO caminho de codigo que nao vale: um
      // log e a promocao automatica. O `if` e separado do `decideCoupon` porque
      // "nao encontrei" nao e uma decisao sobre o cupom — e a ausencia dele.
      if (!typed) {
        this.logRefusal(COUPON_REFUSAL.UNKNOWN);
      } else if (!belongsToRequester(typed, input.accountId ?? null)) {
        this.logRefusal(COUPON_REFUSAL.ACCOUNT_MISMATCH);
      } else {
        const decision = decideCoupon(typed, {
          subtotalCents: input.subtotalCents,
          deliveryFeeCents: input.deliveryFeeCents,
          fulfillment: input.fulfillment,
          now,
          phoneRedemptions: null,
        });
        if (decision.applied) {
          const ceiling = await this.rewardCeiling(
            scope,
            typed.rewardProductId,
            input.items,
          );
          if (ceiling !== null) {
            return applied(
              typed,
              Math.min(decision.discountCents, ceiling),
              ceiling,
            );
          }
        } else {
          this.logRefusal(decision.reason);
        }
      }
    }

    return this.automaticFreeShipping(scope, {
      fulfillment: input.fulfillment,
      subtotalCents: input.subtotalCents,
      deliveryFeeCents: input.deliveryFeeCents,
      now,
    });
  }

  /**
   * FRETE GRATIS ACIMA DE X — o cupom que ninguem digita.
   *
   * E um `Coupon` normal, com `type = FREE_SHIPPING` e `minSubtotalCents`
   * preenchido, e nao um segundo mecanismo com regras proprias. A escolha e do
   * plano (D1) e o motivo e o de sempre: dois caminhos que dao desconto sao
   * dois lugares para o total divergir do que a conta fecha, e o dono teria de
   * lembrar que a promocao automatica nao aparece no mesmo relatorio da
   * promocao com codigo.
   *
   * ELE DEBITA COTA COMO QUALQUER OUTRO. Quem cadastrar uma promocao permanente
   * precisa deixar `maxRedemptionsPerPhone = 0`; com o default `1` ela vale uma
   * vez por telefone, que e o comportamento de "primeira compra com frete
   * gratis" — legitimo, e diferente do que a maioria espera. Nao ha como o
   * codigo adivinhar qual dos dois o dono quis, entao ele obedece ao cadastro.
   *
   * EMPATE: mais de um cupom automatico elegivel. Todos dao o mesmo desconto (a
   * taxa inteira), entao a escolha nao muda dinheiro — muda QUAL contador e
   * debitado. A ordem e `minSubtotalCents` decrescente e depois `code`: a
   * promocao mais exigente que o cliente ja atingiu e a que o dono considera
   * mais especifica, e o desempate por codigo torna a escolha estavel entre
   * duas requisicoes identicas em vez de depender da ordem que o Postgres
   * devolveu naquele instante.
   */
  private async automaticFreeShipping(
    scope: CouponScope,
    input: {
      fulfillment: CouponFulfillment;
      subtotalCents: number;
      deliveryFeeCents: number;
      now: Date;
    },
  ): Promise<AppliedCoupon | null> {
    // Retirada nao tem frete, entao nao ha frete para dar. Sair aqui evita uma
    // consulta por cotacao de retirada — a modalidade mais comum da maioria
    // das lojas.
    if (input.fulfillment !== 'DELIVERY' || input.deliveryFeeCents <= 0) {
      return null;
    }

    const candidates = await this.prisma.coupon.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        type: CouponType.FREE_SHIPPING,
        active: true,
        appliesToDelivery: true,
        minSubtotalCents: { lte: input.subtotalCents },
        // A promocao da CASA nunca e um cupom preso a uma conta: recompensa do
        // clube de frete gratis so vale para quem a resgatou, pelo codigo.
        storeCustomerAccountId: null,
      },
      select: COUPON_FIELDS,
      orderBy: [{ minSubtotalCents: 'desc' }, { code: 'asc' }],
      // Um punhado, e nao todos: a filtragem fina (janela, cota) e em memoria,
      // e uma loja com dezenas de cupons de frete ativos e um cadastro errado,
      // nao um caso a otimizar.
      take: 10,
    });

    for (const candidate of candidates) {
      const decision = decideCoupon(candidate, {
        subtotalCents: input.subtotalCents,
        deliveryFeeCents: input.deliveryFeeCents,
        fulfillment: input.fulfillment,
        now: input.now,
        phoneRedemptions: null,
      });
      if (decision.applied) {
        return applied(candidate, decision.discountCents);
      }
    }
    return null;
  }

  /**
   * O cupom do ENVIO: o numero que vira linha no ticket e, depois, na conta.
   *
   * TRES COISAS MUDAM EM RELACAO A COTACAO, e as tres sao o motivo de este
   * metodo existir separado:
   *
   *   1. o subtotal e o DE VERDADE — recalculado contra o cardapio, item a
   *      item, e nao o que a tela informou. O da cotacao e previsao: a tela
   *      manda o proprio total para o servidor conseguir mostrar o desconto
   *      antes de existir pedido, e confiar nele para gravar dinheiro seria
   *      deixar o cliente escolher o proprio desconto informando um subtotal
   *      inflado num cupom percentual;
   *   2. o cupom e RELIDO do banco. Entre a cotacao e o envio passam-se ate 30
   *      minutos, e nesse intervalo o dono pode ter desligado a promocao — o
   *      token continua com a assinatura valida e o cupom nao vale mais;
   *   3. a cota POR TELEFONE finalmente pode ser conferida, porque agora existe
   *      telefone.
   *
   * Recusa em vez de silenciosamente cobrar cheio: o cliente fechou a tela com
   * um total, e um pedido que nasce mais caro do que o que ele confirmou e uma
   * cobranca que ninguem combinou. A frase generica manda revisar o cupom, que
   * e a unica acao possivel.
   */
  async resolveForOrder(
    scope: CouponScope,
    input: {
      items?: { productId: string; quantity: number }[];
      couponId: string;
      fulfillment: CouponFulfillment;
      subtotalCents: number;
      deliveryFeeCents: number;
      customerPhone: string;
      now?: Date;
      /** A conta do Bearer (S-13); `null`/ausente = pedido sem login. */
      accountId?: string | null;
      /**
       * O hash do IP de quem envia, ja com o sal da filial
       * (`PublicOrderService.hashIp`). E a segunda amarra do "primeiro pedido"
       * sem login (S-05): sem ele, so o telefone conta — e a regra fica mais
       * fraca, nao ausente.
       */
      sourceIpHash?: string | null;
    },
  ): Promise<{ couponId: string; discountCents: number }> {
    const coupon = await this.prisma.coupon.findFirst({
      where: {
        id: input.couponId,
        tenantId: scope.tenantId,
        branchId: scope.branchId,
      },
      select: COUPON_FIELDS,
    });
    if (!coupon) throw new CouponUnavailableException();

    const accountId = input.accountId ?? null;
    // O cupom preso a uma conta so vale com a sessao DAQUELA conta (S-13).
    // Mesma frase generica de "nao vale": o envio nao confirma de quem e.
    if (!belongsToRequester(coupon, accountId)) {
      this.logRefusal(COUPON_REFUSAL.ACCOUNT_MISMATCH);
      throw new CouponUnavailableException();
    }

    /*
     * "SO NO PRIMEIRO PEDIDO" DECIDE AQUI, ANTES DE O TICKET EXISTIR (S-05).
     *
     * Aqui o telefone (e a conta, e o IP) ja sao conhecidos, entao a pergunta
     * tem resposta — e o cliente recebe o 422 com o formulario na mao, em vez
     * de um pedido que morre no aceite. A conferencia do aceite continua
     * existindo so como rede contra a corrida de dois envios simultaneos.
     */
    if (coupon.firstOrderOnly) {
      const first = await this.isFirstOrder(scope, {
        accountId,
        customerPhone: input.customerPhone,
        sourceIpHash: input.sourceIpHash ?? null,
        now: input.now ?? new Date(),
      });
      if (!first) {
        this.logRefusal(COUPON_REFUSAL.NOT_FIRST_ORDER);
        throw new CouponUnavailableException();
      }
    }

    // Contado por (cupom, telefone) — o indice existe para esta consulta. Varrer
    // `PublicOrderTicket` por telefone daria a mesma resposta e exigiria indexar
    // telefone junto de cupom, e telefone e justamente o campo que o storefront
    // registra como enumeravel: quanto menos caminho barato ate ele, melhor.
    const phoneRedemptions = await this.prisma.couponRedemption.count({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        couponId: input.couponId,
        customerPhone: input.customerPhone,
      },
    });

    const decision = decideCoupon(coupon, {
      subtotalCents: input.subtotalCents,
      deliveryFeeCents: input.deliveryFeeCents,
      fulfillment: input.fulfillment,
      now: input.now ?? new Date(),
      phoneRedemptions,
    });

    if (!decision.applied) {
      this.logRefusal(decision.reason);
      throw new CouponUnavailableException();
    }

    const ceiling = await this.rewardCeiling(
      scope,
      coupon.rewardProductId,
      input.items,
    );
    if (ceiling === null) throw new CouponUnavailableException();
    return {
      couponId: decision.couponId,
      discountCents: Math.min(decision.discountCents, ceiling),
    };
  }

  /** A redeemed reward covers one base product, never extras or another dish. */
  private async rewardCeiling(
    scope: CouponScope,
    productId: string | null | undefined,
    items: { productId: string; quantity: number }[] | undefined,
  ): Promise<number | null> {
    if (!productId) return Number.MAX_SAFE_INTEGER;
    if (
      !items?.some(
        (item) =>
          item.productId === productId &&
          Number.isInteger(item.quantity) &&
          item.quantity > 0,
      )
    )
      return null;
    const product = await this.prisma.product.findFirst({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        id: productId,
        isActive: true,
        isAvailable: true,
      },
      select: { priceCents: true },
    });
    return product && product.priceCents > 0 ? product.priceCents : null;
  }

  /**
   * =====================================================================
   * O DEBITO — a unica escrita que move `redeemedCount`.
   * =====================================================================
   *
   * CHAMADO PELO ACEITE, DENTRO DA TRANSACAO DELE. A assinatura recebe `tx` e
   * nao `PrismaService` de proposito: fora da transacao do aceite, um cupom
   * debitado com o pedido revertido some do estoque de promocoes sem que
   * ninguem tenha comido nada, e um pedido materializado com o debito revertido
   * da o cupom de graca para sempre. Os dois casos sao invisiveis ate o dono
   * conferir o relatorio.
   *
   * O TETO VALE SOB CONCORRENCIA PORQUE O `updateMany` E UM CAS. `UPDATE ...
   * WHERE redeemed_count < N` trava a linha e REAVALIA o predicado depois que o
   * concorrente comita (READ COMMITTED faz isso sozinho): o segundo aceite do
   * ultimo cupom casa zero linhas e cai aqui. Ler o contador e decidir em
   * JavaScript daria certo em todo teste sequencial e liberaria os dois aceites
   * simultaneos do ultimo cupom de R$ 50 — um check-then-act de manual.
   *
   * `maxRedemptions` E LIDO ANTES E ENTRA COMO LITERAL. Prisma nao compara duas
   * colunas num `where`, e a alternativa seria SQL cru. A troca e honesta: se o
   * dono mudar o teto no exato instante do aceite, os aceites em voo valem pelo
   * teto que estava valendo quando comecaram — que e o comportamento que
   * qualquer humano descreveria como correto de qualquer forma.
   *
   * IDEMPOTENTE PELA UNIQUE `(couponId, ticketId)`. Uma retentativa do aceite
   * do MESMO ticket colide na chave e aborta a transacao inteira — o que e o
   * desfecho certo: aquele ticket ja foi aceito, e o pedido nao deve nascer
   * duas vezes. O CAS de status do ticket ja impede que se chegue aqui duas
   * vezes; a unique e a rede embaixo dele.
   */
  async redeemOnAccept(
    tx: Prisma.TransactionClient,
    scope: CouponScope,
    ticket: { id: string; couponId: string | null; customerPhone: string },
  ): Promise<void> {
    if (!ticket.couponId) return;

    const coupon = await tx.coupon.findFirst({
      where: {
        id: ticket.couponId,
        tenantId: scope.tenantId,
        branchId: scope.branchId,
      },
      select: { id: true, maxRedemptions: true, active: true },
    });
    // O cupom sumiu (apagado pelo dono entre o pedido e o aceite). O desconto
    // ja esta congelado no ticket e o cliente ja o viu: honrar o valor e o
    // certo, e nao ha contador para mexer.
    if (!coupon) return;

    await tx.couponRedemption.create({
      data: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        couponId: ticket.couponId,
        ticketId: ticket.id,
        customerPhone: ticket.customerPhone,
      },
      select: { id: true },
    });

    const debited = await tx.coupon.updateMany({
      where: {
        id: ticket.couponId,
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        active: true,
        // Sem teto (`0`) o predicado some: `lt: 0` nunca casa e recusaria TODO
        // cupom ilimitado.
        ...(coupon.maxRedemptions > 0
          ? { redeemedCount: { lt: coupon.maxRedemptions } }
          : {}),
      },
      data: { redeemedCount: { increment: 1 } },
    });

    if (debited.count === 0) {
      // O `throw` reverte a redencao acima, o pedido, a comanda, a conta e a
      // baixa de estoque no MESMO rollback: o aceite inteiro nao aconteceu, e o
      // contador continua exatamente onde estava.
      throw new CouponExhaustedException();
    }
  }

  /**
   * ESTE E O PRIMEIRO PEDIDO DE QUEM ENVIA? (Loja App v5, S-05)
   *
   * Com Bearer, DUAS identidades precisam estar limpas: a CONTA (um ticket
   * anterior ligado a ela em QUALQUER filial da rede gasta o "primeiro") E o
   * TELEFONE digitado NESTA filial. So a conta nao basta (revisao adversarial
   * 1b, M3): o cliente habitual com trinta pedidos de visitante cria a conta,
   * tem zero tickets vinculados e levaria o boas-vindas no trigesimo primeiro
   * — e o painel vende essa promocao como aquisicao. Sem login, a identidade
   * e o telefone digitado NESTA filial E o IP nas ultimas 24 h — os dois
   * precisam estar limpos. O IP fica so no ramo sem conta: com o telefone
   * provado pelo codigo, duas contas da mesma casa (mesmo IP) sao duas
   * pessoas, e nao um laco. O texto de ajuda do painel diz isso com todas as
   * letras: "sem login do cliente, 'primeiro pedido' vale por telefone
   * digitado e pode ser contornado". A regra existe para barrar o laco
   * barato, nao o adversario dedicado.
   *
   * Tickets recusados, vencidos e cancelados pelo cliente NAO contam: ninguem
   * comeu nada, e cobrar o "primeiro pedido" de um pedido que a loja recusou
   * puniria o cliente pela decisao da loja.
   */
  private async isFirstOrder(
    scope: CouponScope,
    input: {
      accountId: string | null;
      customerPhone: string;
      sourceIpHash: string | null;
      now: Date;
    },
  ): Promise<boolean> {
    if (input.accountId) {
      // Conta e da REDE: o cliente que pediu na filial do centro ja nao e
      // "primeiro pedido" na filial do bairro. Por isso sem `branchId`.
      const byAccount = await this.prisma.publicOrderTicket.count({
        where: {
          tenantId: scope.tenantId,
          storeCustomerAccountId: input.accountId,
          status: { notIn: TICKETS_THAT_NEVER_HAPPENED },
        },
      });
      // Conta limpa NAO decide sozinha: o telefone abaixo tambem precisa estar.
      if (byAccount > 0) return false;
    }

    const byPhone = await this.prisma.publicOrderTicket.count({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        customerPhone: input.customerPhone,
        status: { notIn: TICKETS_THAT_NEVER_HAPPENED },
      },
    });
    if (byPhone > 0) return false;

    if (!input.accountId && input.sourceIpHash) {
      const byIp = await this.prisma.publicOrderTicket.count({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          sourceIpHash: input.sourceIpHash,
          createdAt: {
            gte: new Date(input.now.getTime() - FIRST_ORDER_IP_WINDOW_MS),
          },
        },
      });
      if (byIp > 0) return false;
    }
    return true;
  }

  /**
   * Apenas o motivo fechado vai para o LOG.
   *
   * `debug` e nao `warn`: cupom recusado e o caminho normal de quem digita
   * errado, e um log de aviso por tentativa transformaria o painel de erros em
   * ruido no primeiro dia de promocao. Codigo digitado e identificadores ficam
   * fora do log; suporte usa a trilha transacional autorizada quando necessario.
   */
  private logRefusal(reason: CouponRefusal) {
    // Codigo digitado e identificador de filial nao pertencem ao log. O motivo
    // tem cardinalidade fechada e basta para operacao/metricas.
    this.logger.debug(`Cupom recusado (${reason})`);
  }
}

/**
 * O cupom e de quem pede? Sem dono vale para todos; com dono, so para a conta
 * da sessao. `null` de conta com cupom de alguem e recusa — nunca "vale".
 */
function belongsToRequester(
  coupon: { storeCustomerAccountId?: string | null },
  accountId: string | null,
): boolean {
  // `== null` de proposito: uma linha lida por um `select` antigo (ou um duble
  // de teste) chega sem a coluna, e "sem dono" e a leitura certa para ela.
  if (coupon.storeCustomerAccountId == null) return true;
  return accountId !== null && coupon.storeCustomerAccountId === accountId;
}

function applied(
  coupon: CouponSnapshot & { rewardProductId?: string | null },
  discountCents: number,
  ceiling = Number.MAX_SAFE_INTEGER,
): AppliedCoupon {
  return {
    couponId: coupon.id,
    code: coupon.code,
    discountCents,
    rule: {
      type: coupon.type,
      percentOff: coupon.percentOff,
      amountOffCents:
        coupon.amountOffCents === null
          ? null
          : Math.min(coupon.amountOffCents, ceiling),
      minSubtotalCents: coupon.minSubtotalCents,
      ...(coupon.rewardProductId
        ? { rewardProductId: coupon.rewardProductId }
        : {}),
    },
  };
}
