import { randomUUID } from 'node:crypto';
import type { HttpException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { GeocodePrecisionSource, StorefrontSlugStatus } from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import type { RoutingProvider } from '../delivery/routing-provider';
import { DomainEventsService } from '../domain-events/domain-events.service';
import { StockService } from '../inventory/stock.service';
import { DirectOrderService } from '../orders/direct-order.service';
import type { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from '../settings/settings.service';
import { DeliveryQuoteService } from './delivery-quote.service';
import { PublicMenuService } from './public-menu.service';
import { PublicOrderInboxService } from './public-order-inbox.service';
import { PublicOrderService } from './public-order.service';
import { PublicStoreResolverService } from './public-store-resolver.service';

jest.setTimeout(45_000);

/**
 * O storefront é a primeira superfície ANÔNIMA de escrita do sistema. Estes
 * testes cobrem as duas perguntas que decidem se ele pode existir:
 *
 *   1. Um estranho consegue ver ou tocar dados de outro restaurante?
 *   2. Um estranho consegue fazer a cozinha trabalhar?
 *
 * Ambas contra banco real. Mock não prova isolamento.
 */
describe('storefront publico', () => {
  let prisma: PrismaService;
  let tenantContext: TenantContextService;
  let resolver: PublicStoreResolverService;
  let menu: PublicMenuService;
  let orders: PublicOrderService;
  let quotes: DeliveryQuoteService;
  let inbox: PublicOrderInboxService;
  const tenantIds = new Set<string>();

  /**
   * O roteador é o único ponto que sai da máquina. Fixado em 2 km de RUA para
   * que a taxa do teste seja verificável — e para provar que o número gravado
   * é o da rota, não o da linha reta.
   */
  const routing = {
    route: jest.fn(async () => ({
      geometry: [] as [number, number][],
      durationSec: 720,
      distanceMeters: 2_000,
      source: 'mapbox' as const,
      liveTraffic: true,
    })),
  } as unknown as RoutingProvider;

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    const schema = process.env.TEST_DATABASE_SCHEMA;
    if (!databaseUrl || !schema || !/^mawall_test_[a-z0-9_]+$/i.test(schema)) {
      throw new Error('Disposable test database context is required');
    }
    tenantContext = new TenantContextService();
    prisma = new PrismaService(configService(databaseUrl), tenantContext);
    await prisma.onModuleInit();
    resolver = new PublicStoreResolverService(prisma);
    menu = new PublicMenuService(prisma);

    const config = configService(databaseUrl);
    const realtime = {
      emitToBranch: jest.fn(),
      emitToTenant: jest.fn(),
      emitToKitchen: jest.fn(),
      emitToBar: jest.fn(),
      emitToUser: jest.fn(),
    } as unknown as RealtimeService;

    quotes = new DeliveryQuoteService(prisma, routing, config);
    orders = new PublicOrderService(prisma, menu, realtime, config, quotes);

    // O aceite é o outro lado do link, e é onde o pedido anônimo vira comida.
    // Montado com os serviços REAIS: o que interessa provar aqui é que a
    // corrida nasce na mesma transação do `Order`, e um `DirectOrderService`
    // dublê não provaria nada disso.
    const audit = new AuditLogService(prisma);
    const settings = new SettingsService(prisma, audit, realtime);
    const stock = new StockService(prisma, audit, realtime, settings);
    const events = new DomainEventsService(prisma, config);
    const directOrders = new DirectOrderService(
      prisma,
      stock,
      settings,
      events,
      realtime,
      audit,
    );
    inbox = new PublicOrderInboxService(prisma, directOrders, realtime, audit);
  });

  afterEach(async () => {
    if (tenantIds.size > 0) {
      const scope = { tenantId: { in: [...tenantIds] } };
      // O event store e o outbox seguram o tenant por `onDelete: Restrict` — de
      // propósito: apagar um restaurante não pode apagar o histórico do que
      // aconteceu nele. Os testes de aceite escrevem nas duas tabelas (o
      // `Order` nasce de um evento), então a limpeza tem que passar por aqui
      // antes. Sem isto, o `deleteMany` abaixo falha e vaza tenant para o
      // teste seguinte.
      await prisma.outboxEvent.deleteMany({ where: scope });
      await prisma.eventStoreEntry.deleteMany({ where: scope });
      // `OrderItem` prende o `Product` por `Restrict`: um produto vendido não
      // some do catálogo por baixo de um pedido já emitido. Apagar os pedidos
      // primeiro é o que libera a cascata do tenant.
      await prisma.order.deleteMany({ where: scope });
      await prisma.tenant.deleteMany({ where: { id: { in: [...tenantIds] } } });
      tenantIds.clear();
    }
  });

  afterAll(async () => {
    await prisma.onModuleDestroy();
  });

  describe('isolamento entre restaurantes', () => {
    it('serve apenas o cardapio da loja do slug, com filiais homonimas', async () => {
      // Os dois restaurantes têm `Branch.slug = 'centro'`. Isso é LEGAL: o
      // unique é `[tenantId, slug]`. É exatamente por isso que o endereço
      // público não pode ser derivado de `Branch.slug`.
      const a = await seedStore(prisma, 'pizzaria-do-ze', 'Pizza da casa');
      const b = await seedStore(prisma, 'pizzaria-da-ana', 'Pizza secreta');
      tenantIds.add(a.tenantId);
      tenantIds.add(b.tenantId);

      const resolution = await resolver.resolve('pizzaria-do-ze');
      expect(resolution.kind).toBe('store');
      if (resolution.kind !== 'store') return;

      const served = await tenantContext.runWithTenant(
        resolution.store.tenantId,
        async () => {
          tenantContext.enforceStrictIsolation();
          return menu.build(resolution.store);
        },
      );

      const names = served.categories.flatMap((category) =>
        category.items.map((item) => item.name),
      );
      expect(names).toEqual(['Pizza da casa']);
      expect(names).not.toContain('Pizza secreta');
    });

    it('mostra produto SEM categoria em vez de esconder', async () => {
      const a = await seedStore(prisma, 'loja-sem-cat', 'Item solto');
      tenantIds.add(a.tenantId);
      // O sistema permite vender produto sem categoria — a tela de Cardápio diz
      // isso com todas as letras. Escondê-lo aqui fazia o restaurante ver
      // "1 produto visível" no admin e um cardápio VAZIO no link, sem
      // explicação nenhuma. Foi exatamente o que aconteceu em produção.
      await prisma.product.update({
        where: { id: a.productId },
        data: { categoryId: null },
      });

      const resolution = await resolver.resolve('loja-sem-cat');
      if (resolution.kind !== 'store') throw new Error('loja nao resolveu');
      const served = await tenantContext.runWithTenant(a.tenantId, async () => {
        tenantContext.enforceStrictIsolation();
        return menu.build(resolution.store);
      });

      expect(
        served.categories.flatMap((category) =>
          category.items.map((item) => item.name),
        ),
      ).toEqual(['Item solto']);
      // Sem nenhuma categoria criada, a seção sintética é a única e não pode
      // se chamar "Outros" — não há um "principal" do qual ela seja sobra.
      expect(served.categories.map((category) => category.name)).toEqual([
        'Cardápio',
      ]);
    });

    it('nao distingue slug inexistente de loja despublicada', async () => {
      const a = await seedStore(prisma, 'loja-fechada', 'Item');
      tenantIds.add(a.tenantId);
      await prisma.branch.update({
        where: { id: a.branchId },
        data: { publicOrderingEnabled: false },
      });

      // Mensagens idênticas: senão o endpoint vira um oráculo para varrer quais
      // restaurantes existem na plataforma e quais desligaram o link.
      const despublicada = await resolver
        .resolve('loja-fechada')
        .catch((e) => e);
      const inexistente = await resolver
        .resolve('nunca-existiu')
        .catch((e) => e);

      expect(despublicada.status).toBe(404);
      expect(despublicada.message).toBe(inexistente.message);
    });

    it('mantem o link antigo valido depois da troca de nome', async () => {
      const a = await seedStore(prisma, 'nome-antigo', 'Item');
      tenantIds.add(a.tenantId);
      await prisma.branchStorefrontSlug.updateMany({
        where: { branchId: a.branchId },
        data: { status: StorefrontSlugStatus.RETIRED, retiredAt: new Date() },
      });
      await prisma.branchStorefrontSlug.create({
        data: {
          slug: 'nome-novo',
          tenantId: a.tenantId,
          branchId: a.branchId,
          createdBy: 'test',
        },
      });

      // Todo link já impresso, postado no Instagram e encaminhado no WhatsApp
      // aponta para o slug antigo. Perdê-los seria perder a base de clientes.
      await expect(resolver.resolve('nome-antigo')).resolves.toEqual({
        kind: 'moved',
        slug: 'nome-novo',
      });
    });

    it('impede um restaurante de reivindicar o slug aposentado de outro', async () => {
      const a = await seedStore(prisma, 'slug-disputado', 'Item');
      const b = await seedStore(prisma, 'outra-loja', 'Item');
      tenantIds.add(a.tenantId);
      tenantIds.add(b.tenantId);
      await prisma.branchStorefrontSlug.updateMany({
        where: { branchId: a.branchId },
        data: { status: StorefrontSlugStatus.RETIRED, retiredAt: new Date() },
      });

      // Se isto passasse, os pedidos, telefones e endereços dos clientes de A
      // chegariam ao concorrente.
      await expect(
        prisma.branchStorefrontSlug.create({
          data: {
            slug: 'slug-disputado',
            tenantId: b.tenantId,
            branchId: b.branchId,
            createdBy: 'invasor',
          },
        }),
      ).rejects.toThrow();
    });

    it('so permite um slug ativo por filial', async () => {
      const a = await seedStore(prisma, 'loja-unica', 'Item');
      tenantIds.add(a.tenantId);

      // Sem o índice parcial, a filial acumularia vários endereços ativos e o
      // resolvedor passaria a depender de ordenação para escolher qual vale.
      await expect(
        prisma.branchStorefrontSlug.create({
          data: {
            slug: 'loja-unica-dois',
            tenantId: a.tenantId,
            branchId: a.branchId,
            createdBy: 'test',
          },
        }),
      ).rejects.toThrow();
    });
  });

  describe('pedido anonimo', () => {
    async function place(
      store: Awaited<ReturnType<typeof seedStore>>,
      overrides: Record<string, unknown> = {},
    ) {
      const resolution = await resolver.resolve(store.slug);
      if (resolution.kind !== 'store') throw new Error('loja nao resolveu');
      return tenantContext.runWithTenant(store.tenantId, async () => {
        tenantContext.enforceStrictIsolation();
        return orders.create(
          resolution.store,
          {
            clientRequestId: randomUUID(),
            customerName: 'Maria',
            customerPhone: '11987654321',
            items: [{ productId: store.productId, quantity: 2 }],
            // Sem default no schema: o pedido precisa dizer como paga.
            fulfillment: 'PICKUP',
            paymentIntent: 'CASH_ON_DELIVERY',
            elapsedMs: 9_000,
            ...overrides,
          } as never,
          '203.0.113.10',
        );
      });
    }

    it('NAO cria pedido, comanda, conta nem movimento de estoque', async () => {
      const a = await seedStore(prisma, 'loja-intake', 'Hamburguer');
      tenantIds.add(a.tenantId);

      const placed = await place(a);
      expect(placed.trackingToken).toHaveLength(43);
      expect(placed.totalCents).toBe(4_580);

      // O coração do desenho. `DirectOrderService` nasce IN_PREPARATION, cria
      // comanda e consome estoque na mesma transação — e com
      // `autoMarkProductUnavailableWithoutStock` ligado marcaria o produto como
      // esgotado para o SALÃO INTEIRO. Um robô deixaria a mesa 4 sem pedir.
      const scope = { tenantId: a.tenantId, branchId: a.branchId };
      expect({
        pedidos: await prisma.order.count({ where: scope }),
        comandas: await prisma.kitchenTicket.count({ where: scope }),
        contas: await prisma.bill.count({ where: scope }),
        estoque: await prisma.stockMovement.count({ where: scope }),
        tickets: await prisma.publicOrderTicket.count({ where: scope }),
      }).toEqual({
        pedidos: 0,
        comandas: 0,
        contas: 0,
        estoque: 0,
        tickets: 1,
      });
    });

    it('recusa produto de outro restaurante sem gravar nada', async () => {
      const a = await seedStore(prisma, 'loja-alvo', 'Item A');
      const b = await seedStore(prisma, 'loja-vizinha', 'Item B');
      tenantIds.add(a.tenantId);
      tenantIds.add(b.tenantId);

      await expect(
        place(a, { items: [{ productId: b.productId, quantity: 1 }] }),
      ).rejects.toThrow('nao esta disponivel');

      expect(
        await prisma.publicOrderTicket.count({
          where: { tenantId: a.tenantId, branchId: a.branchId },
        }),
      ).toBe(0);
    });

    it('a isca responde como sucesso e nao grava', async () => {
      const a = await seedStore(prisma, 'loja-isca', 'Item');
      tenantIds.add(a.tenantId);

      const placed = await place(a, { website: 'http://spam.tld' });

      // Resposta indistinguível de sucesso: recusar ensinaria o autor do robô
      // a contornar a isca.
      expect(placed.status).toBe('PENDING_REVIEW');
      expect(placed.trackingToken).toHaveLength(43);
      expect(
        await prisma.publicOrderTicket.count({
          where: { tenantId: a.tenantId, branchId: a.branchId },
        }),
      ).toBe(0);
    });

    it('preenchimento rapido demais tambem cai na isca', async () => {
      const a = await seedStore(prisma, 'loja-rapida', 'Item');
      tenantIds.add(a.tenantId);

      await place(a, { elapsedMs: 400 });

      expect(
        await prisma.publicOrderTicket.count({
          where: { tenantId: a.tenantId, branchId: a.branchId },
        }),
      ).toBe(0);
    });

    it('duplo-toque em paralelo cria UM ticket, sem tocar IdempotencyKey', async () => {
      const a = await seedStore(prisma, 'loja-duplo', 'Item');
      tenantIds.add(a.tenantId);
      const clientRequestId = randomUUID();

      const antes = await prisma.idempotencyKey.count();
      await Promise.all(
        Array.from({ length: 5 }, () =>
          place(a, { clientRequestId }).catch(() => null),
        ),
      );

      expect({
        tickets: await prisma.publicOrderTicket.count({
          where: { tenantId: a.tenantId, branchId: a.branchId },
        }),
        // O caminho anônimo fica FORA do IdempotencyService de propósito:
        // aquele conta chaves ambíguas por tenant e, no teto, passa a recusar
        // TODO comando idempotente do tenant — inclusive pagamento.
        idempotencyKeys: (await prisma.idempotencyKey.count()) - antes,
      }).toEqual({ tickets: 1, idempotencyKeys: 0 });
    });

    it('para de aceitar ao estourar o teto por hora da filial', async () => {
      const a = await seedStore(prisma, 'loja-teto', 'Item');
      tenantIds.add(a.tenantId);
      await prisma.branchSettings.updateMany({
        where: { tenantId: a.tenantId, branchId: a.branchId },
        data: { publicOrderHourlyCap: 2 },
      });

      await place(a);
      await place(a);

      // Este teto olha a LOJA, não quem pede. O limite por IP do controller não
      // segura sozinho: CGNAT compartilha endereço entre milhares de
      // assinantes, e um /64 IPv6 dá endereços de sobra para trocar a cada
      // requisição.
      await expect(place(a)).rejects.toThrow('muitos pedidos');

      expect(
        await prisma.publicOrderTicket.count({
          where: { tenantId: a.tenantId, branchId: a.branchId },
        }),
      ).toBe(2);
    });

    it('teto zerado significa sem limite, nao bloqueio total', async () => {
      const a = await seedStore(prisma, 'loja-sem-teto', 'Item');
      tenantIds.add(a.tenantId);
      await prisma.branchSettings.updateMany({
        where: { tenantId: a.tenantId, branchId: a.branchId },
        data: { publicOrderHourlyCap: 0 },
      });

      // Contraprova: sem ela, um `cap <= 0` interpretado como "zero pedidos"
      // trancaria a loja inteira e o teste acima continuaria verde.
      await expect(place(a)).resolves.toMatchObject({ totalCents: 4_580 });
    });

    it('recusa pedido com a loja de turno fechado', async () => {
      const a = await seedStore(prisma, 'loja-sem-turno', 'Item', {
        openShift: false,
      });
      tenantIds.add(a.tenantId);

      // "Aberto" é turno aberto: tem gente na cozinha agora. Sem isso o link
      // produziria comida que ninguém prepara.
      await expect(place(a)).rejects.toThrow('fechada');
    });

    it('grava o troco calculado pelo servidor, nao o pedido pelo cliente', async () => {
      const a = await seedStore(prisma, 'loja-troco', 'Item');
      tenantIds.add(a.tenantId);

      await place(a, {
        paymentIntent: 'CASH_ON_DELIVERY',
        cashTenderedCents: 10_000,
        // Campo forjado: nem existe no DTO, e o `forbidNonWhitelisted` global
        // rejeitaria via HTTP. Aqui provamos que nem chamando o serviço direto
        // ele influencia o valor gravado.
        cashChangeCents: 9_500,
      });

      const ticket = await prisma.publicOrderTicket.findFirst({
        where: { tenantId: a.tenantId, branchId: a.branchId },
        select: {
          paymentIntent: true,
          cashTenderedCents: true,
          cashChangeCents: true,
        },
      });

      // 2 x R$22,90 = R$45,80. Pagando com R$100, o troco é R$54,20.
      expect(ticket).toEqual({
        paymentIntent: 'CASH_ON_DELIVERY',
        cashTenderedCents: 10_000,
        cashChangeCents: 5_420,
      });
    });

    it('nao guarda troco quando o pagamento e cartao', async () => {
      const a = await seedStore(prisma, 'loja-cartao', 'Item');
      tenantIds.add(a.tenantId);

      await place(a, {
        paymentIntent: 'CARD_ON_DELIVERY',
        cashTenderedCents: 50_000,
      });

      // Gravar troco em cartão seria um número que ninguém vai honrar.
      await expect(
        prisma.publicOrderTicket.findFirst({
          where: { tenantId: a.tenantId, branchId: a.branchId },
          select: { cashTenderedCents: true, cashChangeCents: true },
        }),
      ).resolves.toEqual({ cashTenderedCents: null, cashChangeCents: null });
    });

    it('recusa entrega quando a filial nao entrega', async () => {
      const a = await seedStore(prisma, 'loja-so-retirada', 'Item');
      tenantIds.add(a.tenantId);

      // `publicOrderAcceptsDelivery` nasce `false`. Aceitar mesmo assim seria
      // prometer ao cliente algo que a operação não faz.
      await expect(place(a, { fulfillment: 'DELIVERY' })).rejects.toThrow(
        'nao esta entregando',
      );
    });

    /**
     * Entrega: o endereço, a taxa e a corrida.
     *
     * O `place()` acima manda `fulfillment: 'PICKUP'`, então nada aqui herda
     * cotação por acidente — cada teste de entrega pede a sua.
     */
    describe('entrega', () => {
      async function enableDelivery(
        a: Awaited<ReturnType<typeof seedStore>>,
        origin = { latitude: -23.5613, longitude: -46.6565 },
      ) {
        await prisma.branchSettings.updateMany({
          where: { tenantId: a.tenantId, branchId: a.branchId },
          data: { publicOrderAcceptsDelivery: true },
        });
        await prisma.branch.update({
          where: { id: a.branchId },
          data: {
            latitude: origin.latitude,
            longitude: origin.longitude,
            deliveryConfig: {
              maxKm: 10,
              zones: [
                { maxKm: 3, feeCents: 500 },
                { maxKm: 6, feeCents: 800 },
                { maxKm: 10, feeCents: 1_200 },
              ],
            },
          },
        });
      }

      /** Cotação como o cliente faria: com pino confirmado, sem geocoder. */
      function quoteFor(a: Awaited<ReturnType<typeof seedStore>>) {
        return quotes.quote(
          {
            tenantId: a.tenantId,
            branchId: a.branchId,
            name: 'Loja',
            slug: a.slug,
            logoUrl: null,
            timezone: 'America/Sao_Paulo',
            currency: 'BRL',
          },
          {
            address: {
              postalCode: '01310100',
              street: 'Avenida Paulista',
              district: 'Bela Vista',
              city: 'Sao Paulo',
              state: 'SP',
            },
            number: '1578',
            complement: 'apto 91',
            reference: 'portao verde',
            coordinate: {
              latitude: -23.5551,
              longitude: -46.6521,
              source: GeocodePrecisionSource.PIN_CONFIRMED,
              meters: 10,
            },
          },
        );
      }

      it('grava DELIVERY quando a loja entrega — o canal nao e mais fixo', async () => {
        const a = await seedStore(prisma, 'loja-entrega', 'Item');
        tenantIds.add(a.tenantId);
        await enableDelivery(a);

        const quoted = await quoteFor(a);
        await place(a, {
          fulfillment: 'DELIVERY',
          quoteToken: quoted.quoteToken,
        });

        // Antes disto o canal era `TAKEAWAY` fixo: o pedido de entrega nascia
        // como retirada, sumia da Central de Rotas, e o cliente esperava em casa
        // por comida parada no balcão.
        await expect(
          prisma.publicOrderTicket.findFirst({
            where: { tenantId: a.tenantId, branchId: a.branchId },
            select: { channel: true },
          }),
        ).resolves.toEqual({ channel: 'DELIVERY' });
      });

      it('recusa entrega sem quoteToken', async () => {
        const a = await seedStore(prisma, 'loja-sem-cotacao', 'Item');
        tenantIds.add(a.tenantId);
        await enableDelivery(a);

        // Sem cotação não existe taxa, e sem taxa a única saída seria aceitar
        // uma vinda do corpo — que é o cliente escolhendo quanto paga.
        const recusa = await place(a, { fulfillment: 'DELIVERY' }).catch(
          (error: unknown) => error as HttpException,
        );

        expect(String(recusa)).toContain('Confirme o endereco');

        // O CÓDIGO é contrato de tela, não detalhe. O 400 deste endpoint já quer
        // dizer "a sacola está errada" (item esgotado, abaixo do mínimo), e o
        // storefront responde a ele mandando revisar a sacola. Cotação é
        // problema de ENDEREÇO: com 400 o cliente releria uma sacola correta
        // enquanto o botão continua recusando, sem nunca chegar ao passo que
        // resolve.
        expect(recusa.getStatus()).toBe(422);

        expect(
          await prisma.publicOrderTicket.count({
            where: { tenantId: a.tenantId, branchId: a.branchId },
          }),
        ).toBe(0);
      });

      it('recusa cotacao de outra loja', async () => {
        const a = await seedStore(prisma, 'loja-destino', 'Item');
        const b = await seedStore(prisma, 'loja-origem', 'Item');
        tenantIds.add(a.tenantId);
        tenantIds.add(b.tenantId);
        await enableDelivery(a);
        await enableDelivery(b);

        const alheia = await quoteFor(b);

        // A assinatura confere — o segredo é da plataforma. O que não confere é
        // o destinatário: a cotação barata de uma loja não paga a entrega de
        // outra, e muito menos atravessa tenant.
        await expect(
          place(a, {
            fulfillment: 'DELIVERY',
            quoteToken: alheia.quoteToken,
          }),
        ).rejects.toThrow('cotacao de entrega expirou');
      });

      it('grava endereco, coordenada, precisao e taxa vindos do token', async () => {
        const a = await seedStore(prisma, 'loja-cotada', 'Item');
        tenantIds.add(a.tenantId);
        await enableDelivery(a);

        const quoted = await quoteFor(a);
        expect(quoted.delivery).toMatchObject({
          // 2 km de RUA (o roteador dublê), não os ~820 m de linha reta entre
          // os dois pontos. A faixa de 3 km cobra R$ 5.
          distanceMeters: 2_000,
          feeCents: 500,
          withinRange: true,
          estimated: false,
        });

        const placed = await place(a, {
          fulfillment: 'DELIVERY',
          quoteToken: quoted.quoteToken,
        });

        // 2 x R$ 22,90 de comida + R$ 5,00 de entrega.
        expect(placed.totalCents).toBe(5_080);

        await expect(
          prisma.publicOrderTicket.findFirst({
            where: { tenantId: a.tenantId, branchId: a.branchId },
            select: {
              channel: true,
              addressStreet: true,
              addressNumber: true,
              addressComplement: true,
              addressDistrict: true,
              addressCity: true,
              addressState: true,
              addressPostalCode: true,
              addressReference: true,
              latitude: true,
              longitude: true,
              precisionSource: true,
              precisionMeters: true,
              distanceMeters: true,
              deliveryFeeCents: true,
              subtotalCents: true,
              totalCents: true,
            },
          }),
        ).resolves.toEqual({
          channel: 'DELIVERY',
          addressStreet: 'Avenida Paulista',
          addressNumber: '1578',
          addressComplement: 'apto 91',
          addressDistrict: 'Bela Vista',
          addressCity: 'Sao Paulo',
          addressState: 'SP',
          addressPostalCode: '01310100',
          addressReference: 'portao verde',
          latitude: -23.5551,
          longitude: -46.6521,
          precisionSource: 'PIN_CONFIRMED',
          precisionMeters: 10,
          distanceMeters: 2_000,
          deliveryFeeCents: 500,
          subtotalCents: 4_580,
          totalCents: 5_080,
        });
      });

      it('o troco sai do total COM a entrega, nao so da comida', async () => {
        const a = await seedStore(prisma, 'loja-troco-entrega', 'Item');
        tenantIds.add(a.tenantId);
        await enableDelivery(a);
        const quoted = await quoteFor(a);

        await place(a, {
          fulfillment: 'DELIVERY',
          quoteToken: quoted.quoteToken,
          paymentIntent: 'CASH_ON_DELIVERY',
          cashTenderedCents: 10_000,
        });

        // R$ 45,80 + R$ 5,00 = R$ 50,80. Troco de R$ 100 é R$ 49,20 — e não
        // R$ 54,20, que mandaria o entregador com a taxa a menos no bolso.
        await expect(
          prisma.publicOrderTicket.findFirst({
            where: { tenantId: a.tenantId, branchId: a.branchId },
            select: { cashChangeCents: true },
          }),
        ).resolves.toEqual({ cashChangeCents: 4_920 });
      });

      it('o aceite cria a corrida na Central de Rotas', async () => {
        const a = await seedStore(prisma, 'loja-corrida', 'Item', {
          kitchenStation: true,
        });
        tenantIds.add(a.tenantId);
        await enableDelivery(a);

        const quoted = await quoteFor(a);
        await place(a, {
          fulfillment: 'DELIVERY',
          quoteToken: quoted.quoteToken,
        });

        const ticket = await prisma.publicOrderTicket.findFirstOrThrow({
          where: { tenantId: a.tenantId, branchId: a.branchId },
          select: { id: true },
        });

        const operator: JwtPayload = {
          sub: randomUUID(),
          tenantId: a.tenantId,
          branchId: a.branchId,
          email: 'gerente@loja.tld',
        };

        const accepted = await tenantContext.runWithTenant(
          a.tenantId,
          async () => inbox.accept(operator, ticket.id),
        );

        // Sem isto o pedido nascia como comida na cozinha e NADA na Central de
        // Rotas: ninguém era despachado, e o restaurante só descobria quando o
        // cliente ligava perguntando da entrega.
        const delivery = await prisma.deliveryOrder.findFirst({
          where: { tenantId: a.tenantId, branchId: a.branchId },
          select: {
            orderId: true,
            latitude: true,
            longitude: true,
            deliveryFeeCents: true,
            distanceMeters: true,
            addressLine: true,
            neighborhood: true,
            status: true,
          },
        });

        expect(delivery).toEqual({
          orderId: accepted.orderId,
          latitude: -23.5551,
          longitude: -46.6521,
          deliveryFeeCents: 500,
          distanceMeters: 2_000,
          addressLine:
            'Avenida Paulista, 1578 — apto 91 — Bela Vista — Sao Paulo/SP (ref.: portao verde)',
          neighborhood: 'Bela Vista',
          status: 'PENDING',
        });

        // A taxa entra na conta como linha própria. Sem ela o caixa fecharia o
        // dia com diferença exatamente do tamanho das entregas.
        await expect(
          prisma.order.findFirstOrThrow({
            where: { tenantId: a.tenantId, branchId: a.branchId },
            select: { totalCents: true, subtotalCents: true, channel: true },
          }),
        ).resolves.toEqual({
          channel: 'DELIVERY',
          subtotalCents: 4_580,
          totalCents: 5_080,
        });
      });

      it('o aceite de RETIRADA nao cria corrida', async () => {
        const a = await seedStore(prisma, 'loja-balcao', 'Item', {
          kitchenStation: true,
        });
        tenantIds.add(a.tenantId);

        await place(a);
        const ticket = await prisma.publicOrderTicket.findFirstOrThrow({
          where: { tenantId: a.tenantId, branchId: a.branchId },
          select: { id: true },
        });

        await tenantContext.runWithTenant(a.tenantId, async () =>
          inbox.accept(
            {
              sub: randomUUID(),
              tenantId: a.tenantId,
              branchId: a.branchId,
              email: 'gerente@loja.tld',
            },
            ticket.id,
          ),
        );

        // Contraprova do teste acima: uma corrida criada para quem vem buscar
        // no balcão colocaria um entregador na rua sem entrega nenhuma.
        expect(
          await prisma.deliveryOrder.count({
            where: { tenantId: a.tenantId, branchId: a.branchId },
          }),
        ).toBe(0);
      });
    });

    it('ignora preco vindo do cliente', async () => {
      const a = await seedStore(prisma, 'loja-preco', 'Item');
      tenantIds.add(a.tenantId);

      const placed = await place(a, {
        items: [
          { productId: a.productId, quantity: 2, unitPriceCents: 1, note: 'x' },
        ],
      });

      // O corpo nunca informa valor. 2 x 2290 = 4580, não 2.
      expect(placed.totalCents).toBe(4_580);
    });
  });
});

async function seedStore(
  prisma: PrismaService,
  slug: string,
  productName: string,
  options: { openShift?: boolean; kitchenStation?: boolean } = {},
) {
  const tenantId = randomUUID();
  const branchId = randomUUID();
  const productId = randomUUID();
  const categoryId = randomUUID();
  const kitchenStationId = randomUUID();

  await prisma.tenant.create({
    data: { id: tenantId, name: 'Restaurante', slug: `t-${randomUUID()}` },
  });
  await prisma.branch.create({
    // Slug de filial HOMÔNIMO entre tenants de propósito: é legal, e é a razão
    // de o endereço público morar noutra tabela.
    data: {
      id: branchId,
      tenantId,
      name: 'Centro',
      slug: 'centro',
      publicOrderingEnabled: true,
    },
  });
  await prisma.branchSettings.create({
    data: { tenantId, branchId, publicOrderAcceptsPickup: true },
  });
  await prisma.branchStorefrontSlug.create({
    data: { slug, tenantId, branchId, createdBy: 'seed' },
  });
  await prisma.category.create({
    data: { id: categoryId, tenantId, branchId, name: 'Principais' },
  });

  // Praça de produção só onde o teste chega a ACEITAR o ticket:
  // `DirectOrderService` recusa produto sem praça, e os testes que param na
  // intenção não precisam dela.
  if (options.kitchenStation) {
    await prisma.kitchenStation.create({
      data: { id: kitchenStationId, tenantId, branchId, name: 'Cozinha' },
    });
  }

  await prisma.product.create({
    data: {
      id: productId,
      tenantId,
      branchId,
      categoryId,
      kitchenStationId: options.kitchenStation ? kitchenStationId : null,
      name: productName,
      priceCents: 2_290,
    },
  });

  if (options.openShift !== false) {
    await prisma.shift.create({
      data: {
        tenantId,
        branchId,
        status: 'OPEN',
        openedAt: new Date(),
        openedBy: randomUUID(),
      },
    });
  }

  return { tenantId, branchId, productId, slug };
}

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 3;
      if (key === 'NODE_ENV') return 'test';
      if (key === 'PUBLIC_STORE_TOKEN_SECRET') return 'ab'.repeat(32);
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
