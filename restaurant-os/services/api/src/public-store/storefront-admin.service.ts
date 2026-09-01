import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { StorefrontSlugStatus } from '@prisma/client';
import {
  localDateKey,
  MAX_PUBLIC_ORDER_CENTS,
} from '@restaurant-os/money-core';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import {
  normalizeSlug,
  PublicStoreResolverService,
} from './public-store-resolver.service';
import { QuoteQuotaService } from './quote-quota.service';
import { StorefrontFunnelService } from './storefront-funnel.service';

export type StorefrontConfig = {
  enabled: boolean;
  slug: string | null;
  retiredSlugs: string[];
  logoUrl: string | null;
  coverUrl: string | null;
  description: string | null;
  contactPhone: string | null;
  autoAccept: boolean;
  acceptsDelivery: boolean;
  acceptsPickup: boolean;
  minOrderCents: number;
  prepMinutesMin: number;
  prepMinutesMax: number;
  notice: string | null;
  /** Tema da vitrine — no vocabulario minusculo que a loja publica consome. */
  theme: 'light' | 'dark' | 'auto';
  /** Pix online: lido pelo servico de pedidos e ate agora sem tela que gravasse. */
  onlinePixMode: 'DISABLED' | 'OFFERED' | 'REQUIRED';
  prepayAboveCents: number;
  /**
   * Vale-refeicao na porta. Booleano porque nao existe "exigir vale" — ver
   * `publicOrderAcceptsVoucher` no schema.
   */
  acceptsVoucher: boolean;
  /**
   * Cartao pago dentro do link. Booleano pelo mesmo motivo do vale: nao existe
   * "exigir cartao" — quem quer o dinheiro antes de produzir usa o Pix, que e
   * mais barato para a loja e nao vira contestacao meses depois.
   */
  acceptsOnlineCard: boolean;
  /** As tres formas que se pagam na porta. Nascem LIGADAS — ver o schema. */
  acceptsCashOnDelivery: boolean;
  acceptsCardOnDelivery: boolean;
  acceptsPixOnDelivery: boolean;
  /** O pedido pago online so chega a loja depois que o dinheiro entra. */
  paymentFirst: boolean;
  /** Teto de parcelas da filial. `1` = so a vista. */
  cardMaxInstallments: number;
  /** Piso por parcela, em centavos. `0` desliga o piso. */
  cardMinInstallmentCents: number;
  /** Os oito tetos, na MESMA nomenclatura que a tela usa para escreve-los. */
  hourlyCap: number;
  hourlyValueCapCents: number;
  maxOrderCents: number;
  maxItems: number;
  maxChangeCents: number;
  changeHourlyCapCents: number;
  quoteHourlyCap: number;
  autoAcceptHourlyCap: number;
  /**
   * Consumo da hora corrente no teto agregado de cotacoes de entrega.
   *
   * E AQUI, e nao no `/metrics`, que o consumo por filial aparece: este
   * endpoint ja exige `branch.manage` e ja e escopado ao tenant de quem chama,
   * enquanto uma serie Prometheus rotulada por filial cresceria com o numero de
   * clientes da plataforma e colocaria identificador de cliente na telemetria —
   * o que `metrics.service.spec.ts` afirma que este sistema nao faz.
   *
   * `limit: 0` significa teto desligado; `remaining` e nulo no mesmo caso.
   */
  quoteQuota: {
    limit: number;
    used: number;
    remaining: number | null;
    resetInSeconds: number;
  };
  /**
   * O FUNIL da janela recente. Ver `StorefrontFunnelService`: visita e contada,
   * pedido e DERIVADO da tabela de tickets — contar pedido de novo criaria uma
   * segunda verdade sobre o mesmo numero.
   */
  funnel: {
    windowHours: number;
    visits: number;
    orders: number;
    /** `null` sem visita: zero por cento afirmaria que ninguem que entrou comprou. */
    conversionPercent: number | null;
  };
};

/**
 * Administração do link público.
 *
 * Definir o endereço de uma loja é uma ação privilegiada e irreversível na
 * prática: o slug entra em cartão, em bio de Instagram e em conversa de
 * WhatsApp, e nunca mais é liberado para ninguém. Por isso tudo aqui é
 * auditado e exige `branch.manage`.
 */
@Injectable()
export class StorefrontAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    private readonly resolver: PublicStoreResolverService,
    private readonly quota: QuoteQuotaService,
    private readonly funnel: StorefrontFunnelService,
  ) {}

  async get(user: JwtPayload): Promise<StorefrontConfig> {
    const branchId = this.requireBranch(user);

    const branch = await this.prisma.branch.findFirst({
      where: { tenantId: user.tenantId, id: branchId },
      select: {
        publicOrderingEnabled: true,
        publicStoreLogoUrl: true,
        publicStoreCoverUrl: true,
        publicStoreDescription: true,
        publicStoreContactPhone: true,
      },
    });
    if (!branch) throw new NotFoundException('Filial nao encontrada');

    const slugs = await this.prisma.branchStorefrontSlug.findMany({
      where: { tenantId: user.tenantId, branchId },
      select: { slug: true, status: true },
      orderBy: [{ createdAt: 'desc' }],
    });

    const settings = await this.prisma.branchSettings.findFirst({
      where: { tenantId: user.tenantId, branchId },
      select: {
        publicOrderAutoAccept: true,
        publicOrderAcceptsDelivery: true,
        publicOrderAcceptsPickup: true,
        publicOrderMinTotalCents: true,
        publicStorePrepMinutesMin: true,
        publicStorePrepMinutesMax: true,
        publicStoreNotice: true,
        publicStoreTheme: true,
        publicOrderOnlinePixMode: true,
        publicOrderPrepayAboveCents: true,
        publicOrderAcceptsVoucher: true,
        publicOrderAcceptsOnlineCard: true,
        publicOrderCardMaxInstallments: true,
        publicOrderCardMinInstallmentCents: true,
        publicOrderAcceptsCashOnDelivery: true,
        publicOrderAcceptsCardOnDelivery: true,
        publicOrderAcceptsPixOnDelivery: true,
        publicOrderPaymentFirst: true,
        publicQuoteHourlyCap: true,
        publicOrderHourlyCap: true,
        publicOrderHourlyValueCapCents: true,
        publicOrderMaxTotalCents: true,
        publicOrderMaxItems: true,
        publicOrderMaxChangeCents: true,
        publicOrderChangeHourlyCapCents: true,
        publicOrderAutoAcceptHourlyCap: true,
      },
    });

    const quoteQuota = await this.quota.snapshot(
      { tenantId: user.tenantId, branchId },
      settings?.publicQuoteHourlyCap ?? 0,
    );

    // 24h e a janela que responde "o link vendeu ontem?", que e a pergunta que
    // o dono faz. Uma janela de 7 dias esconderia a queda de hoje na media.
    const funnel = await this.funnel.summary({
      tenantId: user.tenantId,
      branchId,
    });

    return {
      enabled: branch.publicOrderingEnabled,
      slug:
        slugs.find((item) => item.status === StorefrontSlugStatus.ACTIVE)
          ?.slug ?? null,
      retiredSlugs: slugs
        .filter((item) => item.status === StorefrontSlugStatus.RETIRED)
        .map((item) => item.slug),
      logoUrl: branch.publicStoreLogoUrl,
      coverUrl: branch.publicStoreCoverUrl,
      description: branch.publicStoreDescription,
      contactPhone: branch.publicStoreContactPhone,
      autoAccept: settings?.publicOrderAutoAccept ?? false,
      // Os mesmos padrões do schema: sem linha de settings, a entrega nasce
      // desligada e a retirada ligada. Repeti-los aqui evita que a tela mostre
      // o contrário do que o storefront público responde ao cliente.
      acceptsDelivery: settings?.publicOrderAcceptsDelivery ?? false,
      acceptsPickup: settings?.publicOrderAcceptsPickup ?? true,
      minOrderCents: settings?.publicOrderMinTotalCents ?? 0,
      prepMinutesMin: settings?.publicStorePrepMinutesMin ?? 20,
      prepMinutesMax: settings?.publicStorePrepMinutesMax ?? 40,
      notice: settings?.publicStoreNotice ?? null,
      theme: (settings?.publicStoreTheme ?? 'LIGHT').toLowerCase() as
        'light' | 'dark' | 'auto',
      onlinePixMode: settings?.publicOrderOnlinePixMode ?? 'DISABLED',
      prepayAboveCents: settings?.publicOrderPrepayAboveCents ?? 0,
      // O mesmo padrao do schema, pelo motivo que `acceptsDelivery` acima ja
      // registra: filial sem linha de settings nao pode ver na tela o contrario
      // do que o storefront responde ao cliente.
      acceptsVoucher: settings?.publicOrderAcceptsVoucher ?? false,
      // Os tres do cartao seguem a mesma regra de default do vale acima: filial
      // sem linha de settings le na tela exatamente o que o storefront responde
      // ao cliente — desligado, a vista, piso de R$ 5.
      acceptsOnlineCard: settings?.publicOrderAcceptsOnlineCard ?? false,
      /*
       * OS MESMOS DEFAULTS DO SCHEMA, e aqui eles sao `true` — ao contrario de
       * todos os vizinhos.
       *
       * Repetir o default certo importa mais neste bloco do que nos outros: se
       * a tela lesse `false` para uma filial sem linha de settings, o dono veria
       * tres interruptores desligados numa loja que aceita dinheiro na porta
       * agora mesmo, e a primeira coisa que ele faria seria liga-los — gravando
       * uma linha para "corrigir" algo que ja estava certo. Um painel que
       * mostra o contrario do que o cliente ve ensina a nao confiar no painel.
       */
      acceptsCashOnDelivery: settings?.publicOrderAcceptsCashOnDelivery ?? true,
      acceptsCardOnDelivery: settings?.publicOrderAcceptsCardOnDelivery ?? true,
      acceptsPixOnDelivery: settings?.publicOrderAcceptsPixOnDelivery ?? true,
      paymentFirst: settings?.publicOrderPaymentFirst ?? false,
      cardMaxInstallments: settings?.publicOrderCardMaxInstallments ?? 1,
      cardMinInstallmentCents:
        settings?.publicOrderCardMinInstallmentCents ?? 500,
      /*
       * OS TETOS VOLTAM NA LEITURA, e nao so na escrita.
       *
       * Sem isto o dono GRAVA e nao CONFERE: a tela nao consegue mostrar o
       * valor atual, e o resumo que diz "conjunto defensivo aplicado" nunca
       * acende, porque ele deriva dos valores lidos. Um painel que aceita
       * comando e nao mostra estado obriga a decorar o que foi digitado — e no
       * dia do ataque ninguem lembra.
       *
       * Os padroes repetidos aqui sao os MESMOS do schema, pelo motivo que o
       * comentario de `acceptsDelivery` acima ja registra: filial sem linha de
       * settings nao pode ver na tela o contrario do que o storefront responde.
       */
      hourlyCap: settings?.publicOrderHourlyCap ?? 120,
      hourlyValueCapCents: settings?.publicOrderHourlyValueCapCents ?? 0,
      /*
       * O TETO PARA FILIAL SEM LINHA DE SETTINGS.
       *
       * Aponta para `MAX_PUBLIC_ORDER_CENTS` e nao para um literal: este
       * fallback ja divergiu do default do schema uma vez — o schema subiu para
       * o teto da plataforma e este numero ficou em R$ 500, entao a filial sem
       * settings continuaria recusando encomenda grande enquanto a vizinha
       * aceitava. Duas fontes para o mesmo numero e garantia de divergir.
       */
      maxOrderCents:
        settings?.publicOrderMaxTotalCents ?? MAX_PUBLIC_ORDER_CENTS,
      maxItems: settings?.publicOrderMaxItems ?? 30,
      maxChangeCents: settings?.publicOrderMaxChangeCents ?? 10_000,
      changeHourlyCapCents: settings?.publicOrderChangeHourlyCapCents ?? 30_000,
      quoteHourlyCap: settings?.publicQuoteHourlyCap ?? 240,
      autoAcceptHourlyCap: settings?.publicOrderAutoAcceptHourlyCap ?? 20,
      quoteQuota,
      funnel,
    };
  }

  /**
   * Reivindica um endereço. O anterior é APOSENTADO, nunca apagado: enquanto a
   * linha existir, nenhum outro restaurante consegue reivindicá-lo, e o link
   * antigo continua redirecionando para o novo.
   */
  async claimSlug(user: JwtPayload, rawSlug: string) {
    const branchId = this.requireBranch(user);
    const slug = normalizeSlug(rawSlug);

    if (!slug) {
      throw new BadRequestException(
        'Use de 3 a 50 caracteres: letras minusculas, numeros e hifen',
      );
    }

    const reserved = await this.prisma.storefrontReservedSlug.findUnique({
      where: { slug },
      select: { slug: true },
    });
    if (reserved) {
      throw new ConflictException('Este endereco e reservado do sistema');
    }

    const current = await this.prisma.branchStorefrontSlug.findFirst({
      where: {
        tenantId: user.tenantId,
        branchId,
        status: StorefrontSlugStatus.ACTIVE,
      },
      select: { id: true, slug: true },
    });

    if (current?.slug === slug) return { slug };

    // A pergunta "alguém já tomou este endereço?" é global por natureza. Ela
    // mora no resolver, que é a única exceção de escopo sancionada do módulo.
    const owner = await this.resolver.ownerOf(slug);
    if (owner && owner.branchId !== branchId) {
      // Não diz de quem é. Um "já pertence ao Restaurante X" transformaria a
      // tela num diretório de concorrentes.
      throw new ConflictException('Este endereco ja esta em uso');
    }

    await this.prisma.$transaction(async (tx) => {
      if (current) {
        // Aposenta ANTES de criar: o índice parcial só admite um ACTIVE por
        // filial, então a ordem inversa colidiria com ela mesma.
        //
        // `updateMany` e não `update`: por chave primária o `where` não aceita
        // tenant, e uma escrita sem escopo neste módulo é justamente o que o
        // gate proíbe. Com `updateMany` o escopo entra no filtro de verdade.
        await tx.branchStorefrontSlug.updateMany({
          where: { tenantId: user.tenantId, branchId, id: current.id },
          data: {
            status: StorefrontSlugStatus.RETIRED,
            retiredAt: new Date(),
          },
        });
      }

      const reclaimable = owner?.branchId === branchId;
      if (reclaimable) {
        await tx.branchStorefrontSlug.updateMany({
          where: { tenantId: user.tenantId, branchId, slug },
          data: { status: StorefrontSlugStatus.ACTIVE, retiredAt: null },
        });
      } else {
        await tx.branchStorefrontSlug.create({
          data: {
            slug,
            tenantId: user.tenantId,
            branchId,
            createdBy: user.sub,
          },
        });
      }
    });

    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'storefront.slug_changed',
      entity: 'BranchStorefrontSlug',
      entityId: slug,
      before: current ? { slug: current.slug } : undefined,
      after: { slug },
    });

    return { slug };
  }

  async update(
    user: JwtPayload,
    input: {
      enabled?: boolean;
      autoAccept?: boolean;
      acceptsDelivery?: boolean;
      acceptsPickup?: boolean;
      minOrderCents?: number;
      prepMinutesMin?: number;
      prepMinutesMax?: number;
      notice?: string | null;
      /*
       * APARENCIA E PRE-PAGAMENTO. As faixas moram no DTO, como os tetos acima:
       * quem recusa `theme: 'sepia'` ou um modo de Pix inexistente e o
       * `@IsIn` de la, antes de chegar aqui.
       */
      theme?: 'light' | 'dark' | 'auto';
      onlinePixMode?: 'DISABLED' | 'OFFERED' | 'REQUIRED';
      prepayAboveCents?: number;
      acceptsVoucher?: boolean;
      acceptsOnlineCard?: boolean;
      acceptsCashOnDelivery?: boolean;
      acceptsCardOnDelivery?: boolean;
      acceptsPixOnDelivery?: boolean;
      paymentFirst?: boolean;
      cardMaxInstallments?: number;
      cardMinInstallmentCents?: number;
      logoUrl?: string | null;
      coverUrl?: string | null;
      description?: string | null;
      contactPhone?: string | null;
      /*
       * OS TETOS, AGORA GRAVAVEIS. As faixas moram no DTO
       * (`update-storefront.dto.ts`), que e quem recusa valor fora do
       * intervalo antes de chegar aqui — validar de novo neste ponto criaria
       * duas verdades sobre o mesmo limite.
       */
      hourlyCap?: number;
      hourlyValueCapCents?: number;
      maxOrderCents?: number;
      maxItems?: number;
      maxChangeCents?: number;
      changeHourlyCapCents?: number;
      quoteHourlyCap?: number;
      autoAcceptHourlyCap?: number;
      defensiveMode?: boolean;
    },
  ) {
    const branchId = this.requireBranch(user);

    if (input.enabled === true) {
      // Publicar sem endereço deixaria a loja num estado que não existe: ligada
      // e inalcançável.
      const active = await this.prisma.branchStorefrontSlug.count({
        where: {
          tenantId: user.tenantId,
          branchId,
          status: StorefrontSlugStatus.ACTIVE,
        },
      });
      if (active === 0) {
        throw new BadRequestException(
          'Defina o endereco do link antes de publicar',
        );
      }
    }

    if (
      input.autoAccept !== undefined ||
      input.acceptsDelivery !== undefined ||
      input.acceptsPickup !== undefined
    ) {
      // As três opções se contradizem entre si, então o que vale é o estado
      // RESULTANTE — o que fica no banco DEPOIS deste PUT. Comparar o payload
      // com o estado anterior deixava passar `{autoAccept: true,
      // acceptsDelivery: true}` no mesmo corpo: nenhum dos dois estava ligado
      // ainda quando a checagem rodava.
      const settings = await this.prisma.branchSettings.findFirst({
        where: { tenantId: user.tenantId, branchId },
        select: {
          publicOrderAutoAccept: true,
          publicOrderAcceptsDelivery: true,
          publicOrderAcceptsPickup: true,
        },
      });

      const autoAccept =
        input.autoAccept ?? settings?.publicOrderAutoAccept ?? false;
      const acceptsDelivery =
        input.acceptsDelivery ?? settings?.publicOrderAcceptsDelivery ?? false;
      const acceptsPickup =
        input.acceptsPickup ?? settings?.publicOrderAcceptsPickup ?? true;

      if (autoAccept && acceptsDelivery) {
        // Autoaceite + entrega é a única combinação em que um trote anônimo
        // despacha comida E entregador sem nenhum humano no caminho. Na
        // retirada o pior caso é comida parada no balcão; na entrega, alguém
        // sai de moto para um endereço onde não tem ninguém.
        throw new BadRequestException(
          'Aceite automatico e entrega nao podem ficar ligados juntos: escolha um dos dois ou mantenha a conferencia humana',
        );
      }

      if (!acceptsDelivery && !acceptsPickup) {
        // Sem nenhuma modalidade a loja continua no ar, o cliente monta a
        // sacola inteira e leva a recusa só no envio. Quem quer parar de
        // receber pedido despublica o link, que é uma porta fechada honesta.
        throw new BadRequestException(
          'A loja precisa aceitar retirada ou entrega: para parar de receber pedidos, despublique o link',
        );
      }
    }

    if (
      input.acceptsCashOnDelivery !== undefined ||
      input.acceptsCardOnDelivery !== undefined ||
      input.acceptsPixOnDelivery !== undefined ||
      input.acceptsVoucher !== undefined ||
      input.acceptsOnlineCard !== undefined ||
      input.onlinePixMode !== undefined
    ) {
      /*
       * A LOJA PRECISA DE PELO MENOS UMA FORMA DE SER PAGA.
       *
       * Pelo ESTADO RESULTANTE, e nao pelo payload — a mesma licao que o bloco
       * de modalidade acima ja pagou: comparar o corpo com o estado anterior
       * deixa passar o PUT que desliga a ultima forma junto com as outras, em
       * que nenhuma delas estava desligada quando a checagem rodou.
       *
       * SEM ISTO O DESFECHO E O PIOR DA TELA. A loja fica no ar, o cliente
       * escolhe os pratos, digita nome, telefone e endereco — e ai a lista de
       * pagamento vem vazia. Ele nao tem o que tocar e nao ha mensagem que
       * explique; ele fecha a aba. Nada disso aparece em relatorio nenhum.
       *
       * O QUE ESTA CONTAGEM NAO PROMETE. Ligar `onlinePixMode` ou
       * `acceptsOnlineCard` conta como "a filial declarou uma forma", e nao
       * como "o cliente consegue pagar por ela": a capability de release e o
       * vinculo OAuth continuam por cima, e sao duas paredes que este servico
       * nao enxerga. Exigir a conta vinculada aqui impediria o dono de
       * PREPARAR a configuracao antes de autorizar no painel do provedor — que
       * e a ordem natural de quem esta montando a loja.
       */
      const settings = await this.prisma.branchSettings.findFirst({
        where: { tenantId: user.tenantId, branchId },
        select: {
          publicOrderAcceptsCashOnDelivery: true,
          publicOrderAcceptsCardOnDelivery: true,
          publicOrderAcceptsPixOnDelivery: true,
          publicOrderAcceptsVoucher: true,
          publicOrderAcceptsOnlineCard: true,
          publicOrderOnlinePixMode: true,
        },
      });

      const formas = [
        input.acceptsCashOnDelivery ??
          settings?.publicOrderAcceptsCashOnDelivery ??
          true,
        input.acceptsCardOnDelivery ??
          settings?.publicOrderAcceptsCardOnDelivery ??
          true,
        input.acceptsPixOnDelivery ??
          settings?.publicOrderAcceptsPixOnDelivery ??
          true,
        input.acceptsVoucher ?? settings?.publicOrderAcceptsVoucher ?? false,
        input.acceptsOnlineCard ??
          settings?.publicOrderAcceptsOnlineCard ??
          false,
        (input.onlinePixMode ??
          settings?.publicOrderOnlinePixMode ??
          'DISABLED') !== 'DISABLED',
      ];

      if (!formas.some(Boolean)) {
        // A frase nomeia a saida que continua existindo, como a da modalidade
        // acima: quem quer parar de receber pedido despublica o link, que e uma
        // porta fechada honesta.
        throw new BadRequestException(
          'A loja precisa aceitar pelo menos uma forma de pagamento: ligue o Pix ou o cartao no link, ou mantenha uma forma na entrega. Para parar de receber pedidos, despublique o link',
        );
      }
    }

    if (input.acceptsDelivery === true) {
      // Sem a coordenada da filial o `DeliveryQuoteService` não tem origem para
      // medir: ele cai em taxa estimada de R$ 0 e nenhuma faixa de distância
      // chega a ser avaliada. Ligar entrega assim é publicar frete grátis e sem
      // limite de raio para qualquer CEP do país.
      const branch = await this.prisma.branch.findFirst({
        where: { tenantId: user.tenantId, id: branchId },
        select: { latitude: true, longitude: true },
      });
      if (branch?.latitude == null || branch.longitude == null) {
        throw new BadRequestException(
          'Marque no mapa onde a filial fica, em Entregas, antes de ligar a entrega: sem a origem a taxa sai zerada e sem limite de distancia',
        );
      }
    }

    if (
      input.prepMinutesMin !== undefined &&
      input.prepMinutesMax !== undefined &&
      input.prepMinutesMin > input.prepMinutesMax
    ) {
      throw new BadRequestException(
        'O tempo minimo nao pode ser maior que o maximo',
      );
    }

    const identidadePatch = {
      ...(input.enabled !== undefined
        ? { publicOrderingEnabled: input.enabled }
        : {}),
      ...(input.logoUrl !== undefined
        ? { publicStoreLogoUrl: input.logoUrl }
        : {}),
      // A identidade da loja mora em `Branch`, e nao em `BranchSettings`,
      // porque ela e o que a loja E — nao uma regra de operacao que muda de
      // turno para turno.
      ...(input.coverUrl !== undefined
        ? { publicStoreCoverUrl: input.coverUrl }
        : {}),
      ...(input.description !== undefined
        ? { publicStoreDescription: input.description }
        : {}),
      ...(input.contactPhone !== undefined
        ? { publicStoreContactPhone: input.contactPhone }
        : {}),
    };

    if (Object.keys(identidadePatch).length > 0) {
      await this.prisma.branch.updateMany({
        where: { tenantId: user.tenantId, id: branchId },
        data: identidadePatch,
      });
    }

    const settingsPatch = {
      ...(input.autoAccept !== undefined
        ? { publicOrderAutoAccept: input.autoAccept }
        : {}),
      ...(input.acceptsDelivery !== undefined
        ? { publicOrderAcceptsDelivery: input.acceptsDelivery }
        : {}),
      ...(input.acceptsPickup !== undefined
        ? { publicOrderAcceptsPickup: input.acceptsPickup }
        : {}),
      ...(input.minOrderCents !== undefined
        ? { publicOrderMinTotalCents: input.minOrderCents }
        : {}),
      ...(input.prepMinutesMin !== undefined
        ? { publicStorePrepMinutesMin: input.prepMinutesMin }
        : {}),
      ...(input.prepMinutesMax !== undefined
        ? { publicStorePrepMinutesMax: input.prepMinutesMax }
        : {}),
      ...(input.notice !== undefined
        ? { publicStoreNotice: input.notice }
        : {}),
      // MAIUSCULA na volta: a fronteira fala minusculo, o banco fala o enum.
      ...(input.theme !== undefined
        ? {
            publicStoreTheme: input.theme.toUpperCase() as
              'LIGHT' | 'DARK' | 'AUTO',
          }
        : {}),
      ...(input.onlinePixMode !== undefined
        ? { publicOrderOnlinePixMode: input.onlinePixMode }
        : {}),
      ...(input.prepayAboveCents !== undefined
        ? { publicOrderPrepayAboveCents: input.prepayAboveCents }
        : {}),
      /*
       * VALE-REFEICAO. Fica FORA do `defensiveMode` de proposito: o modo
       * defensivo existe para conter fraude e gasto, e recusar vale nao contem
       * nem um nem outro — o vale passa pela maquininha do entregador, com
       * senha, e nao ha troco a entregar. Desligar a forma mais usada no almoco
       * durante um ataque so tiraria venda legitima.
       */
      ...(input.acceptsVoucher !== undefined
        ? { publicOrderAcceptsVoucher: input.acceptsVoucher }
        : {}),

      /*
       * CARTAO ONLINE. Tambem FORA do `defensiveMode`, e por um motivo DIFERENTE
       * do vale: durante um ataque o cartao com 3DS e antifraude do provedor e a
       * forma mais defendida que a loja tem — desliga-la deixaria de pe
       * justamente as que dependem so do nosso teto por hora.
       *
       * As tres chaves gravam mesmo com `PUBLIC_CARD_ONLINE` fechada, igual ao
       * Pix: a configuracao fica pronta e o payload publico continua devolvendo
       * `card: null` ate a capability abrir. Guardar preferencia nao e anunciar
       * recurso.
       */
      ...(input.acceptsOnlineCard !== undefined
        ? { publicOrderAcceptsOnlineCard: input.acceptsOnlineCard }
        : {}),

      /*
       * AS TRES DA PORTA E A RETENCAO. Tambem FORA do `defensiveMode`, e por um
       * motivo que vale escrever: durante um ataque, desligar dinheiro na porta
       * parece defesa e nao e — quem faz trote nao paga de jeito nenhum, e quem
       * paga em dinheiro e o cliente legitimo do bairro. O que contem trote e o
       * teto por hora e o pre-pagamento, que ja tem os proprios comandos.
       */
      ...(input.acceptsCashOnDelivery !== undefined
        ? { publicOrderAcceptsCashOnDelivery: input.acceptsCashOnDelivery }
        : {}),
      ...(input.acceptsCardOnDelivery !== undefined
        ? { publicOrderAcceptsCardOnDelivery: input.acceptsCardOnDelivery }
        : {}),
      ...(input.acceptsPixOnDelivery !== undefined
        ? { publicOrderAcceptsPixOnDelivery: input.acceptsPixOnDelivery }
        : {}),
      /*
       * ESTA CHAVE NAO DECIDE MAIS A RETENCAO DO PAGAMENTO ONLINE.
       *
       * Ate 01/09/2026 ela decidia, e por isso um `false` gravado aqui — por
       * quem desmarcasse a opcao, por um seed, ou por uma restauracao de backup
       * antigo — fazia pedido de Pix e cartao online chegar a cozinha antes de
       * o dinheiro entrar. Segurança financeira nao pode depender de uma
       * caixinha de configuracao.
       *
       * `PublicOrderService.create` agora retem TODO metodo online por
       * invariante. A coluna continua gravavel porque a tela de configuracao a
       * le e o inventario a reporta; ela simplesmente nao consegue mais
       * enfraquecer a regra do dinheiro.
       */
      ...(input.paymentFirst !== undefined
        ? { publicOrderPaymentFirst: input.paymentFirst }
        : {}),
      ...(input.cardMaxInstallments !== undefined
        ? { publicOrderCardMaxInstallments: input.cardMaxInstallments }
        : {}),
      ...(input.cardMinInstallmentCents !== undefined
        ? { publicOrderCardMinInstallmentCents: input.cardMinInstallmentCents }
        : {}),

      /*
       * OS TETOS PASSAM A SER GRAVAVEIS — e isto e o que tira do atacante o
       * poder de decidir quando a loja sai do ar.
       *
       * Seis tetos existiam no schema, eram lidos pelo codigo e NENHUM tinha
       * rota de escrita: este `settingsPatch` gravava sete chaves e nenhuma
       * delas era um teto. Durante um ataque o dono nao conseguia baixar 120/h
       * para 10/h, nem baixar o teto por pedido, nem subir o minimo. A unica
       * acao disponivel era DESPUBLICAR O LINK — ou seja, o atacante escolhia
       * a hora em que a loja fechava.
       *
       * A faixa de cada campo e validada no DTO, e nao aqui: `0` desliga (a
       * semantica ja uniforme neste modulo) e o teto de cima impede que um
       * erro de digitacao vire um limite que nunca dispara.
       */
      ...(input.hourlyCap !== undefined
        ? { publicOrderHourlyCap: input.hourlyCap }
        : {}),
      ...(input.hourlyValueCapCents !== undefined
        ? { publicOrderHourlyValueCapCents: input.hourlyValueCapCents }
        : {}),
      ...(input.maxOrderCents !== undefined
        ? { publicOrderMaxTotalCents: input.maxOrderCents }
        : {}),
      ...(input.maxItems !== undefined
        ? { publicOrderMaxItems: input.maxItems }
        : {}),
      ...(input.maxChangeCents !== undefined
        ? { publicOrderMaxChangeCents: input.maxChangeCents }
        : {}),
      ...(input.changeHourlyCapCents !== undefined
        ? { publicOrderChangeHourlyCapCents: input.changeHourlyCapCents }
        : {}),
      ...(input.quoteHourlyCap !== undefined
        ? { publicQuoteHourlyCap: input.quoteHourlyCap }
        : {}),
      ...(input.autoAcceptHourlyCap !== undefined
        ? { publicOrderAutoAcceptHourlyCap: input.autoAcceptHourlyCap }
        : {}),

      /*
       * MODO DEFENSIVO — um gesto, e reversivel por outro.
       *
       * Sob ataque ninguem tem calma para ajustar seis campos um a um. Este
       * atalho aplica um conjunto conservador de uma vez: tetos baixos,
       * autoaceite desligado e revisao humana obrigatoria. Ele NAO despublica
       * o link — fechar a loja e o que o atacante quer, e continuar vendendo
       * devagar e melhor que nao vender.
       *
       * A auditoria ja grava autor e horario logo abaixo, com o `input`
       * inteiro: quem ligou e quando fica registrado sem campo novo.
       */
      ...(input.defensiveMode === true
        ? {
            publicOrderHourlyCap: 10,
            publicOrderAutoAccept: false,
            publicOrderMaxChangeCents: 0,
            publicOrderChangeHourlyCapCents: 0,
          }
        : {}),
    };

    if (Object.keys(settingsPatch).length > 0) {
      // `upsert` e não `updateMany`: a linha de configuração da filial nasce
      // sob demanda (`SettingsService.ensureBranchSettings`), então uma filial
      // recém-criada pode não ter nenhuma. Com `updateMany` o toggle não
      // gravava nada, não dava erro, e voltava sozinho ao recarregar a tela.
      // Os campos ausentes no `create` caem nos padrões do schema — os mesmos
      // que o `ensureBranchSettings` usaria.
      await this.prisma.branchSettings.upsert({
        where: { tenantId_branchId: { tenantId: user.tenantId, branchId } },
        create: { tenantId: user.tenantId, branchId, ...settingsPatch },
        update: settingsPatch,
      });
    }

    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'storefront.updated',
      entity: 'Branch',
      entityId: branchId,
      after: input,
    });

    return this.get(user);
  }

  /**
   * A grade da semana e as excecoes, como a tela precisa delas.
   *
   * Duas consultas separadas e cruzamento em memoria, e nao um `include`: o
   * guard de runtime do Prisma so inspeciona linhas de topo, entao um registro
   * trazido por relacao atravessaria o isolamento entre clientes sem que
   * nenhuma consulta parecesse errada. O gate deste modulo proibe `include` por
   * isso.
   */
  async openingHours(user: JwtPayload) {
    const branchId = this.requireBranch(user);
    const branch = await this.prisma.branch.findUnique({
      where: {
        tenantId_id: { tenantId: user.tenantId, id: branchId },
      },
      select: { timezone: true },
    });
    if (!branch) throw new NotFoundException('Filial nao encontrada');
    const today = new Date(
      `${localDateKey(new Date(), branch.timezone)}T00:00:00.000Z`,
    );

    const [windows, exceptions, settings] = await Promise.all([
      this.prisma.branchOpeningHours.findMany({
        where: { tenantId: user.tenantId, branchId },
        select: { id: true, weekday: true, opensAt: true, closesAt: true },
        orderBy: [{ weekday: 'asc' }, { opensAt: 'asc' }],
      }),
      this.prisma.branchOpeningException.findMany({
        where: {
          tenantId: user.tenantId,
          branchId,
          // So o que ainda decide alguma coisa. Feriado do ano passado e
          // historia, e uma lista que cresce para sempre vira uma tela que
          // ninguem consegue usar.
          date: { gte: today },
        },
        select: {
          id: true,
          date: true,
          closed: true,
          opensAt: true,
          closesAt: true,
          note: true,
        },
        orderBy: [{ date: 'asc' }],
      }),
      this.prisma.branchSettings.findFirst({
        where: { tenantId: user.tenantId, branchId },
        select: {
          publicStorePausedUntil: true,
          publicStorePauseReason: true,
        },
      }),
    ]);

    const pausedUntil = settings?.publicStorePausedUntil ?? null;
    return {
      timezone: branch.timezone,
      windows,
      exceptions: exceptions.map((exception) => ({
        ...exception,
        date: exception.date.toISOString().slice(0, 10),
      })),
      pause:
        pausedUntil && pausedUntil.getTime() > Date.now()
          ? {
              until: pausedUntil.toISOString(),
              // O texto do gerente aparece para QUEM ADMINISTRA, e nunca na
              // rota anonima: mandar texto livre do banco para o storefront
              // transformaria um campo de configuracao em publicacao aberta.
              reason: settings?.publicStorePauseReason ?? null,
            }
          : null,
    };
  }

  /**
   * Substitui a semana INTEIRA numa transacao.
   *
   * `deleteMany` + `createMany` no mesmo commit, e nao um diff linha a linha: a
   * tela edita a grade toda, e um diff que falha no meio deixa a filial com
   * meia grade — uma loja que fecha na hora errada, sem nada na tela indicando
   * que faltou salvar. Ou a semana nova inteira vale, ou a antiga continua.
   *
   * O par (abre, fecha) NAO e validado como "fecha depois de abre" de
   * proposito: fechar antes de abrir e como se escreve a faixa que atravessa a
   * meia-noite ("18:00 as 02:00"), e recusa-la fecharia todo bar deste sistema.
   */
  async replaceOpeningHours(user: JwtPayload, windows: OpeningWindowInput[]) {
    const branchId = this.requireBranch(user);

    // Duas faixas iguais no mesmo dia sao erro de digitacao, e o banco recusa
    // com a unique — mas a mensagem dele nao serve para humano nenhum.
    const chaves = new Set(
      windows.map((window) => `${window.weekday}:${window.opensAt}`),
    );
    if (chaves.size !== windows.length) {
      throw new BadRequestException(
        'Ha duas faixas comecando no mesmo horario no mesmo dia',
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.branchOpeningHours.deleteMany({
        where: { tenantId: user.tenantId, branchId },
      });
      if (windows.length === 0) return;
      await tx.branchOpeningHours.createMany({
        data: windows.map((window) => ({
          tenantId: user.tenantId,
          branchId,
          weekday: window.weekday,
          opensAt: window.opensAt,
          closesAt: window.closesAt,
        })),
      });
    });

    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'storefront.opening_hours_replaced',
      entity: 'Branch',
      entityId: branchId,
      after: { windows },
    });

    return this.openingHours(user);
  }

  /**
   * Feriado, folga, ou um dia que abre em horario diferente.
   *
   * `upsert` pela data: a tela marca e desmarca o mesmo dia varias vezes, e um
   * `create` cru bateria na unique com uma mensagem de banco que ninguem
   * entende. Fechada com horario preenchido tem os horarios LIMPOS — deixar
   * lixo ali daria duas leituras possiveis para o mesmo dia.
   */
  async upsertOpeningException(user: JwtPayload, input: OpeningExceptionInput) {
    const branchId = this.requireBranch(user);
    const date = new Date(`${input.date}T00:00:00.000Z`);
    if (!Number.isFinite(date.getTime())) {
      throw new BadRequestException('Data invalida');
    }
    if (!input.closed && (!input.opensAt || !input.closesAt)) {
      throw new BadRequestException(
        'Um dia aberto em horario diferente precisa dizer qual horario',
      );
    }

    const linha = {
      closed: input.closed,
      opensAt: input.closed ? null : (input.opensAt ?? null),
      closesAt: input.closed ? null : (input.closesAt ?? null),
      note: input.note ?? null,
    };

    await this.prisma.branchOpeningException.upsert({
      where: {
        tenantId_branchId_date: {
          tenantId: user.tenantId,
          branchId,
          date,
        },
      },
      create: { tenantId: user.tenantId, branchId, date, ...linha },
      update: linha,
    });

    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'storefront.opening_exception_set',
      entity: 'Branch',
      entityId: branchId,
      after: { date: input.date, ...linha },
    });

    return this.openingHours(user);
  }

  async removeOpeningException(user: JwtPayload, date: string) {
    const branchId = this.requireBranch(user);
    const parsed = new Date(`${date}T00:00:00.000Z`);
    if (!Number.isFinite(parsed.getTime())) {
      throw new BadRequestException('Data invalida');
    }

    await this.prisma.branchOpeningException.deleteMany({
      where: { tenantId: user.tenantId, branchId, date: parsed },
    });

    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'storefront.opening_exception_removed',
      entity: 'Branch',
      entityId: branchId,
      after: { date },
    });

    return this.openingHours(user);
  }

  /**
   * "Estamos lotados, volto em 40 min" — e o botao que a desfaz.
   *
   * A PAUSA EXPIRA SOZINHA, e essa e a decisao inteira. Um botao de pausar que
   * dependesse de alguem lembrar de despausar deixaria a loja fechada a noite
   * inteira depois do rush — e o prejuizo seria invisivel, porque o pedido que
   * nao aconteceu nao aparece em relatorio nenhum. `minutes: 0` e o
   * "despausar" explicito.
   */
  async pausePublicStore(user: JwtPayload, minutes: number, reason?: string) {
    const branchId = this.requireBranch(user);
    const until = minutes > 0 ? new Date(Date.now() + minutes * 60_000) : null;
    const patch = {
      publicStorePausedUntil: until,
      publicStorePauseReason: until
        ? (reason?.trim().slice(0, 140) ?? null)
        : null,
    };

    // `upsert` pelo mesmo motivo do resto desta tela: a linha de configuracao
    // nasce sob demanda, e uma filial recem-criada pode nao ter nenhuma —
    // `updateMany` nao gravaria nada e nao daria erro.
    await this.prisma.branchSettings.upsert({
      where: { tenantId_branchId: { tenantId: user.tenantId, branchId } },
      create: { tenantId: user.tenantId, branchId, ...patch },
      update: patch,
    });

    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: until ? 'storefront.paused' : 'storefront.resumed',
      entity: 'Branch',
      entityId: branchId,
      after: { until: until?.toISOString() ?? null, minutes },
    });

    return this.openingHours(user);
  }

  private requireBranch(user: JwtPayload) {
    if (!user.branchId) throw new BadRequestException('Selecione uma filial');
    return user.branchId;
  }
}

export type OpeningWindowInput = {
  weekday: number;
  opensAt: string;
  closesAt: string;
};

export type OpeningExceptionInput = {
  date: string;
  closed: boolean;
  opensAt?: string;
  closesAt?: string;
  note?: string;
};
