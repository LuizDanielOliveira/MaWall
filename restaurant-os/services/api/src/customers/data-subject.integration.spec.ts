import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { OrderChannel, OrderOrigin, OrderStatus } from '@prisma/client';
import type { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import type { RealtimeService } from '../realtime/realtime.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import {
  DataSubjectService,
  ERASED_SUBJECT_NAME,
} from './data-subject.service';

jest.setTimeout(30_000);

/**
 * OS DIREITOS DO TITULAR CONTRA BANCO DE VERDADE — 02/09/2026.
 *
 * POR QUE INTEGRACAO, E NAO SO O UNITARIO QUE JA EXISTE. O unitario
 * (`data-subject.service.spec.ts`) prova que o servico CHAMA as escritas
 * certas, com falsos de Prisma. Ele nao consegue provar o que esta auditoria
 * mediu, porque o defeito era exatamente a distancia entre a chamada e a linha:
 *
 *   LGPD-03. `Order.customerName` e `Order.customerPhone` continuavam no banco
 *   depois de uma eliminacao que respondia 200. A transacao de `erase` tinha
 *   QUATRO escritas — nota, reserva, fila e o proprio cadastro — e nenhuma
 *   tocava `order`. O inventario executavel afirmava o contrario por extenso.
 *
 *   LGPD-04. `Order.fulfillmentNote` recebe o ENDERECO no aceite do link
 *   publico e a rua/complemento/referencia no canal de marketplace, e nao
 *   existia para nenhum mecanismo de LGPD do sistema: nem no inventario, nem no
 *   plano de anonimizacao, nem na eliminacao, nem no documento de acesso.
 *
 *   LGPD-09. Acesso e eliminacao sao escopados a UMA filial, e o relatorio nao
 *   dizia que existiam outras — quem atendia o titular respondia "pronto,
 *   apagamos" sem saber que a unidade ao lado continuava com tudo.
 *
 * Cada caso abaixo LE A LINHA depois da operacao, com um cliente de Prisma
 * separado do que fez a escrita. Um teste que so olhasse o relatorio devolvido
 * daria verde com o dado intacto no disco.
 */
describe('direitos do titular contra o banco', () => {
  let prisma: PrismaService;
  let prismaControl: PrismaService;
  let service: DataSubjectService;
  let tenantId: string;
  let branchId: string;
  let outraFilialId: string;
  const auditoria: Array<Record<string, unknown>> = [];
  const harness = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);

  const TELEFONE_DIGITADO = '(11) 98888-7777';
  const TELEFONE_DIGITOS = '11988887777';

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME ?? '';
    if (
      !databaseUrl ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }
    const config = configService(databaseUrl);
    prisma = harness.createPrisma(config);
    prismaControl = harness.createPrisma(config);
    await Promise.all([prisma.onModuleInit(), prismaControl.onModuleInit()]);

    const audit = {
      create: (input: Record<string, unknown>) => {
        auditoria.push(input);
        return Promise.resolve({});
      },
      createWithin: (_tx: unknown, input: Record<string, unknown>) => {
        auditoria.push(input);
        return Promise.resolve({});
      },
    } as unknown as AuditLogService;
    const realtime = {
      emitToBranch: () => undefined,
    } as unknown as RealtimeService;
    service = new DataSubjectService(prisma, audit, realtime);
  });

  beforeEach(async () => {
    auditoria.length = 0;
    tenantId = randomUUID();
    branchId = randomUUID();
    outraFilialId = randomUUID();
    await harness.createTenant(prismaControl, {
      data: {
        id: tenantId,
        name: 'Rede do titular',
        slug: `titular-${randomUUID()}`,
      },
    });
    await tenantFixture.runInTenant(() =>
      prismaControl.branch.createMany({
        data: [
          {
            id: branchId,
            tenantId,
            name: 'Unidade Centro',
            slug: `centro-${randomUUID()}`,
          },
          {
            id: outraFilialId,
            tenantId,
            name: 'Unidade Praia',
            slug: `praia-${randomUUID()}`,
          },
        ],
      }),
    );
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(() =>
      prismaControl.tenant.deleteMany({ where: { id: tenantId } }),
    );
  });

  afterAll(async () => {
    await Promise.all([
      prisma.onModuleDestroy(),
      prismaControl.onModuleDestroy(),
    ]);
  });

  ti('a eliminacao redige nome, telefone E o endereco do pedido', async () => {
    const customerId = await semearTitular();
    // O pedido do link publico: `fulfillmentNote` nasce com o
    // `ticket.addressLabel`, que e o endereco da pessoa por extenso.
    const doLink = await semearPedido({
      status: OrderStatus.DELIVERED,
      origin: OrderOrigin.PUBLIC_LINK,
      fulfillmentNote: 'Rua das Flores, 120, apto 42 - Centro',
    });
    // O do balcao, com o telefone digitado com mascara: o vinculo tem de
    // atravessar as duas formas de guardar o mesmo numero.
    const doBalcao = await semearPedido({
      status: OrderStatus.DELIVERED,
      origin: OrderOrigin.INTERNAL,
      customerPhone: TELEFONE_DIGITADO,
      fulfillmentNote: 'Entregar na portaria, falar com Joana',
    });

    const relatorio = await service.erase(operador(), customerId, {
      confirmation: 'Joana Ribeiro',
      reason: 'Titular solicitou eliminacao por e-mail em 02/09/2026.',
    });

    expect(relatorio.redactedRows.Order).toBe(2);
    const linhas = await prismaControl.order.findMany({
      where: { id: { in: [doLink, doBalcao] } },
      orderBy: { id: 'asc' },
      select: {
        customerName: true,
        customerPhone: true,
        fulfillmentNote: true,
        totalCents: true,
        status: true,
      },
    });
    for (const linha of linhas) {
      expect(linha.customerName).toBe(ERASED_SUBJECT_NAME);
      expect(linha.customerPhone).toBeNull();
      expect(linha.fulfillmentNote).toBeNull();
      // O DINHEIRO FICA INTEIRO: o pedido e a base da nota fiscal e do
      // fechamento de caixa, e o que sai dele e so a pessoa.
      expect(linha.totalCents).toBe(4_200);
      expect(linha.status).toBe(OrderStatus.DELIVERED);
    }
  });

  ti(
    'pedido de OUTRA filial nao e tocado, e vira contagem no relatorio',
    async () => {
      const customerId = await semearTitular();
      await semearPedido({ status: OrderStatus.DELIVERED });
      const naOutra = await semearPedido({
        branchId: outraFilialId,
        status: OrderStatus.DELIVERED,
        fulfillmentNote: 'Avenida Beira-Mar, 900',
      });
      await tenantFixture.runInTenant(() =>
        prismaControl.customer.create({
          data: {
            id: randomUUID(),
            tenantId,
            branchId: outraFilialId,
            name: 'Joana Ribeiro',
            phone: TELEFONE_DIGITOS,
          },
        }),
      );

      const relatorio = await service.erase(operador(), customerId, {
        confirmation: 'Joana Ribeiro',
        reason: 'Titular solicitou eliminacao por e-mail em 02/09/2026.',
      });

      // O isolamento por filial e preservado: a eliminacao NAO atravessa.
      const intacto = await prismaControl.order.findUniqueOrThrow({
        where: { id: naOutra },
        select: { customerName: true, fulfillmentNote: true },
      });
      expect(intacto.customerName).toBe('Joana Ribeiro');
      expect(intacto.fulfillmentNote).toBe('Avenida Beira-Mar, 900');

      // E o relatorio DIZ que existe — antes de 02/09/2026 ele terminava
      // afirmando implicitamente que nao havia mais nada.
      expect(relatorio.elsewhere.customers).toBe(1);
      expect(relatorio.elsewhere.recordsByPhone).toBe(1);
      expect(relatorio.elsewhere.instruction).toContain('repita a solicitacao');
    },
  );

  ti('pedido EM ANDAMENTO recusa a eliminacao e nao redige nada', async () => {
    const customerId = await semearTitular();
    const emPreparo = await semearPedido({
      status: OrderStatus.IN_PREPARATION,
      fulfillmentNote: 'Rua das Flores, 120, apto 42 - Centro',
    });

    await expect(
      service.erase(operador(), customerId, {
        confirmation: 'Joana Ribeiro',
        reason: 'Titular solicitou eliminacao por e-mail em 02/09/2026.',
      }),
    ).rejects.toBeInstanceOf(ConflictException);

    // Nem meio caminho: o endereco continua no pedido que a cozinha esta
    // preparando, e o cadastro continua de pe para uma segunda tentativa.
    const linha = await prismaControl.order.findUniqueOrThrow({
      where: { id: emPreparo },
      select: { fulfillmentNote: true, customerPhone: true },
    });
    expect(linha.fulfillmentNote).toBe('Rua das Flores, 120, apto 42 - Centro');
    expect(linha.customerPhone).toBe(TELEFONE_DIGITOS);
    await expect(
      prismaControl.customer.count({ where: { id: customerId } }),
    ).resolves.toBe(1);
  });

  ti(
    'o documento de acesso mostra o pedido e o endereco que ele guarda',
    async () => {
      const customerId = await semearTitular();
      await semearPedido({
        status: OrderStatus.DELIVERED,
        origin: OrderOrigin.PUBLIC_LINK,
        fulfillmentNote: 'Rua das Flores, 120, apto 42 - Centro',
      });

      const documento = await service.exportPersonalData(
        operador(),
        customerId,
      );

      const pedidos = documento.vinculadosPorTelefone.pedidos;
      expect(pedidos).toHaveLength(1);
      expect(pedidos[0].nome).toBe('Joana Ribeiro');
      // A coluna onde o endereco do titular mais aparece no sistema — e que
      // nenhuma rota de LGPD conhecia ate 02/09/2026.
      expect(pedidos[0].observacaoDeEntrega).toBe(
        'Rua das Flores, 120, apto 42 - Centro',
      );
      expect(documento.outrasFiliais.cadastros).toBe(0);
    },
  );

  async function semearTitular(): Promise<string> {
    const customerId = randomUUID();
    await tenantFixture.runInTenant(() =>
      prismaControl.customer.create({
        data: {
          id: customerId,
          tenantId,
          branchId,
          name: 'Joana Ribeiro',
          // O CADASTRO GUARDA O NUMERO COM MASCARA, que e como o balcao digita.
          // O link publico manda so digitos. `phoneVariants` e a unica ponte
          // entre os dois, e este teste so prova a eliminacao do pedido do
          // balcao porque ela existe.
          phone: TELEFONE_DIGITADO,
        },
      }),
    );
    return customerId;
  }

  async function semearPedido(input: {
    status: OrderStatus;
    branchId?: string;
    origin?: OrderOrigin;
    customerPhone?: string;
    fulfillmentNote?: string;
  }): Promise<string> {
    const id = randomUUID();
    await tenantFixture.runInTenant(() =>
      prismaControl.order.create({
        data: {
          id,
          tenantId,
          branchId: input.branchId ?? branchId,
          channel: OrderChannel.DELIVERY,
          origin: input.origin ?? OrderOrigin.PUBLIC_LINK,
          status: input.status,
          customerName: 'Joana Ribeiro',
          customerPhone: input.customerPhone ?? TELEFONE_DIGITOS,
          fulfillmentNote: input.fulfillmentNote ?? null,
          subtotalCents: 4_200,
          totalCents: 4_200,
          createdBy: 'integration-test',
        },
      }),
    );
    return id;
  }

  function operador(): JwtPayload {
    return {
      sub: 'operador-1',
      tenantId,
      branchId,
    } as unknown as JwtPayload;
  }
});

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 2;
      if (key === 'NODE_ENV') return 'test';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
