import {
  ConflictException,
  Injectable,
  Logger,
  UnprocessableEntityException,
} from '@nestjs/common';
import { CouponType, Prisma, PublicOrderTicketStatus } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { sanitizePhone } from '../public-store/sanitize';
import {
  COUPON_CUSTOMER_REASON,
  COUPON_ELIGIBILITY,
  COUPON_REFUSAL,
  COUPON_SUBMIT_REASON,
  customerReasonOf,
  decideCoupon,
  normalizeCouponCode,
  type CouponContext,
  type CouponCustomerReason,
  type CouponEligibility,
  type CouponFulfillment,
  type CouponRefusal,
  type CouponSnapshot,
  type CouponSubmitReason,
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
  /*
   * So para decidir se a recusa pode ser EXPLICADA a conta logada (02/10):
   * cupom que o dono nao marcou como publico continua com a resposta
   * generica mesmo para quem tem sessao. Nao entra em `decideCoupon`.
   */
  isPublic: true,
} as const;

/**
 * Quem pede, quando ha sessao: a conta e o telefone DELA na forma que o
 * ticket grava (`sanitizePhone`: digitos nacionais).
 *
 * `phoneProven` decide se o TELEFONE pode entrar nas perguntas feitas ANTES do
 * envio (cotacao e aba Cupons). So a conta nascida pelo codigo (OTP) provou
 * ter o telefone; a conta de senha so DECLAROU um numero (o cadastro grava
 * `phoneVerified: false` e nunca adota pedido de visitante por telefone). Se a
 * sacola consultasse o historico do telefone de uma conta de senha, qualquer
 * um criaria uma conta com o numero de outra pessoa e perguntaria de graca,
 * sem pedir nada, "este telefone ja pediu aqui?" — um oraculo sobre a vida de
 * um terceiro. Para essa conta, antes do envio, vale so o que esta LIGADO a
 * ela (tickets e resgates da propria conta); o telefone continua sendo
 * conferido no envio, como sempre (regra M3), e a recusa la tem saida na tela.
 */
type CouponIdentity = {
  accountId: string;
  phone: string;
  phoneProven: boolean;
};

/**
 * A cotacao do cupom com o motivo que a TELA pode mostrar.
 *
 * `reason` so existe quando o cupom digitado nao aplicou E ha conta E o cupom
 * e publico e de quem pede — ver `COUPON_CUSTOMER_REASON`. Em todo outro caso
 * e `null`, e a resposta anonima continua identica a de antes.
 */
export type QuotedCouponOutcome = {
  coupon: AppliedCoupon | null;
  reason: CouponCustomerReason | null;
  /**
   * QUANTO FALTA (contrato c7 da onda R1, 02/10/2026): o piso do cupom, SO
   * quando `reason === 'MIN_SUBTOTAL'` — ou seja, so para a conta logada
   * diante de um cupom PUBLICO dela. O piso de um cupom publico ja esta
   * escrito na aba Cupons para qualquer visitante; devolve-lo aqui nao revela
   * nada, e e o que deixa a sacola dizer "faltam R$ 12,00" em vez de so
   * "abaixo do minimo". Em todo outro caso, `null`.
   */
  minSubtotalCents: number | null;
};

/**
 * O CONTADOR DE RECUSAS POR CUPOM (contrato c4 da onda R1). O servico de
 * cupom so ANUNCIA a recusa (cupom, motivo, filial); quem conta e
 * `CouponRefusalCountsService`, no modulo da loja, que tem o contador
 * compartilhado (Redis). Assinante unico, como o de sinais da vitrine: um
 * registro duplicado contaria tudo duas vezes sem nada parecer errado.
 */
export type CouponRefusalListener = (
  scope: CouponScope,
  couponId: string,
  reason: CouponRefusal | 'QUOTE_STALE',
) => void;

export type CouponScope = {
  tenantId: string;
  branchId: string;
  brandId?: string | null;
};

/** Cupom da filial vale em toda loja dela; o de uma marca, so na loja da marca. */
export function couponBrandScope(brandId: string | null | undefined) {
  return brandId ? { OR: [{ brandId: null }, { brandId }] } : { brandId: null };
}

/** O que a cotacao sabe do pedido quando pergunta pelo cupom. */
export type QuoteCouponInput = {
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
};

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
  /**
   * `couponReason` so entra no corpo nas condicoes de `COUPON_CUSTOMER_REASON`
   * (conta da sessao + cupom publico e de quem pede) ou como `QUOTE_STALE`
   * (token que nao carrega o cupom confirmado — ver `COUPON_SUBMIT_REASON`);
   * sem ele o corpo e byte-identico ao de antes, que e o que o visitante
   * continua recebendo.
   */
  constructor(
    couponReason?: CouponSubmitReason | null,
    /** c7: so com `couponReason === 'MIN_SUBTOTAL'` (ver `QuotedCouponOutcome`). */
    minSubtotalCents?: number | null,
  ) {
    super({
      code: 'PUBLIC_COUPON_UNAVAILABLE',
      // A frase e o fallback de quem nao entende `couponReason`; a loja atual
      // escreve a sua pelo motivo. `QUOTE_STALE` ganha a propria porque a
      // generica ("confira ou remova o cupom") mandaria remover um cupom que
      // continua valendo — o que mudou foi a conferencia, nao o cupom.
      message:
        couponReason === COUPON_SUBMIT_REASON.QUOTE_STALE
          ? 'O desconto do cupom precisa ser conferido de novo antes do envio. Confira o total e envie outra vez — nada foi cobrado.'
          : 'Não foi possível aplicar este cupom a este pedido. Confira ou remova o cupom antes de enviar novamente.',
      ...(couponReason ? { couponReason } : {}),
      ...(couponReason === COUPON_SUBMIT_REASON.MIN_SUBTOTAL &&
      typeof minSubtotalCents === 'number'
        ? { minSubtotalCents }
        : {}),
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
 * Os estados de cobranca que significam DINHEIRO NA CONTA da loja — os mesmos
 * que o aceite exige para o cartao (`public-order-inbox.service.ts`).
 */
const PAID_CHARGE_STATUSES = ['PAID', 'SETTLED'] as const;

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
  private refusalListener: CouponRefusalListener | null = null;

  constructor(private readonly prisma: PrismaService) {}

  /** Ver `CouponRefusalListener`. */
  onRefusal(listener: CouponRefusalListener): void {
    this.refusalListener = listener;
  }

  /**
   * `QUOTE_STALE` nasce no envio, ANTES de qualquer leitura de cupom (o token
   * nao carregava o cupom que a tela mostrou), entao o id ainda nao existe:
   * aqui o codigo declarado vira o cupom da filial, para a recusa contar onde
   * o dono olha. Chamado FORA da transacao do pedido (o controller, depois do
   * rollback). Nunca lanca: contar e observacao, e nao pode virar erro.
   */
  async reportRefusalByCode(
    scope: CouponScope,
    rawCode: string | null | undefined,
    reason: 'QUOTE_STALE',
  ): Promise<void> {
    try {
      const code = normalizeCouponCode(rawCode);
      if (!code || !this.refusalListener) return;
      const coupon = await this.prisma.coupon.findFirst({
        where: { tenantId: scope.tenantId, branchId: scope.branchId, code },
        select: { id: true },
      });
      if (coupon) this.emitRefusal(scope, coupon.id, reason);
    } catch {
      /* contar recusa nunca derruba nada */
    }
  }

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
   *
   * COM CONTA, A COTACAO DEIXA DE PROMETER O QUE O ENVIO VAI RECUSAR
   * (02/10/2026). O paragrafo acima ("a cota por pessoa NAO e conferida
   * agora") vale para o VISITANTE, que nao tem telefone ainda. A conta tem o
   * proprio historico (e, quando nasceu pelo codigo, um telefone PROVADO).
   * Com eles a cotacao aplica as mesmas duas regras de identidade do envio —
   * "so no 1o pedido" e a cota por pessoa —, e o cliente logado descobre na
   * sacola, e nao no ultimo clique, que o `BEMVINDO10` nao e para ele. Ver
   * `quoteCoupon` e `CouponIdentity.phoneProven`.
   */
  async resolveForQuote(
    scope: CouponScope,
    input: QuoteCouponInput,
  ): Promise<AppliedCoupon | null> {
    return (await this.quoteCoupon(scope, input)).coupon;
  }

  /**
   * `resolveForQuote` com o MOTIVO que a tela pode mostrar (ver
   * `QuotedCouponOutcome`). E o que a cotacao publica chama.
   *
   * SEM CONTA o caminho e literalmente o de antes: as mesmas consultas, a
   * mesma decisao com `phoneRedemptions: null` e `reason: null` sempre — o
   * visitante continua recebendo a resposta uniforme que impede o oraculo.
   *
   * COM CONTA, A ORDEM IMPORTA, e ela e a do motivo mais util primeiro:
   *
   *   1. as condicoes DO CUPOM (ativo, janela, modalidade, teto global) — se
   *      uma delas recusa, o cupom esta morto para todo mundo e a recusa e a
   *      generica de sempre; perguntar "e o seu primeiro pedido?" sobre um
   *      cupom vencido seria uma consulta a toa e um motivo falso;
   *   2. "so no 1o pedido" — permanente para esta conta, vence o piso: dizer
   *      "adicione R$ 12" a quem nunca vai poder usar o cupom manda a pessoa
   *      comprar mais por nada;
   *   3. a cota por telefone — tambem permanente;
   *   4. o piso de subtotal — o unico que a pessoa resolve na propria sacola.
   */
  async quoteCoupon(
    scope: CouponScope,
    input: QuoteCouponInput,
  ): Promise<QuotedCouponOutcome> {
    const now = input.now ?? new Date();
    const code = normalizeCouponCode(input.code);
    const accountId = input.accountId ?? null;
    // Uma leitura da conta por cotacao, no maximo — e nenhuma sem conta.
    let identity: Promise<CouponIdentity | null> | undefined;
    const identityOnce = () => (identity ??= this.identityOf(scope, accountId));
    let reason: CouponCustomerReason | null = null;
    let minSubtotalCents: number | null = null;

    if (code) {
      const typed = await this.prisma.coupon.findFirst({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          code,
          ...couponBrandScope(scope.brandId),
        },
        select: COUPON_FIELDS,
      });

      // Codigo que nao existe cai no MESMO caminho de codigo que nao vale: um
      // log e a promocao automatica. O `if` e separado do `decideCoupon` porque
      // "nao encontrei" nao e uma decisao sobre o cupom — e a ausencia dele.
      if (!typed) {
        this.logRefusal(COUPON_REFUSAL.UNKNOWN);
      } else if (!belongsToRequester(typed, accountId)) {
        this.logRefusal(COUPON_REFUSAL.ACCOUNT_MISMATCH, scope, typed.id);
      } else {
        const context: CouponContext = {
          subtotalCents: input.subtotalCents,
          deliveryFeeCents: input.deliveryFeeCents,
          fulfillment: input.fulfillment,
          now,
          phoneRedemptions: null,
        };
        const who = accountId ? await identityOnce() : null;
        const decision = who
          ? await this.decideForIdentity(scope, typed, context, who)
          : decideCoupon(typed, context);
        if (decision.applied) {
          const ceiling = await this.rewardCeiling(
            scope,
            typed.rewardProductId,
            input.items,
          );
          if (ceiling !== null) {
            return {
              coupon: applied(
                typed,
                Math.min(decision.discountCents, ceiling),
                ceiling,
              ),
              reason: null,
              minSubtotalCents: null,
            };
          }
        } else {
          this.logRefusal(decision.reason, scope, typed.id);
          // `who` (a conta existe e tem telefone) + publico: a pessoa ja ve
          // este cupom na aba Cupons, e o motivo e sobre ELA.
          if (who && typed.isPublic === true) {
            reason = customerReasonOf(decision.reason);
            // c7: o piso PUBLICO do cupom, so com o motivo do piso.
            if (reason === COUPON_CUSTOMER_REASON.MIN_SUBTOTAL) {
              minSubtotalCents = typed.minSubtotalCents;
            }
          }
        }
      }
    }

    const automatic = await this.automaticFreeShipping(scope, {
      fulfillment: input.fulfillment,
      subtotalCents: input.subtotalCents,
      deliveryFeeCents: input.deliveryFeeCents,
      now,
      identity: accountId ? identityOnce : null,
    });
    // O motivo descreve o cupom DIGITADO e so faz sentido quando nada
    // aplicou: com o frete gratis da casa no lugar, a resposta e "aplicado".
    return {
      coupon: automatic,
      reason: automatic ? null : reason,
      minSubtotalCents: automatic || reason === null ? null : minSubtotalCents,
    };
  }

  /**
   * A decisao de `decideCoupon` acrescida das duas regras de identidade, para
   * quem tem conta — na ordem descrita em `quoteCoupon`. Pura do ponto de
   * vista do dinheiro: o valor do desconto continua saindo de `decideCoupon`.
   */
  private async decideForIdentity(
    scope: CouponScope,
    coupon: CouponSnapshot & { firstOrderOnly: boolean },
    context: CouponContext,
    who: CouponIdentity,
  ) {
    const base = decideCoupon(coupon, context);
    // Morto para todo mundo: generico, e sem consultar ticket nem resgate.
    if (!base.applied && base.reason !== COUPON_REFUSAL.BELOW_MINIMUM) {
      return base;
    }
    if (coupon.firstOrderOnly) {
      const first = await this.isFirstOrder(scope, {
        accountId: who.accountId,
        // O telefone so entra quando a conta PROVOU te-lo (ver
        // `CouponIdentity.phoneProven`); sem prova, so a propria conta.
        customerPhone: who.phoneProven ? who.phone : null,
        // Sem IP na cotacao: com conta o IP nunca entra (ver `isFirstOrder`).
        sourceIpHash: null,
        now: context.now,
      });
      if (!first) {
        return {
          applied: false as const,
          reason: COUPON_REFUSAL.NOT_FIRST_ORDER,
        };
      }
    }
    if (coupon.maxRedemptionsPerPhone > 0) {
      const used = await this.redemptionsOf(scope, who, [coupon.id]);
      return decideCoupon(coupon, {
        ...context,
        phoneRedemptions: used.get(coupon.id) ?? 0,
      });
    }
    return base;
  }

  /**
   * A conta e o telefone dela, ou `null` (sem conta, conta apagada, telefone
   * que o ticket nao saberia gravar). `null` faz o chamador seguir o caminho
   * do visitante — nunca uma recusa a mais.
   *
   * `passwordChangedAt` e lido so como sinal de PROVA, nunca o hash: conta que
   * ja teve senha pode ter nascido por senha (telefone apenas declarado); a
   * que nunca teve nasceu pelo codigo, que so chega a quem tem o aparelho.
   */
  private async identityOf(
    scope: CouponScope,
    accountId: string | null,
  ): Promise<CouponIdentity | null> {
    if (!accountId) return null;
    const account = await this.prisma.storeCustomerAccount.findFirst({
      where: { tenantId: scope.tenantId, id: accountId, erasedAt: null },
      select: { phoneE164: true, passwordChangedAt: true },
    });
    const phone = account ? sanitizePhone(account.phoneE164) : null;
    return phone
      ? {
          accountId,
          phone,
          // `=== null` estrito de proposito: coluna ausente (duble antigo,
          // select futuro sem ela) cai no lado conservador, "nao provado".
          phoneProven: account?.passwordChangedAt === null,
        }
      : null;
  }

  /**
   * Quantas vezes ESTA PESSOA ja usou cada cupom nesta filial, ANTES do envio.
   *
   * Telefone provado: a MESMA contagem do envio — (cupom, telefone).
   * Telefone so declarado: os resgates dos tickets DA PROPRIA CONTA — o que a
   * conta ja enxerga como historico dela, sem perguntar nada sobre o numero
   * (ver `CouponIdentity.phoneProven`). O envio continua contando por
   * telefone; se ele discordar, a recusa sai com motivo e a tela tem saida.
   */
  private async redemptionsOf(
    scope: CouponScope,
    who: CouponIdentity,
    couponIds: string[],
  ): Promise<Map<string, number>> {
    const used = new Map<string, number>();
    if (couponIds.length === 0) return used;
    let byTicket: { ticketId: { in: string[] } } | null = null;
    if (!who.phoneProven) {
      const tickets = await this.prisma.publicOrderTicket.findMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          storeCustomerAccountId: who.accountId,
          couponId: { in: couponIds },
        },
        select: { id: true },
        // Teto de leitura: a cota por pessoa e um numero pequeno, e acima
        // disto o cupom ja esta esgotado para a conta de qualquer jeito.
        take: 200,
      });
      if (tickets.length === 0) return used;
      byTicket = { ticketId: { in: tickets.map((ticket) => ticket.id) } };
    }
    const rows = await this.prisma.couponRedemption.groupBy({
      by: ['couponId'],
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        couponId: { in: couponIds },
        ...(byTicket ?? { customerPhone: who.phone }),
      },
      _count: { _all: true },
    });
    for (const row of rows) used.set(row.couponId, row._count._all);
    return used;
  }

  /**
   * A ELEGIBILIDADE DA ABA CUPONS para a conta logada (02/10/2026).
   *
   * Recebe os cupons que a vitrine JA decidiu publicar (publicos, vivos, sem
   * dono) e responde, para cada um, se a conta pode usa-lo — com as MESMAS
   * duas regras e a MESMA identidade de `quoteCoupon` (telefone so quando
   * provado), para a lista e a sacola nunca discordarem. `null` quando a conta
   * nao resolve: o chamador devolve a lista anonima.
   *
   * Custo fixo, nao por cupom: uma leitura da conta, no maximo duas contagens
   * de ticket (so se houver cupom de 1o pedido), e para os resgates um
   * `groupBy` (mais a lista dos tickets da conta, quando o telefone nao foi
   * provado).
   */
  async publicEligibility(
    scope: CouponScope,
    accountId: string,
    coupons: ReadonlyArray<{
      id: string;
      firstOrderOnly: boolean;
      maxRedemptionsPerPhone: number;
    }>,
    now = new Date(),
  ): Promise<Map<string, CouponEligibility> | null> {
    const who = await this.identityOf(scope, accountId);
    if (!who) return null;

    const firstOrderSpent = coupons.some((coupon) => coupon.firstOrderOnly)
      ? !(await this.isFirstOrder(scope, {
          accountId: who.accountId,
          // A mesma regra da sacola (`decideForIdentity`): telefone so provado.
          customerPhone: who.phoneProven ? who.phone : null,
          sourceIpHash: null,
          now,
        }))
      : false;

    const used = await this.redemptionsOf(
      scope,
      who,
      coupons
        .filter((coupon) => coupon.maxRedemptionsPerPhone > 0)
        .map((coupon) => coupon.id),
    );

    const eligibility = new Map<string, CouponEligibility>();
    for (const coupon of coupons) {
      if (coupon.firstOrderOnly && firstOrderSpent) {
        eligibility.set(coupon.id, COUPON_ELIGIBILITY.FIRST_ORDER_USED);
      } else if (
        coupon.maxRedemptionsPerPhone > 0 &&
        (used.get(coupon.id) ?? 0) >= coupon.maxRedemptionsPerPhone
      ) {
        eligibility.set(coupon.id, COUPON_ELIGIBILITY.LIMIT_REACHED);
      } else {
        eligibility.set(coupon.id, COUPON_ELIGIBILITY.ELIGIBLE);
      }
    }
    return eligibility;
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
      /**
       * Com conta (02/10/2026): a promocao da casa tambem obedece "so no 1o
       * pedido" e a cota por telefone ANTES do envio. Com o default
       * `maxRedemptionsPerPhone = 1`, o frete gratis automatico de quem ja o
       * usou era prometido na sacola e recusado com 422 no envio — o mesmo
       * defeito do `BEMVINDO10`. O candidato barrado e PULADO (tenta o
       * proximo), sem motivo na tela: ninguem digitou codigo nenhum.
       * `null` = visitante, caminho identico ao de antes.
       */
      identity?: (() => Promise<CouponIdentity | null>) | null;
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
        ...couponBrandScope(scope.brandId),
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
      const context: CouponContext = {
        subtotalCents: input.subtotalCents,
        deliveryFeeCents: input.deliveryFeeCents,
        fulfillment: input.fulfillment,
        now: input.now,
        phoneRedemptions: null,
      };
      let decision = decideCoupon(candidate, context);
      // A identidade so e lida quando ha um candidato vivo E uma regra de
      // identidade nele — a promocao permanente (cota 0, sem 1o pedido) nao
      // custa consulta nenhuma a mais, nem para quem esta logado.
      if (
        decision.applied &&
        input.identity &&
        (candidate.firstOrderOnly || candidate.maxRedemptionsPerPhone > 0)
      ) {
        const who = await input.identity();
        if (who) {
          decision = await this.decideForIdentity(
            scope,
            candidate,
            context,
            who,
          );
        }
      }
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
        ...couponBrandScope(scope.brandId),
      },
      select: COUPON_FIELDS,
    });
    if (!coupon) throw new CouponUnavailableException();

    const accountId = input.accountId ?? null;
    // O cupom preso a uma conta so vale com a sessao DAQUELA conta (S-13).
    // Mesma frase generica de "nao vale": o envio nao confirma de quem e.
    if (!belongsToRequester(coupon, accountId)) {
      this.logRefusal(COUPON_REFUSAL.ACCOUNT_MISMATCH, scope, coupon.id);
      throw new CouponUnavailableException();
    }
    const context: CouponContext = {
      subtotalCents: input.subtotalCents,
      deliveryFeeCents: input.deliveryFeeCents,
      fulfillment: input.fulfillment,
      now: input.now ?? new Date(),
      phoneRedemptions: null,
    };
    /*
     * O MOTIVO NO 422 (02/10/2026): as mesmas condicoes da cotacao — sessao de
     * conta, cupom de quem pede, cupom publico — e a mesma regra de "o cupom
     * esta vivo para este pedido". Sem as tres, `couponReason` nao existe e o
     * corpo e o de sempre. A recusa em si NAO muda: so ganha o porque.
     */
    const explains = accountId !== null && coupon.isPublic === true;
    // Tipo declarado na variavel (e nao so no retorno) para o `never` estreitar
    // `decision` depois da chamada — regra de analise de fluxo do TypeScript.
    const refuse: (refusal: CouponRefusal) => never = (refusal) => {
      this.logRefusal(refusal, scope, coupon.id);
      const customerReason = explains ? customerReasonOf(refusal) : null;
      throw new CouponUnavailableException(
        customerReason,
        // c7: o piso publico viaja junto do motivo do piso, e so dele.
        customerReason === COUPON_CUSTOMER_REASON.MIN_SUBTOTAL
          ? coupon.minSubtotalCents
          : null,
      );
    };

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
        now: context.now,
      });
      if (!first) {
        // Cupom morto para todo mundo (desligado, vencido, esgotado) nao vira
        // "so no 1o pedido" na tela: o motivo verdadeiro e outro, e generico.
        const base = decideCoupon(coupon, context);
        const alive =
          base.applied || base.reason === COUPON_REFUSAL.BELOW_MINIMUM;
        if (alive) refuse(COUPON_REFUSAL.NOT_FIRST_ORDER);
        this.logRefusal(COUPON_REFUSAL.NOT_FIRST_ORDER, scope, coupon.id);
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

    const decision = decideCoupon(coupon, { ...context, phoneRedemptions });

    // `customerReasonOf` so traduz cota por telefone e piso; as recusas do
    // proprio cupom (que vem antes na ordem de `decideCoupon`) ficam genericas.
    if (!decision.applied) refuse(decision.reason);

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
    const inCart = (items ?? [])
      .filter((item) => Number.isInteger(item.quantity) && item.quantity > 0)
      .map((item) => item.productId);
    if (inCart.length === 0) return null;
    // A copia de uma marca separada vale pelo original: o brinde da filial
    // continua valendo na loja dela, onde o carrinho traz a COPIA. Com o
    // original no carrinho, a leitura e a de sempre.
    const product = await this.prisma.product.findFirst({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        ...(inCart.includes(productId)
          ? { id: productId }
          : { id: { in: inCart }, sourceProductId: productId }),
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
      /*
       * O PEDIDO JA PAGO HONRA O DESCONTO CONGELADO (revisao de pagamento da
       * onda R0, achado F5; corrigido na onda R1, 02/10/2026).
       *
       * O DEFEITO. Dois clientes enviam com o ultimo uso do cupom; os dois PAGAM
       * (Pix ou cartao) com o desconto que a tela mostrou, porque o debito e no
       * ACEITE e nao no envio. O primeiro aceite leva o ultimo uso; o segundo
       * batia aqui no CAS, o `throw` derrubava o aceite e o pedido PAGO ficava
       * na fila sem poder ser aceito ate vencer e ser estornado. O cliente
       * pagou certo e ficou sem comida; a loja perdeu a venda; o estorno
       * custou taxa. Nenhum dos dois fez nada errado.
       *
       * A REGRA. Com dinheiro ja na conta (cobranca do ticket PAID/SETTLED), o
       * desconto que o cliente pagou e um fato consumado — recusar o aceite nao
       * devolve o uso do cupom, so troca uma promocao estourada em um por um
       * pedido perdido. Entao o uso e debitado ALEM do teto (o estouro em voo:
       * no maximo os pedidos pagos que corriam juntos), o contador sobe e o
       * relatorio mostra o resgate de verdade, e o log diz que houve estouro.
       * O mesmo vale para o cupom DESLIGADO pelo dono depois do pagamento: o
       * dono continua podendo RECUSAR o pedido na fila (e o estorno sai pela
       * porta de sempre) — o que nao pode e o sistema recusar sozinho.
       *
       * O QUE NAO MUDA. Sem pagamento confirmado (dinheiro na porta, Pix ainda
       * nao pago) o aceite continua recusado aqui: ninguem pagou o desconto, e
       * o teto vale. A consulta de pagamento roda DENTRO da transacao do aceite,
       * e so neste ramo (o estouro), entao o caminho normal nao ganha leitura.
       */
      const paid = await tx.paymentCharge.count({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          publicOrderTicketId: ticket.id,
          status: { in: [...PAID_CHARGE_STATUSES] },
        },
      });
      if (paid === 0) {
        // O `throw` reverte a redencao acima, o pedido, a comanda, a conta e
        // a baixa de estoque no MESMO rollback: o aceite inteiro nao
        // aconteceu, e o contador continua exatamente onde estava.
        throw new CouponExhaustedException();
      }
      await tx.coupon.updateMany({
        where: {
          id: ticket.couponId,
          tenantId: scope.tenantId,
          branchId: scope.branchId,
        },
        data: { redeemedCount: { increment: 1 } },
      });
      this.logger.warn(
        JSON.stringify({
          event: 'coupon_redeemed_over_cap_for_paid_order',
          reason: coupon.active ? 'GLOBAL_CAP' : 'INACTIVE',
          consequencia:
            'pedido ja pago aceito com o desconto congelado; o contador passou do teto',
        }),
      );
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
   * e o telefone digitado NESTA filial E o IP nas ultimas 24 h (este, desde
   * 02/10, so quando o IP ja LEVOU um cupom de 1o pedido — ver
   * `ipAlreadyTookFirstOrder`) — os dois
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
      customerPhone: string | null;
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

    // `null` so chega das perguntas de ANTES do envio feitas por conta cujo
    // telefone nao foi provado (ver `CouponIdentity.phoneProven`). O envio
    // sempre manda o telefone digitado.
    if (input.customerPhone !== null) {
      const byPhone = await this.prisma.publicOrderTicket.count({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          customerPhone: input.customerPhone,
          status: { notIn: TICKETS_THAT_NEVER_HAPPENED },
        },
      });
      if (byPhone > 0) return false;
    }

    if (!input.accountId && input.sourceIpHash) {
      if (await this.ipAlreadyTookFirstOrder(scope, input)) return false;
    }
    return true;
  }

  /**
   * O MESMO ENDERECO JA LEVOU UM CUPOM DE 1o PEDIDO NAS ULTIMAS 24 h?
   *
   * O QUE MUDOU EM 02/10/2026, E POR QUE. A versao anterior contava QUALQUER
   * ticket do mesmo IP na janela. Em producao isso recusou clientes de
   * verdade no primeiro pedido deles, por dois motivos que se somavam:
   *
   *   1. a API nao via o IP do cliente — via o do proxy da Railway (achado
   *      X11, provado pelo `sourceIpHash`: cinco pedidos do dono do mesmo
   *      lugar com cinco hashes, e um PC de casa e um iPhone de outra rede com
   *      o MESMO hash). Qualquer pedido de qualquer pessoa que passasse pelo
   *      mesmo no do proxy gastava o "1o pedido" de quem viesse depois;
   *   2. mesmo com o IP real, operadora movel e CGNAT poem centenas de
   *      pessoas atras de um endereco so. Um vizinho de antena que pediu uma
   *      pizza SEM cupom nao tem nada a ver com o laco que esta regra barra.
   *
   * O laco e "pedir de novo com outro telefone para levar o boas-vindas de
   * novo". O que o caracteriza nao e ter pedido — e ter LEVADO um cupom de
   * primeiro pedido. Entao contam so os tickets do mesmo IP, na janela, que
   * carregam um cupom `firstOrderOnly` desta filial (qualquer um deles: dois
   * boas-vindas diferentes sao o mesmo laco) e que aconteceram de fato — os
   * recusados, vencidos e desfeitos pelo cliente nao deram desconto a
   * ninguem, como nas regras de conta e telefone acima.
   *
   * Duas consultas pequenas e nenhuma travessia de relacao: o guard de
   * isolamento so inspeciona linhas de topo.
   */
  private async ipAlreadyTookFirstOrder(
    scope: CouponScope,
    input: { sourceIpHash: string | null; now: Date },
  ): Promise<boolean> {
    if (!input.sourceIpHash) return false;
    const welcome = await this.prisma.coupon.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        firstOrderOnly: true,
      },
      select: { id: true },
      // Uma filial tem um punhado de cupons de boas-vindas; o teto so impede
      // que um cadastro anomalo vire uma lista `IN` sem fim.
      take: 200,
    });
    if (welcome.length === 0) return false;
    const byIp = await this.prisma.publicOrderTicket.count({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        sourceIpHash: input.sourceIpHash,
        couponId: { in: welcome.map((coupon) => coupon.id) },
        status: { notIn: TICKETS_THAT_NEVER_HAPPENED },
        createdAt: {
          gte: new Date(input.now.getTime() - FIRST_ORDER_IP_WINDOW_MS),
        },
      },
    });
    return byIp > 0;
  }

  /**
   * Apenas o motivo fechado vai para o LOG.
   *
   * `debug` e nao `warn`: cupom recusado e o caminho normal de quem digita
   * errado, e um log de aviso por tentativa transformaria o painel de erros em
   * ruido no primeiro dia de promocao. Codigo digitado e identificadores ficam
   * fora do log; suporte usa a trilha transacional autorizada quando necessario.
   */
  private logRefusal(
    reason: CouponRefusal,
    scope?: CouponScope,
    couponId?: string,
  ) {
    // Codigo digitado e identificador de filial nao pertencem ao log. O motivo
    // tem cardinalidade fechada e basta para operacao/metricas.
    this.logger.debug(`Cupom recusado (${reason})`);
    // c4: a recusa conta POR CUPOM (nunca por cliente) quando o cupom existe.
    if (scope && couponId) this.emitRefusal(scope, couponId, reason);
  }

  private emitRefusal(
    scope: CouponScope,
    couponId: string,
    reason: CouponRefusal | 'QUOTE_STALE',
  ) {
    const listener = this.refusalListener;
    if (!listener) return;
    try {
      listener(scope, couponId, reason);
    } catch {
      /* contar recusa nunca derruba a recusa */
    }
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
