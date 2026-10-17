import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { Client } from 'pg';
import { PrismaService } from '../database/prisma.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';

jest.setTimeout(60_000);

/**
 * AS GUARDAS DO TRILHO ORDERS CONTRA O POSTGRES DE VERDADE (PK-04).
 *
 * A migracao `20261016120000_maquininha_orders_retomada` cria tres coisas que
 * o servico vai usar como arbitro final, e que o Prisma nao sabe declarar:
 *
 *   - `PaymentCharge_one_live_order_per_device`: duas cobrancas PENDING dos
 *     trilhos novos (`orders`, e `sdk` do SmartApp) no mesmo aparelho sao
 *     impossiveis enquanto a primeira pode acender a tela (`created`,
 *     `at_terminal` ou ainda sem retrato). A segunda perde com P2002, que o
 *     nucleo traduz em 409 `TERMINAL_BUSY`. Em `action_required`/`processed`
 *     o aparelho ja esta livre;
 *   - `PaymentCharge_provider_terminalIntentId_key`: a mesma order nunca vira
 *     duas cobrancas. So nos trilhos novos: o legado continua sem a garantia;
 *   - as CHECKs e a FK composta da posse, que recusam vocabulario fora da
 *     lista e um dono de outro tenant. O vocabulario ja reserva o SmartApp
 *     (`sdk`, `TERMINAL_APP`, `SMARTAPP`) e a fila (`QUEUE`): acrescentar
 *     valor depois de mesclado exigiria `DROP CONSTRAINT`.
 *
 * Cada recusa e conferida pelo NOME do indice ou da restricao que a deu: um
 * P2002 vindo de outro indice nao provaria nada sobre este.
 */
describe('indices e restricoes do trilho Orders da maquininha (integracao, PK-04)', () => {
  let prisma: PrismaService;
  let db: Client;
  let tenantId: string;
  const tenants: string[] = [];
  const harness = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    if (
      !databaseUrl ||
      !/^mawall_test_[a-z0-9_]+$/i.test(process.env.TEST_DATABASE_NAME ?? '')
    ) {
      throw new Error('Disposable test database context is required');
    }
    prisma = harness.createPrisma(
      new ConfigService({
        DATABASE_URL: databaseUrl,
        DATABASE_POOL_SIZE: 4,
        NODE_ENV: 'test',
        TENANT_GUARD_MODE: 'enforce',
      }),
    );
    await prisma.onModuleInit();
    const url = new URL(databaseUrl);
    url.searchParams.delete('schema');
    db = new Client({ connectionString: url.toString() });
    await db.connect();
    await db.query('SET search_path TO public');
  });

  beforeEach(async () => {
    tenantId = await novoTenant();
  });

  afterAll(async () => {
    if (prisma) {
      for (const id of tenants) {
        await harness.runInTenant(id, async () => {
          await prisma.paymentCharge.deleteMany({ where: { tenantId: id } });
          await prisma.terminalOrdersGrant.deleteMany({
            where: { tenantId: id },
          });
          await prisma.paymentTerminal.deleteMany({ where: { tenantId: id } });
          await prisma.publicOrderTicket.deleteMany({
            where: { tenantId: id },
          });
          await prisma.user.deleteMany({ where: { tenantId: id } });
          await prisma.branch.deleteMany({ where: { tenantId: id } });
          await prisma.tenant.deleteMany({ where: { id } });
        });
      }
      await prisma.onModuleDestroy();
    }
    if (db) await db.end();
  });

  async function novoTenant(): Promise<string> {
    const id = randomUUID();
    await harness.createTenant(prisma, {
      data: { id, name: 'Maquininha Orders', slug: `maq-orders-${id}` },
    });
    tenants.push(id);
    return id;
  }

  async function filial(owner: string): Promise<string> {
    const branch = await harness.runInTenant(owner, () =>
      prisma.branch.create({
        data: {
          tenantId: owner,
          name: 'Salao',
          slug: `maq-orders-${randomUUID()}`,
        },
      }),
    );
    return branch.id;
  }

  /**
   * Um alvo por cobranca: a unica viva por ALVO e regra do servico, e aqui so
   * o indice do aparelho pode recusar. O alvo e um pedido do link (a conta de
   * mesa exige mesa e sessao, que nada acrescentam ao que se prova aqui).
   */
  async function alvo(branchId: string): Promise<string> {
    const ticket = await prisma.publicOrderTicket.create({
      data: {
        tenantId,
        branchId,
        clientRequestId: randomUUID(),
        trackingTokenHash: randomUUID(),
        channel: 'TAKEAWAY',
        customerName: 'Fixture',
        customerPhone: '11999990000',
        paymentIntent: 'PIX_ONLINE',
        itemsSnapshot: [],
        subtotalCents: 5400,
        totalCents: 5400,
        menuEtag: 'fixture',
        expiresAt: new Date(),
        sourceIpHash: 'fixture',
      },
    });
    return ticket.id;
  }

  type Cobranca = {
    branchId: string;
    deviceId: string;
    protocol?: 'orders' | 'sdk' | null;
    orderStatus?: string | null;
    intentId?: string | null;
    status?: 'PENDING' | 'PAID' | 'SETTLED' | 'CANCELLED' | 'EXPIRED';
  };

  async function cobranca(c: Cobranca): Promise<string> {
    const charge = await prisma.paymentCharge.create({
      data: {
        tenantId,
        branchId: c.branchId,
        publicOrderTicketId: await alvo(c.branchId),
        provider: 'mercadopago',
        rail: 'TERMINAL',
        amountCents: 5400,
        createdBy: 'integration-actor',
        status: c.status ?? 'PENDING',
        terminalDeviceId: c.deviceId,
        terminalKind: 'debit',
        terminalProtocol: c.protocol === undefined ? 'orders' : c.protocol,
        terminalOrderStatus: c.orderStatus ?? null,
        terminalIntentId: c.intentId ?? null,
      },
    });
    return charge.id;
  }

  async function retrato(
    chargeId: string,
    data: { orderStatus: string; status?: 'PENDING' | 'CANCELLED' },
  ) {
    const { count } = await prisma.paymentCharge.updateMany({
      where: { tenantId, id: chargeId },
      data: {
        terminalOrderStatus: data.orderStatus,
        ...(data.status ? { status: data.status } : {}),
      },
    });
    expect(count).toBe(1);
  }

  function aparelho(): string {
    return `NEWLAND_N950__N${randomUUID().slice(0, 8).toUpperCase()}`;
  }

  function order(): string {
    return `ORD${randomUUID().replace(/-/g, '').slice(0, 26).toUpperCase()}`;
  }

  ti(
    'duas cobrancas vivas no mesmo aparelho: a segunda perde no indice',
    async () => {
      const branchId = await filial(tenantId);
      const deviceId = aparelho();

      // RESERVED: ainda sem retrato da order. Ja segura o aparelho.
      const primeira = await cobranca({
        branchId,
        deviceId,
        orderStatus: null,
      });

      for (const orderStatus of [null, 'created', 'at_terminal']) {
        expect({
          orderStatus,
          falha: await falhaDoPrisma(
            cobranca({ branchId, deviceId, orderStatus }),
          ),
        }).toEqual({
          orderStatus,
          falha: {
            code: 'P2002',
            indice: 'PaymentCharge_one_live_order_per_device',
          },
        });
      }

      // A primeira foi para a maquininha e o cliente esta com o cartao na mao.
      for (const orderStatus of ['created', 'at_terminal']) {
        await retrato(primeira, { orderStatus });
        expect(
          await falhaDoPrisma(
            cobranca({ branchId, deviceId, orderStatus: null }),
          ),
        ).toEqual({
          code: 'P2002',
          indice: 'PaymentCharge_one_live_order_per_device',
        });
      }

      // O indice e por aparelho, e nao por filial: outro aparelho passa.
      await expect(
        cobranca({ branchId, deviceId: aparelho(), orderStatus: 'created' }),
      ).resolves.toEqual(expect.any(String));

      // O legado (payment-intents) nao entra no indice novo.
      await expect(
        cobranca({ branchId, deviceId, protocol: null }),
      ).resolves.toEqual(expect.any(String));

      const vivas = await prisma.paymentCharge.count({
        where: {
          tenantId,
          branchId,
          terminalDeviceId: deviceId,
          terminalProtocol: 'orders',
          status: 'PENDING',
        },
      });
      expect(vivas).toBe(1);
    },
  );

  ti(
    'duas cobrancas sdk (SmartApp) vivas no mesmo aparelho: a segunda perde no mesmo indice',
    async () => {
      const branchId = await filial(tenantId);
      const deviceId = aparelho();

      const primeira = await cobranca({
        branchId,
        deviceId,
        protocol: 'sdk',
        orderStatus: null,
      });

      // A segunda do app, e uma Orders mandada pela API para a mesma Smart:
      // o aparelho e um so, qualquer que seja o protocolo que acendeu a tela.
      const tentativas: Array<['orders' | 'sdk', string | null]> = [
        ['sdk', null],
        ['sdk', 'at_terminal'],
        ['orders', null],
        ['orders', 'created'],
      ];
      for (const [protocol, orderStatus] of tentativas) {
        expect({
          protocol,
          orderStatus,
          falha: await falhaDoPrisma(
            cobranca({ branchId, deviceId, protocol, orderStatus }),
          ),
        }).toEqual({
          protocol,
          orderStatus,
          falha: {
            code: 'P2002',
            indice: 'PaymentCharge_one_live_order_per_device',
          },
        });
      }

      // O cliente ja passou o cartao no app: a Smart fica livre, como na Orders.
      await retrato(primeira, { orderStatus: 'processed' });
      const proxima = await cobranca({
        branchId,
        deviceId,
        protocol: 'sdk',
        orderStatus: 'created',
      });

      // E a mesma volta: uma Orders viva prende a Smart contra o app.
      await retrato(proxima, { orderStatus: 'canceled', status: 'CANCELLED' });
      await cobranca({ branchId, deviceId, orderStatus: 'created' });
      expect(
        await falhaDoPrisma(
          cobranca({ branchId, deviceId, protocol: 'sdk', orderStatus: null }),
        ),
      ).toEqual({
        code: 'P2002',
        indice: 'PaymentCharge_one_live_order_per_device',
      });

      const linhas = await prisma.paymentCharge.findMany({
        where: { tenantId, branchId, terminalDeviceId: deviceId },
        orderBy: { createdAt: 'asc' },
        select: {
          terminalProtocol: true,
          status: true,
          terminalOrderStatus: true,
        },
      });
      expect(linhas).toEqual([
        {
          terminalProtocol: 'sdk',
          status: 'PENDING',
          terminalOrderStatus: 'processed',
        },
        {
          terminalProtocol: 'sdk',
          status: 'CANCELLED',
          terminalOrderStatus: 'canceled',
        },
        {
          terminalProtocol: 'orders',
          status: 'PENDING',
          terminalOrderStatus: 'created',
        },
      ]);
    },
  );

  ti(
    'em action_required e processed o aparelho fica livre para a proxima conta',
    async () => {
      const branchId = await filial(tenantId);
      const deviceId = aparelho();

      const conferencia = await cobranca({
        branchId,
        deviceId,
        orderStatus: 'at_terminal',
      });
      await retrato(conferencia, { orderStatus: 'action_required' });
      const depoisDaConferencia = await cobranca({
        branchId,
        deviceId,
        orderStatus: 'created',
      });

      // Dinheiro chegou e falta lancar (PENDING com `processed`): tambem livre.
      await retrato(depoisDaConferencia, { orderStatus: 'processed' });
      const depoisDoProcessado = await cobranca({
        branchId,
        deviceId,
        orderStatus: 'created',
      });

      // Fora de PENDING o aparelho solta, qualquer que seja o retrato.
      await retrato(depoisDoProcessado, {
        orderStatus: 'canceled',
        status: 'CANCELLED',
      });
      const depoisDoCancelamento = await cobranca({
        branchId,
        deviceId,
        orderStatus: 'created',
      });

      // E a ultima, viva, volta a segurar: a liberacao nao abriu o indice.
      expect(
        await falhaDoPrisma(
          cobranca({ branchId, deviceId, orderStatus: null }),
        ),
      ).toEqual({
        code: 'P2002',
        indice: 'PaymentCharge_one_live_order_per_device',
      });

      const linhas = await prisma.paymentCharge.findMany({
        where: { tenantId, branchId, terminalDeviceId: deviceId },
        orderBy: { createdAt: 'asc' },
        select: { id: true, status: true, terminalOrderStatus: true },
      });
      expect(linhas).toEqual([
        {
          id: conferencia,
          status: 'PENDING',
          terminalOrderStatus: 'action_required',
        },
        {
          id: depoisDaConferencia,
          status: 'PENDING',
          terminalOrderStatus: 'processed',
        },
        {
          id: depoisDoProcessado,
          status: 'CANCELLED',
          terminalOrderStatus: 'canceled',
        },
        {
          id: depoisDoCancelamento,
          status: 'PENDING',
          terminalOrderStatus: 'created',
        },
      ]);
    },
  );

  ti('a mesma order nunca vira duas cobrancas', async () => {
    const branchId = await filial(tenantId);
    const intentId = order();

    const primeira = await cobranca({
      branchId,
      deviceId: aparelho(),
      orderStatus: 'created',
      intentId,
    });

    // Outro aparelho e outra conta: so o id da order repete.
    expect(
      await falhaDoPrisma(
        cobranca({
          branchId,
          deviceId: aparelho(),
          orderStatus: 'processed',
          intentId,
        }),
      ),
    ).toEqual({
      code: 'P2002',
      indice: 'PaymentCharge_provider_terminalIntentId_key',
    });

    // Nem pelo SmartApp: o id do provedor e um espaco so para os dois trilhos.
    expect(
      await falhaDoPrisma(
        cobranca({
          branchId,
          deviceId: aparelho(),
          protocol: 'sdk',
          intentId,
        }),
      ),
    ).toEqual({
      code: 'P2002',
      indice: 'PaymentCharge_provider_terminalIntentId_key',
    });

    // Nem em outra filial, nem com a primeira ja encerrada.
    await retrato(primeira, { orderStatus: 'canceled', status: 'CANCELLED' });
    const outraFilial = await filial(tenantId);
    expect(
      await falhaDoPrisma(
        cobranca({ branchId: outraFilial, deviceId: aparelho(), intentId }),
      ),
    ).toEqual({
      code: 'P2002',
      indice: 'PaymentCharge_provider_terminalIntentId_key',
    });

    // Sem order (nulo) nao colide: e o estado de toda reserva.
    for (let i = 0; i < 2; i += 1) {
      await expect(
        cobranca({ branchId, deviceId: aparelho(), intentId: null }),
      ).resolves.toEqual(expect.any(String));
    }
  });

  ti(
    'o legado (payment-intents) fica fora do indice da order, como sempre esteve',
    async () => {
      const branchId = await filial(tenantId);
      const intencaoLegada = `intent-${randomUUID()}`;

      // O duble do legado devolve o mesmo id de intencao para a segunda
      // cobranca da mesma conta (`terminal-charge-lifecycle`): o indice nao
      // pode recusar, ou a recusa chegaria com a maquininha ja acesa.
      const legadas = [
        await cobranca({
          branchId,
          deviceId: aparelho(),
          protocol: null,
          intentId: intencaoLegada,
          status: 'CANCELLED',
        }),
        await cobranca({
          branchId,
          deviceId: aparelho(),
          protocol: null,
          intentId: intencaoLegada,
        }),
      ];

      // Uma linha Orders com o mesmo texto tambem convive: o id da order e o
      // da intencao legada sao espacos diferentes, e so o primeiro e guardado.
      const daOrder = await cobranca({
        branchId,
        deviceId: aparelho(),
        orderStatus: 'created',
        intentId: intencaoLegada,
      });

      // E a guarda continua inteira no trilho Orders.
      expect(
        await falhaDoPrisma(
          cobranca({
            branchId,
            deviceId: aparelho(),
            orderStatus: 'created',
            intentId: intencaoLegada,
          }),
        ),
      ).toEqual({
        code: 'P2002',
        indice: 'PaymentCharge_provider_terminalIntentId_key',
      });

      const linhas = await prisma.paymentCharge.findMany({
        where: { tenantId, branchId, terminalIntentId: intencaoLegada },
        orderBy: { createdAt: 'asc' },
        select: { id: true, terminalProtocol: true },
      });
      expect(linhas).toEqual([
        { id: legadas[0], terminalProtocol: null },
        { id: legadas[1], terminalProtocol: null },
        { id: daOrder, terminalProtocol: 'orders' },
      ]);
    },
  );

  ti(
    'o banco recusa vocabulario fora da lista, pela restricao que o nomeia',
    async () => {
      const branchId = await filial(tenantId);
      const chargeId = await cobranca({
        branchId,
        deviceId: aparelho(),
        orderStatus: 'created',
      });

      const recusasDaCobranca: Array<[string, string, unknown]> = [
        ['estado de order inventado', 'terminalOrderStatus', 'approved'],
        ['estado em maiusculas', 'terminalOrderStatus', 'CREATED'],
        ['protocolo desconhecido', 'terminalProtocol', 'legacy'],
        ['detalhe acima de 64', 'terminalOrderDetail', 'x'.repeat(65)],
        ['tentativas acima de 16', 'terminalDispatchAttempts', 17],
        ['tentativas negativas', 'terminalCancelAttempts', -1],
        ['veredito fora da lista', 'terminalReviewVerdict', 'paid'],
        ['tela fora da lista', 'terminalSurface', 'KITCHEN'],
        // A Conta na Mesa nunca cria order sozinha: o valor saiu da lista.
        ['tela do link da conta', 'terminalSurface', 'BILL_LINK'],
        ['protocolo do app em maiusculas', 'terminalProtocol', 'SDK'],
        ['tipo de pagamento com maiuscula', 'cardPaymentType', 'Debit_card'],
        ['referencia acima de 64', 'cardAcquirerReference', '9'.repeat(65)],
      ];
      for (const [nome, coluna, valor] of recusasDaCobranca) {
        expect({
          nome,
          falha: await falhaDoPg(
            db.query(
              `UPDATE "PaymentCharge" SET "${coluna}" = $1 WHERE "id" = $2`,
              [valor, chargeId],
            ),
          ),
        }).toEqual({
          nome,
          falha: {
            code: '23514',
            constraint: 'PaymentCharge_terminal_order_shape_check',
          },
        });
      }

      // O formato que o servico grava passa inteiro.
      const { count } = await prisma.paymentCharge.updateMany({
        where: { tenantId, id: chargeId },
        data: {
          terminalOrderStatus: 'processed',
          terminalOrderDetail: 'accredited',
          terminalOrderVersion: 3,
          terminalDispatchedAt: new Date(),
          terminalDispatchAttempts: 7,
          terminalCancelAttempts: 2,
          terminalSyncedAt: new Date(),
          terminalProviderExpiresAt: new Date(),
          terminalReviewVerdict: 'approved_on_device',
          terminalReviewedBy: 'integration-actor',
          terminalReviewedAt: new Date(),
          terminalWatchUntil: new Date(),
          terminalSurface: 'WAITER',
          cardPaymentType: 'debit_card',
          cardAcquirerReference: '123456789012',
        },
      });
      expect(count).toBe(1);

      // As palavras reservadas para a fila e para o SmartApp ja passam.
      const reservadas: Array<[string, string]> = [
        ['terminalSurface', 'QUEUE'],
        ['terminalSurface', 'TERMINAL_APP'],
        ['terminalProtocol', 'sdk'],
      ];
      for (const [coluna, valor] of reservadas) {
        const { rowCount } = await db.query(
          `UPDATE "PaymentCharge" SET "${coluna}" = $1 WHERE "id" = $2`,
          [valor, chargeId],
        );
        expect({ coluna, valor, rowCount }).toEqual({
          coluna,
          valor,
          rowCount: 1,
        });
      }
      const gravada = await prisma.paymentCharge.findFirst({
        where: { tenantId, id: chargeId },
        select: { terminalProtocol: true, terminalSurface: true },
      });
      expect(gravada).toEqual({
        terminalProtocol: 'sdk',
        terminalSurface: 'TERMINAL_APP',
      });
    },
  );

  ti(
    'aparelho: nasce LEGACY fora de servico, e a posse e sempre do mesmo tenant',
    async () => {
      const branchId = await filial(tenantId);
      const terminal = await prisma.paymentTerminal.create({
        data: {
          tenantId,
          branchId,
          provider: 'mercadopago',
          deviceId: aparelho(),
          label: 'Salao 1',
        },
        select: {
          id: true,
          apiVersion: true,
          inService: true,
          printOnTerminal: true,
          holderUserId: true,
        },
      });
      expect(terminal).toEqual({
        id: terminal.id,
        apiVersion: 'LEGACY',
        inService: false,
        printOnTerminal: false,
        holderUserId: null,
      });

      const recusasDoAparelho: Array<[string, string, unknown]> = [
        ['protocolo fora da lista', 'apiVersion', 'V2'],
        ['app em minusculas', 'apiVersion', 'smartapp'],
        ['familia fora da lista', 'family', 'MINI'],
        ['posto fora da lista', 'homeSurface', 'KITCHEN'],
        ['modo fora da lista', 'operatingMode', 'pdv'],
        ['caixa com hifen', 'providerPosExternalId', 'MAWALL-SALAO'],
        ['hora de posse sem dono', 'heldAt', new Date()],
      ];
      for (const [nome, coluna, valor] of recusasDoAparelho) {
        expect({
          nome,
          falha: await falhaDoPg(
            db.query(
              `UPDATE "PaymentTerminal" SET "${coluna}" = $1 WHERE "id" = $2`,
              [valor, terminal.id],
            ),
          ),
        }).toEqual({
          nome,
          falha: {
            code: '23514',
            constraint: 'PaymentTerminal_orders_shape_check',
          },
        });
      }

      const meu = await prisma.user.create({
        data: {
          tenantId,
          branchId,
          name: 'Garcom',
          email: `garcom-${randomUUID()}@example.test`,
          passwordHash: 'fixture',
        },
      });
      const outroTenant = await novoTenant();
      const alheio = await harness.runInTenant(outroTenant, () =>
        prisma.user.create({
          data: {
            tenantId: outroTenant,
            name: 'Garcom de outra casa',
            email: `alheio-${randomUUID()}@example.test`,
            passwordHash: 'fixture',
          },
        }),
      );

      expect(
        await falhaDoPg(
          db.query(
            `UPDATE "PaymentTerminal" SET "holderUserId" = $1, "heldAt" = now() WHERE "id" = $2`,
            [alheio.id, terminal.id],
          ),
        ),
      ).toEqual({
        code: '23503',
        constraint: 'PaymentTerminal_tenantId_holderUserId_fkey',
      });

      const { count } = await prisma.paymentTerminal.updateMany({
        where: { tenantId, id: terminal.id },
        data: {
          apiVersion: 'ORDERS',
          inService: true,
          family: 'SMART',
          homeSurface: 'FLOOR',
          operatingMode: 'PDV',
          providerPosExternalId: 'MAWALLSALAO1',
          holderUserId: meu.id,
          heldAt: new Date(),
        },
      });
      expect(count).toBe(1);

      // O aparelho com o SmartApp instalado (fase 2) ja tem nome no banco.
      const { rowCount } = await db.query(
        `UPDATE "PaymentTerminal" SET "apiVersion" = 'SMARTAPP' WHERE "id" = $1`,
        [terminal.id],
      );
      expect(rowCount).toBe(1);

      // RESTRICT: com a posse gravada, o usuario nao some por baixo do aparelho.
      expect(
        await falhaDoPg(
          db.query(`DELETE FROM "User" WHERE "id" = $1`, [meu.id]),
        ),
      ).toEqual({
        code: '23503',
        constraint: 'PaymentTerminal_tenantId_holderUserId_fkey',
      });
    },
  );

  ti(
    'liberacao por filial: so filial do mesmo tenant, com prazo depois da emissao',
    async () => {
      const branchId = await filial(tenantId);
      const outroTenant = await novoTenant();
      const filialAlheia = await filial(outroTenant);

      const grant = (branch: string, expiresAt: Date) =>
        db.query(
          `INSERT INTO "TerminalOrdersGrant" ("id", "tenantId", "branchId", "reason", "evidenceRef", "grantedBy", "grantedAt", "expiresAt")
         VALUES ($1, $2, $3, 'Piloto da Smart', 'docs/releases/evidence/x.md', 'super-admin', now(), $4)`,
          [randomUUID(), tenantId, branch, expiresAt],
        );
      const amanha = new Date(Date.now() + 86_400_000);

      expect(await falhaDoPg(grant(filialAlheia, amanha))).toEqual({
        code: '23503',
        constraint: 'TerminalOrdersGrant_tenantId_branchId_fkey',
      });
      expect(
        await falhaDoPg(grant(branchId, new Date(Date.now() - 60_000))),
      ).toEqual({
        code: '23514',
        constraint: 'TerminalOrdersGrant_shape_check',
      });

      await grant(branchId, amanha);
      const vivas = await prisma.terminalOrdersGrant.count({
        where: { tenantId, branchId, revokedAt: null },
      });
      expect(vivas).toBe(1);
    },
  );
});

type FalhaDoPrisma = { code: string | null; indice: string | null };

/**
 * O codigo do Prisma e o NOME FISICO do indice que recusou. O adapter-pg 7.10
 * traz o nome em `meta.driverAdapterError.cause.constraint.index`
 * (ver `inbox.service.ts`).
 */
async function falhaDoPrisma(acao: Promise<unknown>): Promise<FalhaDoPrisma> {
  let erro: unknown = null;
  try {
    await acao;
  } catch (error) {
    erro = error;
  }
  if (!erro || typeof erro !== 'object') {
    throw new Error('a escrita deveria ter sido recusada pelo banco');
  }
  const candidato = erro as {
    code?: unknown;
    meta?: {
      driverAdapterError?: { cause?: { constraint?: { index?: unknown } } };
    };
  };
  const indice = candidato.meta?.driverAdapterError?.cause?.constraint?.index;
  return {
    code: typeof candidato.code === 'string' ? candidato.code : null,
    indice: typeof indice === 'string' ? indice : null,
  };
}

async function falhaDoPg(
  acao: Promise<unknown>,
): Promise<{ code: string; constraint: string }> {
  try {
    await acao;
  } catch (error) {
    const pg = error as { code?: string; constraint?: string };
    return { code: pg.code ?? '', constraint: pg.constraint ?? '' };
  }
  throw new Error('a escrita deveria ter sido recusada pelo banco');
}
