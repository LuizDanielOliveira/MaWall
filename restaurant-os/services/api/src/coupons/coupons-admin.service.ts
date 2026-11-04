import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CouponType, Prisma } from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { resolveReleaseCapabilitiesFrom } from '../config/release-capabilities';
import { PrismaService } from '../database/prisma.service';
import {
  couponLifecycle,
  refuseCouponDraft,
  type CouponDraft,
  type CouponLifecycle,
} from './coupon-admin-rules';
import { normalizeCouponCode } from './coupon-rules';
import type { CouponQueryDto } from './dto/coupon-query.dto';
import type { CreateCouponDto } from './dto/create-coupon.dto';
import type { UpdateCouponDto } from './dto/update-coupon.dto';

/** As colunas que a tela do dono le. Uma lista so, usada em todas as consultas. */
const ADMIN_COUPON_FIELDS = {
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
  // Os cinco da Loja App v5 (§2.7). `storeCustomerAccountId` NAO entra: a
  // recompensa do clube presa a uma conta e do cliente, e a lista do dono nao
  // e o lugar de ver a quem cada resgate pertence.
  isPublic: true,
  brandId: true,
  isWelcome: true,
  firstOrderOnly: true,
  headline: true,
  description: true,
  createdAt: true,
  updatedAt: true,
} as const;

type AdminCouponRow = Prisma.CouponGetPayload<{
  select: typeof ADMIN_COUPON_FIELDS;
}>;

export type CouponSummary = {
  id: string;
  code: string;
  type: CouponType;
  active: boolean;
  percentOff: number | null;
  amountOffCents: number | null;
  minSubtotalCents: number;
  startsAt: Date | null;
  endsAt: Date | null;
  maxRedemptionsPerPhone: number;
  appliesToPickup: boolean;
  appliesToDelivery: boolean;
  isPublic: boolean;
  isWelcome: boolean;
  brandId: string | null;
  firstOrderOnly: boolean;
  headline: string | null;
  description: string | null;
  createdAt: Date;
  updatedAt: Date;
  status: CouponLifecycle;
  /**
   * O CONSUMO, que e a pergunta que o dono faz olhando a lista.
   *
   * `remaining` e `null` quando nao ha teto, e nao zero — pelo mesmo motivo do
   * `quoteQuota.remaining` da loja: zero afirmaria que a promocao acabou.
   */
  usage: {
    redeemed: number;
    cap: number;
    remaining: number | null;
  };
};

export type CouponDetail = CouponSummary & {
  usage: CouponSummary['usage'] & {
    /**
     * As linhas do LIVRO (`CouponRedemption`), contadas de verdade.
     *
     * Vem junto do contador de proposito: os dois numeros nascem na mesma
     * transacao de `redeemOnAccept` e deveriam ser iguais para sempre. Mostrar
     * so um esconderia a unica divergencia que ninguem procura — e quando o
     * dono perguntar "quem usou meu cupom de R$ 20", a resposta comeca por
     * aqui. Ele nao esta na LISTA porque um join por linha em toda abertura de
     * tela nao compra nada que o contador ja nao diga.
     */
    ledger: number;
    lastRedeemedAt: Date | null;
  };
};

/**
 * =====================================================================
 * A ADMINISTRACAO DO CUPOM — a superficie que o cabecalho do modulo prometia.
 * =====================================================================
 *
 * `coupons.module.ts` dizia, desde o primeiro dia da frente D1, que a
 * administracao "mora onde as outras configuracoes da filial ja moram". Ela
 * nunca nasceu: a regra de aplicacao, a cotacao, o debito por CAS e o livro de
 * resgates estavam todos prontos e inalcancaveis, porque a unica forma de um
 * cupom existir era um INSERT a mao no banco. Este servico e a outra metade.
 *
 * ELE NAO INVENTA REGRA. Tudo que ele expoe ja estava no schema e em
 * `coupon-rules.ts`; o que ele acrescenta e a recusa LEGIVEL (ver
 * `coupon-admin-rules.ts`) e o escopo por filial em toda consulta.
 *
 * DINHEIRO, E POR ISSO TRES CUIDADOS. Criar promocao nao move centavo nenhum
 * agora, mas define quanto a loja vai deixar de receber depois:
 *
 *   1. toda mutacao exige `Idempotency-Key` (o controller inteiro esta sob
 *      `@RequireTransactionalMutations`), porque um duplo clique no formulario
 *      nao pode virar duas promocoes com o mesmo codigo — a segunda falharia na
 *      unique, mas com um teto diferente ninguem saberia qual venceu;
 *   2. toda mutacao e AUDITADA com o antes e o depois, como o slug da loja: o
 *      dia em que o desconto aparecer no relatorio maior do que o combinado, a
 *      pergunta vai ser "quem mudou o teto e quando";
 *   3. nenhuma escrita usa `update` por chave primaria. `updateMany` com
 *      tenant e filial no filtro, pela mesma razao escrita em `claimSlug`: por
 *      `id` o `where` nao aceita tenant, e escrita sem escopo e exatamente o
 *      que o guard de tenant existe para impedir.
 *
 * NAO HA APAGAR, e a ausencia e deliberada. `CouponRedemption` cai por
 * `onDelete: Cascade`, entao apagar um cupom usado apagaria junto o livro que
 * responde quem o usou — e o desconto continuaria gravado nas contas, sem nada
 * a que se referir. Promocao que acabou se PAUSA; o historico e o que sobra.
 */
@Injectable()
export class CouponsAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    private readonly config: ConfigService,
  ) {}

  async list(user: JwtPayload, query: CouponQueryDto) {
    const branchId = this.requireBranch(user);
    const now = new Date();
    const search = normalizeCouponCode(query.search);

    /*
     * O filtro de BUSCA e ESTADO mora aqui; o escopo de tenant/filial e
     * escrito no proprio call site de cada consulta logo abaixo. A catraca de
     * isolamento (`scripts/check-tenant-query-scoping.mjs`) le o argumento da
     * chamada: escopo que so existe numa variavel e invisivel para ela, e uma
     * consulta de cupom sem tenant seria promocao de um restaurante aparecendo
     * na tela de outro.
     */
    const filtros: Prisma.CouponWhereInput = {
      // O codigo guardado ja e MAIUSCULO e sem acento, e a busca passa pela
      // mesma normalizacao do cliente — sem isso, procurar "bemvindo" na
      // propria tela nao acharia o cupom que o dono acabou de criar.
      ...(search ? { code: { contains: search } } : {}),
      ...statusFilter(query.status, now),
    };

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.coupon.findMany({
        where: { tenantId: user.tenantId, branchId, ...filtros },
        select: ADMIN_COUPON_FIELDS,
        // Mais novo primeiro: a promocao que o dono acabou de cadastrar e a que
        // ele quer conferir. `code` desempata para a ordem ser estavel entre
        // duas aberturas da mesma tela, como em `automaticFreeShipping`.
        orderBy: [{ createdAt: 'desc' }, { code: 'asc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.coupon.count({
        where: { tenantId: user.tenantId, branchId, ...filtros },
      }),
    ]);

    return {
      data: rows.map((row) => summarize(row, now)),
      total,
      page: query.page,
      limit: query.limit,
      /*
       * A PAREDE, DITA EM VOZ ALTA — e o campo mais importante desta resposta.
       *
       * `PUBLIC_COUPON` e uma capacidade de release com `safeDefault: false`,
       * resolvida `&& PUBLIC_STOREFRONT`. Ate 14/09/2026 ela tambem estava em
       * `BETA_BLOCKED_CONDITIONAL_CAPABILITIES` (`PUBLIC_LINK_NOT_REVALIDATED`)
       * e nem com a env ligada o cupom valia em producao; essa trava de codigo
       * caiu, e hoje quem decide e a env — desligada ate o dono vira-la
       * (decisao de 24/09/2026, tarefa 22: "preparar tudo; eu ligo depois").
       * Com ela off, `public-store.controller.ts` recusa `dto.couponCode` e nem
       * sequer encaminha o subtotal para a promocao automatica.
       *
       * O cadastro NAO e bloqueado por isso, e a escolha e deliberada: promocao
       * preparada antes de a chave virar e trabalho legitimo, e esconder a tela
       * so faria o dono cadastrar por outro caminho. O que nao pode acontecer e
       * ele anunciar no Instagram um cupom que a loja recusa em silencio —
       * entao a tela recebe o estado efetivo da capacidade junto da lista e
       * avisa.
       *
       * O LADO INVERSO VALE NO DIA DE VIRAR: toda promocao ATIVA cadastrada
       * enquanto a chave estava off — inclusive a automatica, que nao pede
       * codigo — passa a valer no mesmo instante em que a env liga.
       *
       * A licao que este campo carrega ja custou caro uma vez, no `onlinePixMode`
       * de uma filial: configuracao escrita atras de uma parede nao e inofensiva,
       * ela e uma decisao adiada que vence sozinha no dia em que a parede cai.
       */
      capabilities: { coupon: this.couponsApplyToday() },
    };
  }

  async findOne(user: JwtPayload, id: string): Promise<CouponDetail> {
    const branchId = this.requireBranch(user);
    const coupon = await this.require(user, branchId, id);
    const now = new Date();

    const [ledger, last] = await this.prisma.$transaction([
      this.prisma.couponRedemption.count({
        where: { tenantId: user.tenantId, branchId, couponId: id },
      }),
      this.prisma.couponRedemption.findFirst({
        where: { tenantId: user.tenantId, branchId, couponId: id },
        select: { createdAt: true },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    const summary = summarize(coupon, now);
    return {
      ...summary,
      usage: {
        ...summary.usage,
        ledger,
        lastRedeemedAt: last?.createdAt ?? null,
      },
    };
  }

  async create(user: JwtPayload, dto: CreateCouponDto): Promise<CouponSummary> {
    const branchId = this.requireBranch(user);

    const draft: CouponDraft = {
      code: dto.code,
      type: dto.type,
      // Os defaults sao os DA COLUNA, repetidos aqui porque a validacao pura
      // decide sobre o estado final e nao sobre o corpo: um `undefined` que
      // chegasse ate ela viraria "cupom sem modalidade" sem que ninguem tivesse
      // desligado nada.
      percentOff: dto.percentOff ?? null,
      amountOffCents: dto.amountOffCents ?? null,
      minSubtotalCents: dto.minSubtotalCents ?? 0,
      startsAt: parseInstant(dto.startsAt, 'inicio'),
      endsAt: parseInstant(dto.endsAt, 'fim'),
      maxRedemptions: dto.maxRedemptions ?? 0,
      maxRedemptionsPerPhone: dto.maxRedemptionsPerPhone ?? 1,
      appliesToPickup: dto.appliesToPickup ?? true,
      appliesToDelivery: dto.appliesToDelivery ?? true,
      isPublic: dto.isPublic ?? false,
      isWelcome: dto.isWelcome ?? false,
      firstOrderOnly: dto.firstOrderOnly ?? false,
      headline: normalizeCopy(dto.headline),
      description: normalizeCopy(dto.description),
    };
    this.assertPossible(draft);

    await this.assertBrand(user, branchId, dto.brandId, draft.isWelcome);

    const code = normalizeCouponCode(draft.code);
    await this.assertCodeIsFree(user, branchId, code, null);
    if (draft.isWelcome) {
      await this.assertWelcomeSlotIsFree(user, branchId, null);
    }

    const created = await this.write(() =>
      this.prisma.coupon.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          code,
          type: draft.type,
          percentOff: draft.percentOff,
          amountOffCents: draft.amountOffCents,
          minSubtotalCents: draft.minSubtotalCents,
          startsAt: draft.startsAt,
          endsAt: draft.endsAt,
          maxRedemptions: draft.maxRedemptions,
          maxRedemptionsPerPhone: draft.maxRedemptionsPerPhone,
          appliesToPickup: draft.appliesToPickup,
          appliesToDelivery: draft.appliesToDelivery,
          isPublic: draft.isPublic,
          isWelcome: draft.isWelcome,
          brandId: dto.brandId ?? null,
          firstOrderOnly: draft.firstOrderOnly,
          headline: draft.headline,
          description: draft.description,
        },
        select: ADMIN_COUPON_FIELDS,
      }),
    );

    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'coupon.created',
      entity: 'Coupon',
      entityId: created.id,
      after: auditShape(created),
    });

    return summarize(created, new Date());
  }

  async update(
    user: JwtPayload,
    id: string,
    dto: UpdateCouponDto,
  ): Promise<CouponSummary> {
    const branchId = this.requireBranch(user);
    const current = await this.require(user, branchId, id);

    /*
     * MUDAR O TIPO LIMPA O VALOR DO TIPO ANTIGO.
     *
     * O valor guardado so sobrevive quando o tipo FINAL e o mesmo que estava
     * la; caso contrario ele vai a `null`. Nao e correcao silenciosa —
     * `Coupon_value_matches_type` proibe FREE_SHIPPING com `percentOff`, entao
     * "agora este cupom e frete gratis" nao tem segunda leitura possivel. A
     * alternativa seria recusar e mandar o dono zerar um campo que a tela nem
     * mostra mais depois de ele trocar o tipo.
     */
    const type = dto.type ?? current.type;
    const draft: CouponDraft = {
      code: dto.code ?? current.code,
      type,
      percentOff:
        type === CouponType.PERCENT
          ? (dto.percentOff ??
            (current.type === CouponType.PERCENT ? current.percentOff : null))
          : null,
      amountOffCents:
        type === CouponType.FIXED
          ? (dto.amountOffCents ??
            (current.type === CouponType.FIXED ? current.amountOffCents : null))
          : null,
      minSubtotalCents: dto.minSubtotalCents ?? current.minSubtotalCents,
      startsAt:
        dto.startsAt === undefined
          ? current.startsAt
          : parseInstant(dto.startsAt, 'inicio'),
      endsAt:
        dto.endsAt === undefined
          ? current.endsAt
          : parseInstant(dto.endsAt, 'fim'),
      maxRedemptions: dto.maxRedemptions ?? current.maxRedemptions,
      maxRedemptionsPerPhone:
        dto.maxRedemptionsPerPhone ?? current.maxRedemptionsPerPhone,
      appliesToPickup: dto.appliesToPickup ?? current.appliesToPickup,
      appliesToDelivery: dto.appliesToDelivery ?? current.appliesToDelivery,
      isPublic: dto.isPublic ?? current.isPublic,
      isWelcome: dto.isWelcome ?? current.isWelcome,
      firstOrderOnly: dto.firstOrderOnly ?? current.firstOrderOnly,
      headline:
        dto.headline === undefined
          ? current.headline
          : normalizeCopy(dto.headline),
      description:
        dto.description === undefined
          ? current.description
          : normalizeCopy(dto.description),
    };
    this.assertPossible(draft);
    await this.assertBrand(
      user,
      branchId,
      dto.brandId === undefined ? current.brandId : dto.brandId,
      draft.isWelcome,
    );

    // Virou boas-vindas AGORA (ou continua sendo, ativo): a vaga da filial
    // precisa estar livre. O indice parcial no banco e a rede; esta e a frase.
    if (draft.isWelcome && current.active) {
      await this.assertWelcomeSlotIsFree(user, branchId, id);
    }

    const code = normalizeCouponCode(draft.code);
    if (code !== current.code) {
      /*
       * O CODIGO E A IDENTIDADE DA PROMOCAO DEPOIS DO PRIMEIRO RESGATE.
       *
       * `redeemedCount` e o livro continuam apontando para a MESMA linha, entao
       * renomear "BEMVINDO10" para "NATAL50" faria os cinquenta resgates da
       * promocao de boas-vindas aparecerem no relatorio como resgates da
       * promocao de Natal. Enquanto ninguem usou, o codigo ainda e so um
       * rascunho — e corrigir um erro de digitacao ali e legitimo.
       */
      if (current.redeemedCount > 0) {
        throw new ConflictException(
          'Este cupom ja foi usado e o codigo nao pode mais mudar. Crie uma ' +
            'nova promocao e pause esta.',
        );
      }
      await this.assertCodeIsFree(user, branchId, code, id);
    }

    await this.write(() =>
      this.prisma.coupon.updateMany({
        where: { tenantId: user.tenantId, branchId, id },
        data: {
          code,
          type: draft.type,
          percentOff: draft.percentOff,
          amountOffCents: draft.amountOffCents,
          minSubtotalCents: draft.minSubtotalCents,
          startsAt: draft.startsAt,
          endsAt: draft.endsAt,
          maxRedemptions: draft.maxRedemptions,
          maxRedemptionsPerPhone: draft.maxRedemptionsPerPhone,
          appliesToPickup: draft.appliesToPickup,
          appliesToDelivery: draft.appliesToDelivery,
          isPublic: draft.isPublic,
          isWelcome: draft.isWelcome,
          ...(dto.brandId === undefined ? {} : { brandId: dto.brandId }),
          firstOrderOnly: draft.firstOrderOnly,
          headline: draft.headline,
          description: draft.description,
        },
      }),
    );

    const updated = await this.require(user, branchId, id);
    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'coupon.updated',
      entity: 'Coupon',
      entityId: id,
      before: auditShape(current),
      after: auditShape(updated),
    });

    return summarize(updated, new Date());
  }

  /**
   * O interruptor da promocao. Pausar tem efeito IMEDIATO no resgate: a
   * cotacao relee o cupom a cada chamada e `decideCoupon` recusa `active:
   * false` antes de qualquer outra pergunta. O token ja assinado tambem nao
   * salva ninguem — `resolveForOrder` releu do banco justamente por isso.
   */
  async setActive(
    user: JwtPayload,
    id: string,
    active: boolean,
  ): Promise<CouponSummary> {
    const branchId = this.requireBranch(user);
    const current = await this.require(user, branchId, id);

    if (current.active === active) return summarize(current, new Date());

    // Reativar um cupom de boas-vindas enquanto OUTRO esta ativo colidiria no
    // indice parcial; a frase legivel sai daqui, o indice continua sendo a rede.
    if (active && current.isWelcome) {
      await this.assertWelcomeSlotIsFree(user, branchId, id);
    }

    await this.write(() =>
      this.prisma.coupon.updateMany({
        where: { tenantId: user.tenantId, branchId, id },
        data: { active },
      }),
    );

    const updated = await this.require(user, branchId, id);
    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: active ? 'coupon.resumed' : 'coupon.paused',
      entity: 'Coupon',
      entityId: id,
      before: { active: current.active },
      after: { active: updated.active },
    });

    return summarize(updated, new Date());
  }

  /**
   * O cupom desta filial, ou 404.
   *
   * `findFirst` com tenant e filial no `where`, e nao `findUnique` por `id`: o
   * id e um uuid de outra loja tambem e um uuid, e sem o escopo a resposta
   * seria o cupom do concorrente. 404 e nao 403 de proposito — dizer "existe,
   * mas nao e seu" ja e responder sobre a promocao de outra loja.
   */
  private async require(
    user: JwtPayload,
    branchId: string,
    id: string,
  ): Promise<AdminCouponRow> {
    const coupon = await this.prisma.coupon.findFirst({
      where: { tenantId: user.tenantId, branchId, id },
      select: ADMIN_COUPON_FIELDS,
    });
    if (!coupon) throw new NotFoundException('Cupom nao encontrado');
    return coupon;
  }

  private assertPossible(draft: CouponDraft) {
    const problem = refuseCouponDraft(draft);
    if (problem) {
      throw new BadRequestException({
        statusCode: 400,
        code: problem.reason,
        message: problem.message,
      });
    }
  }

  /**
   * A unicidade e por `(tenant, filial, code)`, e a checagem aqui existe pela
   * MENSAGEM: a colisao na unique chega como erro de driver. A corrida entre a
   * conferencia e o insert continua coberta pelo indice — ver `write`.
   */
  private async assertCodeIsFree(
    user: JwtPayload,
    branchId: string,
    code: string,
    exceptId: string | null,
  ) {
    const taken = await this.prisma.coupon.findFirst({
      where: { tenantId: user.tenantId, branchId, code },
      select: { id: true, brand: { select: { name: true } } },
    });
    if (taken && taken.id !== exceptId) {
      // O codigo e unico na filial, entao o que colide pode estar em outra loja.
      throw new ConflictException(
        taken.brand
          ? `Ja existe um cupom com este codigo na marca ${taken.brand.name}.`
          : 'Ja existe um cupom com este codigo.',
      );
    }
  }

  /**
   * Marca de outra filial e recusa legivel. Boas-vindas tem uma vaga so por
   * filial (ver abaixo), entao vale em todas as lojas e nao aceita marca.
   */
  private async assertBrand(
    user: JwtPayload,
    branchId: string,
    brandId: string | null | undefined,
    isWelcome: boolean,
  ) {
    if (!brandId) return;
    if (isWelcome) {
      throw new BadRequestException(
        'O cupom de boas-vindas vale para todas as lojas e nao pode ter marca.',
      );
    }
    const brand = await this.prisma.brand.findFirst({
      where: { tenantId: user.tenantId, branchId, id: brandId },
      select: { id: true },
    });
    if (!brand) throw new BadRequestException('Marca nao encontrada.');
  }

  /**
   * UM CUPOM DE BOAS-VINDAS ATIVO POR FILIAL (Loja App v5, §2.7).
   *
   * O indice parcial `Coupon_one_welcome_per_branch_key` (`isWelcome AND
   * active`) recusa sozinho; esta conferencia existe pela MENSAGEM, como a do
   * codigo. Dois de boas-vindas ativos ao mesmo tempo seriam duas faixas
   * disputando a mesma linha da tela, e a loja mostraria uma e cobraria outra.
   */
  private async assertWelcomeSlotIsFree(
    user: JwtPayload,
    branchId: string,
    exceptId: string | null,
  ) {
    const taken = await this.prisma.coupon.findFirst({
      where: {
        tenantId: user.tenantId,
        branchId,
        isWelcome: true,
        active: true,
      },
      select: { id: true, code: true },
    });
    if (taken && taken.id !== exceptId) {
      throw new ConflictException(
        `Ja existe um cupom de boas-vindas ativo nesta filial (${taken.code}). ` +
          'Pause-o antes de ligar outro.',
      );
    }
  }

  /**
   * Traduz a violacao de indice unico em conflito legivel.
   *
   * Duas abas do mesmo dono cadastrando o mesmo codigo passam as duas pela
   * conferencia acima e uma delas colide no indice — que e o desfecho certo, e
   * nao um 500. O indice parcial do boas-vindas cai no mesmo `P2002`, e o alvo
   * (`meta.target`) e o que separa as duas frases.
   */
  private async write<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        if (JSON.stringify(error.meta ?? {}).includes('welcome')) {
          throw new ConflictException(
            'Ja existe um cupom de boas-vindas ativo nesta filial. Pause-o antes de ligar outro.',
          );
        }
        throw new ConflictException('Ja existe um cupom com este codigo.');
      }
      throw error;
    }
  }

  /**
   * O cupom vale HOJE, neste processo? Mesma fonte e mesma leitura do
   * storefront publico (`resolveReleaseCapabilitiesFrom` sobre o `ConfigService`),
   * porque duas leituras da mesma capacidade divergem no primeiro deploy — e a
   * tela do dono estaria afirmando o contrario do que a loja responde.
   */
  private couponsApplyToday(): boolean {
    return resolveReleaseCapabilitiesFrom((key) => this.config.get(key))
      .PUBLIC_COUPON;
  }

  private requireBranch(user: JwtPayload) {
    if (!user.branchId) throw new BadRequestException('Selecione uma filial');
    return user.branchId;
  }
}

function summarize(coupon: AdminCouponRow, now: Date): CouponSummary {
  return {
    id: coupon.id,
    code: coupon.code,
    type: coupon.type,
    active: coupon.active,
    percentOff: coupon.percentOff,
    amountOffCents: coupon.amountOffCents,
    minSubtotalCents: coupon.minSubtotalCents,
    startsAt: coupon.startsAt,
    endsAt: coupon.endsAt,
    maxRedemptionsPerPhone: coupon.maxRedemptionsPerPhone,
    appliesToPickup: coupon.appliesToPickup,
    appliesToDelivery: coupon.appliesToDelivery,
    isPublic: coupon.isPublic,
    isWelcome: coupon.isWelcome,
    brandId: coupon.brandId ?? null,
    firstOrderOnly: coupon.firstOrderOnly,
    headline: coupon.headline,
    description: coupon.description,
    createdAt: coupon.createdAt,
    updatedAt: coupon.updatedAt,
    status: couponLifecycle(coupon, now),
    usage: {
      redeemed: coupon.redeemedCount,
      cap: coupon.maxRedemptions,
      remaining:
        coupon.maxRedemptions > 0
          ? Math.max(0, coupon.maxRedemptions - coupon.redeemedCount)
          : null,
    },
  };
}

/**
 * O retrato que vai para a trilha. Nao e a linha inteira de proposito:
 * `createdAt`/`updatedAt` sao ruido num diff, e o que a auditoria precisa
 * responder e o que MUDOU no dinheiro da promocao.
 */
function auditShape(coupon: AdminCouponRow) {
  return {
    code: coupon.code,
    type: coupon.type,
    active: coupon.active,
    percentOff: coupon.percentOff,
    amountOffCents: coupon.amountOffCents,
    minSubtotalCents: coupon.minSubtotalCents,
    startsAt: coupon.startsAt?.toISOString() ?? null,
    endsAt: coupon.endsAt?.toISOString() ?? null,
    maxRedemptions: coupon.maxRedemptions,
    maxRedemptionsPerPhone: coupon.maxRedemptionsPerPhone,
    appliesToPickup: coupon.appliesToPickup,
    appliesToDelivery: coupon.appliesToDelivery,
    isPublic: coupon.isPublic,
    isWelcome: coupon.isWelcome,
    brandId: coupon.brandId ?? null,
    firstOrderOnly: coupon.firstOrderOnly,
    headline: coupon.headline,
    description: coupon.description,
  };
}

/** Titulo/descricao aparados; vazio vira `null`, nunca "". */
function normalizeCopy(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * OS QUATRO ESTADOS, traduzidos para o que o banco consegue comparar sozinho.
 *
 * Cada ramo espelha exatamente um ramo de `couponLifecycle`, e os quatro sao
 * mutuamente exclusivos: um cupom pausado que ja venceu aparece em `EXPIRED` e
 * NAO em `PAUSED`, porque e isso que o rotulo da linha vai dizer. Filtro e
 * rotulo que discordam produzem uma tela em que o dono clica em "pausados",
 * encontra a promocao e le "vencida" ao lado dela.
 */
function statusFilter(
  status: CouponQueryDto['status'],
  now: Date,
): Prisma.CouponWhereInput {
  const naoVenceu: Prisma.CouponWhereInput = {
    OR: [{ endsAt: null }, { endsAt: { gt: now } }],
  };

  switch (status) {
    case 'EXPIRED':
      return { endsAt: { lte: now } };
    case 'PAUSED':
      return { active: false, ...naoVenceu };
    case 'SCHEDULED':
      return { active: true, startsAt: { gt: now }, ...naoVenceu };
    case 'ACTIVE':
      return {
        active: true,
        AND: [
          { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
          naoVenceu,
        ],
      };
    default:
      return {};
  }
}

/**
 * `null` limpa a data, ausente ja foi resolvido pelo chamador, e texto invalido
 * e 400 com o nome do campo — `@IsISO8601` ja recusou o grosso, e este guarda
 * o resto (uma data sintaticamente valida que o `Date` nao representa).
 */
function parseInstant(
  value: string | null | undefined,
  field: 'inicio' | 'fim',
): Date | null {
  if (value === undefined || value === null) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new BadRequestException(`Data de ${field} invalida.`);
  }
  return parsed;
}
