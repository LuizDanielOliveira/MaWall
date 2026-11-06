import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type {
  AuditLogService,
  CreateAuditLogInput,
} from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import type { PrismaService } from '../database/prisma.service';
import {
  REQUIRE_IDEMPOTENCY,
  type RequiredIdempotencyPolicy,
} from '../domain-events/require-idempotency.decorator';
import type { AdapterRegistryService } from '../integrations/adapter-registry.service';
import type { ChannelMerchantService } from '../integrations/channel-merchant.service';
import {
  IntegrationAdapterError,
  type AdapterContext,
} from '../integrations/contracts/integration-adapter';
import type { IntegrationConnectionsService } from '../integrations/integration-connections.service';
import type { IntegrationKillSwitchService } from '../integrations/integration-kill-switch.service';
import type { StorefrontAdminService } from './storefront-admin.service';
import { StorefrontBrandsController } from './storefront-brands.controller';
import {
  BRAND_OFF_INTERRUPTION_DESCRIPTION,
  BRAND_OFF_INTERRUPTION_MINUTES,
  StorefrontBrandsService,
} from './storefront-brands.service';

/**
 * DESLIGAR A MARCA FECHA O IFOOD DELA — e religar reabre.
 *
 * Ate aqui "Tirar a marca do ar" tirava so o link publico: a loja no iFood
 * continuava vendendo, com a cozinha achando que a marca estava parada. Cada
 * caso prende um pedaco da decisao do dono ("pergunta na hora, com 'fechar o
 * iFood tambem' ja marcado"): o PATCH so grava a marca, fechar e reabrir sao
 * rotas proprias fora do recibo, cada loja responde por si, a pausa tem o motivo
 * fixo e o teto do parceiro, e religar remove SO a nossa pausa — primeiro pelo
 * id gravado na auditoria (a lista do parceiro demora a mostrar a pausa
 * recem-criada), depois pela descricao.
 */

const CLOSED = 'storefront.brand_partner_stores_closed';
const REOPENED = 'storefront.brand_partner_stores_reopened';

type PauseInput = { description: string; start: string; end: string };
type Adapter = {
  createInterruption?: jest.Mock<
    Promise<{ id: string }>,
    [AdapterContext, PauseInput]
  >;
  listInterruptions?: jest.Mock<Promise<unknown[]>, [AdapterContext]>;
  deleteInterruption?: jest.Mock<
    Promise<{ removed: boolean }>,
    [AdapterContext, string]
  >;
};

/** Uma loja no `stores[]` de um fechamento gravado na auditoria. */
type ClosedStore = {
  publicId: string;
  done?: boolean;
  interruptionId: string | null;
  created: boolean;
};
/** Uma loja no `stores[]` de um religar gravado na auditoria. */
type ReopenedStore = { publicId: string; done: boolean };

type AuditEntry =
  | { action: typeof CLOSED; after: { stores: ClosedStore[] } }
  | { action: typeof REOPENED; after: { stores: ReopenedStore[] } };

const fechou = (...stores: ClosedStore[]): AuditEntry => ({
  action: CLOSED,
  after: { stores: stores.map((store) => ({ done: true, ...store })) },
});
const religou = (...stores: ReopenedStore[]): AuditEntry => ({
  action: REOPENED,
  after: { stores },
});

const DONO: JwtPayload = {
  sub: 'user-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
} as unknown as JwtPayload;

const LOJAS = [
  {
    id: 'conn-a',
    publicId: 'pub-a',
    displayName: 'Dom Vitorio Centro',
    provider: 'ifood',
  },
  {
    id: 'conn-b',
    publicId: 'pub-b',
    displayName: 'Dom Vitorio Norte',
    provider: 'ifood',
  },
];

const FORMA_DO_GET = LOJAS.map(({ publicId, displayName, provider }) => ({
  publicId,
  displayName,
  provider,
}));

/** Pausa que o parceiro devolve na lista. */
function pausa(
  id: string,
  description: string,
  startMs: number,
  endMs: number | null,
) {
  return {
    id,
    description,
    start: new Date(startMs).toISOString(),
    end: endMs === null ? null : new Date(endMs).toISOString(),
  };
}

function lojasDaTrilha(row: CreateAuditLogInput) {
  const after = row.after as unknown as
    { stores?: Array<Record<string, unknown>> } | undefined;
  return after?.stores ?? [];
}

function montar(
  input: {
    adapter?: Adapter | null;
    isActive?: boolean;
    openOrders?: number;
    /** Conexoes que o kill switch bloqueia (409 do kernel). */
    blocked?: string[];
    /** Servico sem as portas de integracao (processo sem o modulo). */
    semIntegracoes?: boolean;
    /** A marca nao e desta filial: a leitura com escopo nao a acha. */
    marcaAlheia?: boolean;
    /**
     * A marca fica no estado de `isActive`, sem o gesto que a leva ao estado que a
     * rota espera. Sem isto, fechar acontece com ela desligada e reabrir com ela
     * ligada, como no fluxo real (o PATCH grava antes).
     */
    estadoFixo?: boolean;
    /** A auditoria de fechar/reabrir da marca, da mais nova para a mais velha. */
    historico?: AuditEntry[];
    /** A filial inteira pausada ate aqui (reabrir a marca nao reabre o link). */
    pausaDaFilial?: Date;
  } = {},
) {
  const marca = {
    id: 'brand-1',
    name: 'Dom Vitorio',
    logoUrl: null as string | null,
    coverUrl: null as string | null,
    description: null as string | null,
    accentColor: null as string | null,
    isActive: input.isActive ?? true,
    createdAt: new Date('2026-11-01T00:00:00Z'),
  };
  const gravacoes: Array<Record<string, unknown>> = [];
  const trilhas: CreateAuditLogInput[] = [];
  const prisma = {
    brand: {
      findFirst: jest.fn(() =>
        Promise.resolve(input.marcaAlheia ? null : { ...marca }),
      ),
      findMany: jest.fn(() => Promise.resolve([{ ...marca }])),
      updateMany: jest.fn((args: { data: Record<string, unknown> }) => {
        gravacoes.push(args.data);
        Object.assign(marca, args.data);
        return Promise.resolve({ count: 1 });
      }),
    },
    branchStorefrontSlug: {
      findMany: jest.fn(() =>
        Promise.resolve([{ brandId: 'brand-1', slug: 'dom-vitorio' }]),
      ),
    },
    categoryBrand: { groupBy: jest.fn(() => Promise.resolve([])) },
    integrationConnection: {
      findMany: jest.fn(() =>
        Promise.resolve(
          FORMA_DO_GET.map((store) => ({ ...store, brandId: 'brand-1' })),
        ),
      ),
    },
    auditLog: {
      findMany: jest.fn(() => Promise.resolve(input.historico ?? [])),
    },
    branchSettings: {
      findFirst: jest.fn(() =>
        Promise.resolve(
          input.pausaDaFilial
            ? { publicStorePausedUntil: input.pausaDaFilial }
            : null,
        ),
      ),
    },
    publicOrderTicket: {
      count: jest.fn(() => Promise.resolve(input.openOrders ?? 0)),
    },
    order: { count: jest.fn(() => Promise.resolve(0)) },
  };
  const audit = {
    create: jest.fn((row: CreateAuditLogInput) => {
      trilhas.push(row);
      return Promise.resolve(undefined);
    }),
  } as unknown as AuditLogService;
  const storefront = {
    claimSlug: jest.fn(),
  } as unknown as StorefrontAdminService;
  const connections = {
    findScoped: jest.fn((_t: string, _b: string, publicId: string) => {
      const found = LOJAS.find((store) => store.publicId === publicId);
      if (!found) {
        return Promise.reject(
          new BadRequestException('Integracao nao encontrada.'),
        );
      }
      return Promise.resolve({
        ...found,
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        adapterVersion: 1,
        executionRevision: 1,
        mode: 'FULL_SYNC',
        secretRef: null,
        config: { merchantId: `merchant-${found.id}` },
      });
    }),
    assertManagementScope: jest.fn(),
    context: jest.fn(
      (connection: {
        id: string;
        tenantId: string;
        branchId: string;
        config: unknown;
      }) => ({
        tenantId: connection.tenantId,
        branchId: connection.branchId,
        connectionId: connection.id,
        adapterVersion: 1,
        secretRef: null,
        config: connection.config,
      }),
    ),
  };
  const registry = {
    get: jest.fn(() => {
      if (input.adapter === null) throw new Error('adapter indisponivel');
      return input.adapter ?? {};
    }),
  };
  const killSwitch = {
    assert: jest.fn((scope: { connectionId: string }) => {
      if (input.blocked?.includes(scope.connectionId)) {
        return Promise.reject(
          new ConflictException({
            code: 'INTEGRATION_EFFECT_BLOCKED',
            capability: 'COMMAND_PROVIDER',
            reason: 'kill_switch_connection_paused',
            message:
              'Esta acao esta bloqueada para a conexao: verifique o status da integracao e a matriz de autoridade (quem manda em que).',
          }),
        );
      }
      return Promise.resolve({ allowed: true });
    }),
  };
  const merchant = { forget: jest.fn() };
  const service = input.semIntegracoes
    ? new StorefrontBrandsService(
        prisma as unknown as PrismaService,
        audit,
        storefront,
      )
    : new StorefrontBrandsService(
        prisma as unknown as PrismaService,
        audit,
        storefront,
        undefined,
        connections as unknown as IntegrationConnectionsService,
        registry as unknown as AdapterRegistryService,
        killSwitch as unknown as IntegrationKillSwitchService,
        merchant as unknown as ChannelMerchantService,
      );
  if (!input.estadoFixo) {
    const fechar = service.closePartnerStores.bind(service);
    const reabrir = service.reopenPartnerStores.bind(service);
    service.closePartnerStores = (user, id) => {
      marca.isActive = false;
      return fechar(user, id);
    };
    service.reopenPartnerStores = (user, id) => {
      marca.isActive = true;
      return reabrir(user, id);
    };
  }
  return {
    service,
    prisma,
    gravacoes,
    trilhas,
    killSwitch,
    registry,
    merchant,
  };
}

/** Adapter de religar: lista fixa e remocao que responde por id. */
function adapterDeReligar(
  lista: unknown[],
  remover: (id: string) => Promise<{ removed: boolean }> = () =>
    Promise.resolve({ removed: true }),
) {
  const listInterruptions = jest.fn(() => Promise.resolve(lista));
  const deleteInterruption = jest.fn((_context: AdapterContext, id: string) =>
    remover(id),
  );
  return { listInterruptions, deleteInterruption };
}

/** Os ids removidos de uma loja, na ordem. */
function removidasNaLoja(
  adapter: ReturnType<typeof adapterDeReligar>,
  connectionId: string,
) {
  return adapter.deleteInterruption.mock.calls
    .filter(([context]) => context.connectionId === connectionId)
    .map(([, id]) => id);
}

function politica(handler: keyof StorefrontBrandsController) {
  const metodo = Object.getOwnPropertyDescriptor(
    StorefrontBrandsController.prototype,
    handler,
  )?.value as object;
  return Reflect.getMetadata(REQUIRE_IDEMPOTENCY, metodo) as
    RequiredIdempotencyPolicy | undefined;
}

describe('as lojas da marca no parceiro', () => {
  it('o GET lista, por marca, so as conexoes que vendem (ACTIVE/DEGRADED) com brandId', async () => {
    const h = montar();
    const [marca] = await h.service.list(DONO);

    expect(marca.partnerStores).toEqual(FORMA_DO_GET);
    // A catraca de isolamento le o TEXTO da consulta: tenantId literal, marca
    // obrigatoria e so os status que vendem.
    expect(h.prisma.integrationConnection.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          brandId: { not: null },
          status: { in: ['ACTIVE', 'DEGRADED'] },
        }) as unknown,
      }),
    );
  });

  describe('o PATCH so grava a marca', () => {
    it('nunca toca o adapter, nem se mandarem as flags antigas', async () => {
      const adapter = {
        createInterruption: jest.fn(() => Promise.resolve({ id: 'int-1' })),
        ...adapterDeReligar([]),
      };
      const h = montar({ adapter });

      const desligada = await h.service.update(DONO, 'brand-1', {
        isActive: false,
        closePartnerStores: true,
      } as never);
      const religada = await h.service.update(DONO, 'brand-1', {
        isActive: true,
        reopenPartnerStores: true,
      } as never);

      expect(h.gravacoes).toEqual([{ isActive: false }, { isActive: true }]);
      expect(h.registry.get).not.toHaveBeenCalled();
      expect(adapter.createInterruption).not.toHaveBeenCalled();
      expect(adapter.listInterruptions).not.toHaveBeenCalled();
      expect(adapter.deleteInterruption).not.toHaveBeenCalled();
      expect(h.prisma.auditLog.findMany).not.toHaveBeenCalled();
      // A resposta e a forma do GET: nada de `done`, porque nada foi tentado.
      expect(desligada.partnerStores).toEqual(FORMA_DO_GET);
      expect(religada.partnerStores).toEqual(FORMA_DO_GET);
      expect(h.trilhas.map((row) => row.action)).toEqual([
        'storefront.brand_updated',
        'storefront.brand_updated',
      ]);
    });

    it('fica no recibo HTTP; fechar e reabrir ficam FORA dele, com escopo proprio', () => {
      // E isto que tira a rede da transacao de 30 s do recibo: com `http` o
      // iFood lento estourava a transacao e a marca voltava a ficar ligada.
      expect(politica('update')).toMatchObject({
        scope: 'storefront-brands.update',
        execution: 'http',
      });
      expect(politica('closePartnerStores')).toMatchObject({
        scope: 'storefront-brand.partner-stores-close',
        execution: 'domain',
      });
      expect(politica('reopenPartnerStores')).toMatchObject({
        scope: 'storefront-brand.partner-stores-reopen',
        execution: 'domain',
      });
    });

    it('a marca ja gravada nao depende do iFood: a rota de fechar falha e ela fica desligada', async () => {
      const createInterruption = jest.fn(() =>
        Promise.reject(new Error('socket hang up')),
      );
      const h = montar({ adapter: { createInterruption } });

      await h.service.update(DONO, 'brand-1', { isActive: false });
      const resposta = await h.service.closePartnerStores(DONO, 'brand-1');

      // Uma gravacao so, e foi a do PATCH: a rota de fechar nao escreve na marca
      // e nao tem o que desfazer.
      expect(h.prisma.brand.updateMany).toHaveBeenCalledTimes(1);
      expect(h.gravacoes).toEqual([{ isActive: false }]);
      expect(resposta.partnerStores.every((store) => !store.done)).toBe(true);
      expect(h.trilhas.map((row) => row.action)).toEqual([
        'storefront.brand_updated',
        CLOSED,
      ]);
    });

    it('pedido aberto nao segura a marca: ela desliga e as lojas fecham', async () => {
      const createInterruption = jest.fn(() =>
        Promise.resolve({ id: 'int-1' }),
      );
      const h = montar({ adapter: { createInterruption }, openOrders: 2 });

      const marca = await h.service.update(DONO, 'brand-1', {
        isActive: false,
      });
      await h.service.closePartnerStores(DONO, 'brand-1');

      expect(marca.isActive).toBe(false);
      expect(h.prisma.publicOrderTicket.count).not.toHaveBeenCalled();
      expect(createInterruption).toHaveBeenCalledTimes(2);
    });
  });

  describe('a rota confere o estado da marca', () => {
    it('fechar com a marca de volta ao ar recusa e nao pausa uma loja que vende', async () => {
      // Nota antiga com "Tentar de novo", depois de outro aparelho religar.
      const createInterruption = jest.fn(() =>
        Promise.resolve({ id: 'int-1' }),
      );
      const h = montar({
        adapter: { createInterruption },
        isActive: true,
        estadoFixo: true,
      });

      await expect(
        h.service.closePartnerStores(DONO, 'brand-1'),
      ).rejects.toMatchObject({ response: { code: 'BRAND_BACK_ONLINE' } });
      expect(createInterruption).not.toHaveBeenCalled();
    });

    it('reabrir com a marca fora do ar recusa e mantem a pausa', async () => {
      const adapter = adapterDeReligar([]);
      const h = montar({ adapter, isActive: false, estadoFixo: true });

      await expect(
        h.service.reopenPartnerStores(DONO, 'brand-1'),
      ).rejects.toMatchObject({ response: { code: 'BRAND_OFFLINE' } });
      expect(adapter.deleteInterruption).not.toHaveBeenCalled();
    });
  });

  describe('marca de outra filial', () => {
    const adapter = () => ({
      createInterruption: jest.fn(() => Promise.resolve({ id: 'int-1' })),
      ...adapterDeReligar([]),
    });

    it.each([
      ['fechar', 'closePartnerStores'],
      ['reabrir', 'reopenPartnerStores'],
    ] as const)(
      '%s devolve 404 sem falar com o parceiro nem auditar',
      async (_nome, rota) => {
        const dublê = adapter();
        const h = montar({ adapter: dublê, marcaAlheia: true });

        await expect(
          h.service[rota](DONO, 'brand-de-outro'),
        ).rejects.toBeInstanceOf(NotFoundException);

        // Tenant e filial literais na leitura da marca.
        expect(h.prisma.brand.findFirst).toHaveBeenCalledWith(
          expect.objectContaining({
            where: {
              tenantId: 'tenant-1',
              branchId: 'branch-1',
              id: 'brand-de-outro',
            },
          }),
        );
        expect(h.prisma.integrationConnection.findMany).not.toHaveBeenCalled();
        expect(h.registry.get).not.toHaveBeenCalled();
        expect(dublê.createInterruption).not.toHaveBeenCalled();
        expect(dublê.deleteInterruption).not.toHaveBeenCalled();
        expect(h.trilhas).toEqual([]);
      },
    );

    it('as lojas lidas sao so as desta marca, nesta filial', async () => {
      const h = montar({ adapter: adapter() });

      await h.service.closePartnerStores(DONO, 'brand-1');

      expect(h.prisma.integrationConnection.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            tenantId: 'tenant-1',
            branchId: 'branch-1',
            brandId: 'brand-1',
            status: { in: ['ACTIVE', 'DEGRADED'] },
          },
        }),
      );
    });
  });

  describe('fechar', () => {
    it('pausa cada loja por 7 dias e uma falha nao esconde a outra', async () => {
      const createInterruption = jest.fn(
        (context: AdapterContext, input: PauseInput) => {
          if (context.connectionId === 'conn-b') {
            return Promise.reject(
              new IntegrationAdapterError(
                'IFOOD_INTERRUPTION_CREATE_FAILED',
                'Criacao de pausa recusada com HTTP 400',
                false,
              ),
            );
          }
          return Promise.resolve({
            id: `int-${context.connectionId}-${input.description.length}`,
          });
        },
      );
      const h = montar({ adapter: { createInterruption } });
      const antes = Date.now();

      const { partnerStores: lojas } = await h.service.closePartnerStores(
        DONO,
        'brand-1',
      );

      // Duas lojas, duas pausas pedidas, com o motivo fixo e a janela do teto.
      expect(createInterruption).toHaveBeenCalledTimes(2);
      for (const [, input] of createInterruption.mock.calls) {
        expect(input.description).toBe(BRAND_OFF_INTERRUPTION_DESCRIPTION);
        expect(Date.parse(input.end) - Date.parse(input.start)).toBe(
          BRAND_OFF_INTERRUPTION_MINUTES * 60_000,
        );
        expect(Date.parse(input.start)).toBeGreaterThanOrEqual(antes);
      }
      // O kill switch do kernel e consultado por loja, como comando no provedor.
      expect(h.killSwitch.assert).toHaveBeenCalledTimes(2);
      expect(h.killSwitch.assert).toHaveBeenCalledWith(
        { tenantId: 'tenant-1', connectionId: 'conn-a' },
        'COMMAND_PROVIDER',
      );

      // Cada loja responde por si: a que fechou diz ate quando; a que nao
      // fechou diz por que, em frase curta, sem derrubar a resposta.
      expect(lojas).toEqual([
        {
          publicId: 'pub-a',
          displayName: 'Dom Vitorio Centro',
          provider: 'ifood',
          done: true,
          until: expect.any(String) as string,
          pausedByOther: false,
          error: null,
        },
        {
          publicId: 'pub-b',
          displayName: 'Dom Vitorio Norte',
          provider: 'ifood',
          done: false,
          until: null,
          pausedByOther: false,
          error: 'o iFood recusou; veja Integrações',
        },
      ]);
      expect(
        Date.parse(lojas[0].until as string) - antes,
      ).toBeGreaterThanOrEqual(BRAND_OFF_INTERRUPTION_MINUTES * 60_000);

      // Auditoria: o resultado por loja, com o id da pausa, que e o que o
      // religar usa primeiro.
      expect(h.trilhas.map((row) => row.action)).toEqual([CLOSED]);
      const fechamento = h.trilhas[0];
      expect(fechamento.entity).toBe('Brand');
      expect(fechamento.entityId).toBe('brand-1');
      expect(lojasDaTrilha(fechamento)).toEqual([
        expect.objectContaining({
          publicId: 'pub-a',
          done: true,
          created: true,
          interruptionId: expect.stringMatching(/^int-conn-a-/) as string,
        }),
        expect.objectContaining({
          publicId: 'pub-b',
          done: false,
          created: false,
          interruptionId: null,
          errorCode: 'IFOOD_INTERRUPTION_CREATE_FAILED',
        }),
      ]);
    });

    it('loja que JA estava pausada (sobreposicao) conta como fechada, sem data e sem pausa nossa', async () => {
      const createInterruption = jest.fn((context: AdapterContext) =>
        context.connectionId === 'conn-b'
          ? Promise.reject(
              new IntegrationAdapterError(
                'IFOOD_INTERRUPTION_OVERLAP',
                'Pausa sobrepoe outra existente',
                false,
              ),
            )
          : Promise.resolve({ id: 'int-a' }),
      );
      const h = montar({ adapter: { createInterruption } });

      const { partnerStores } = await h.service.closePartnerStores(
        DONO,
        'brand-1',
      );

      // O objetivo foi atingido: a loja esta fechada, so nao sabemos ate quando.
      expect(partnerStores[1]).toEqual(
        expect.objectContaining({
          publicId: 'pub-b',
          done: true,
          until: null,
          pausedByOther: true,
          error: null,
        }),
      );
      // ...e a pausa NAO e nossa: o religar nao vai procura-la.
      expect(lojasDaTrilha(h.trilhas[0])[1]).toEqual(
        expect.objectContaining({
          publicId: 'pub-b',
          done: true,
          created: false,
          interruptionId: null,
          errorCode: 'IFOOD_INTERRUPTION_OVERLAP',
          note: 'já estava pausada no iFood',
        }),
      );
    });

    it('aceita sem id fica como "sem confirmacao", mas a trilha diz que a pausa provavelmente existe', async () => {
      const createInterruption = jest.fn(() =>
        Promise.reject(
          new IntegrationAdapterError(
            'IFOOD_INTERRUPTION_ID_ABSENT',
            'O parceiro aceitou a pausa sem devolver o id',
          ),
        ),
      );
      const h = montar({ adapter: { createInterruption } });

      const { partnerStores } = await h.service.closePartnerStores(
        DONO,
        'brand-1',
      );

      expect(partnerStores[0]).toEqual(
        expect.objectContaining({
          done: false,
          error: 'sem confirmação; confira em Integrações',
        }),
      );
      expect(lojasDaTrilha(h.trilhas[0])[0]).toEqual(
        expect.objectContaining({ created: true, interruptionId: null }),
      );
    });

    it('conexao bloqueada pelo kill switch nao chega ao parceiro e explica na linha dela', async () => {
      const createInterruption = jest.fn(() =>
        Promise.resolve({ id: 'int-1' }),
      );
      const h = montar({
        adapter: { createInterruption },
        blocked: ['conn-a'],
      });

      const { partnerStores } = await h.service.closePartnerStores(
        DONO,
        'brand-1',
      );

      expect(createInterruption).toHaveBeenCalledTimes(1);
      expect(partnerStores.map((store) => [store.done, store.error])).toEqual([
        [false, 'conexão bloqueada; veja Integrações'],
        [true, null],
      ]);
    });

    it('parceiro fora do ar (erro retryable) e adapter sem o metodo viram frases, nunca 500', async () => {
      const createInterruption = jest.fn(() =>
        Promise.reject(
          new IntegrationAdapterError(
            'IFOOD_INTERRUPTION_CREATE_FAILED',
            'Criacao de pausa recusada com HTTP 503',
            true,
          ),
        ),
      );
      const foraDoAr = montar({ adapter: { createInterruption } });
      const r1 = await foraDoAr.service.closePartnerStores(DONO, 'brand-1');
      expect(r1.partnerStores.map((store) => store.error)).toEqual([
        'o iFood não respondeu; tente de novo',
        'o iFood não respondeu; tente de novo',
      ]);

      const semMetodo = montar({ adapter: {} });
      const r2 = await semMetodo.service.closePartnerStores(DONO, 'brand-1');
      expect(r2.partnerStores.every((store) => !store.done)).toBe(true);
      expect(r2.partnerStores[0].error).toBe(
        'esta conexão não aceita pausa pelo painel',
      );
    });

    it('processo sem as portas de integracao diz que o iFood ficou de fora', async () => {
      const h = montar({ semIntegracoes: true });

      const { partnerStores } = await h.service.closePartnerStores(
        DONO,
        'brand-1',
      );

      expect(partnerStores.map((store) => store.error)).toEqual([
        'integrações indisponíveis neste processo',
        'integrações indisponíveis neste processo',
      ]);
    });
  });

  describe('reabrir', () => {
    it('pela listagem, remove SO a pausa com o nosso motivo; a ja expirada nem conta', async () => {
      const agora = Date.now();
      const adapter = adapterDeReligar([
        pausa(
          'nossa',
          BRAND_OFF_INTERRUPTION_DESCRIPTION,
          agora - 3_600_000,
          agora + 6 * 86_400_000,
        ),
        pausa(
          'nossa-velha',
          BRAND_OFF_INTERRUPTION_DESCRIPTION,
          agora - 10 * 86_400_000,
          agora - 3 * 86_400_000,
        ),
      ]);
      const h = montar({ adapter, isActive: false });

      const { partnerStores } = await h.service.reopenPartnerStores(
        DONO,
        'brand-1',
      );

      // A rota nao mexe na marca: quem religa e o PATCH.
      expect(h.gravacoes).toEqual([]);
      expect(adapter.deleteInterruption).toHaveBeenCalledTimes(2);
      for (const [, id] of adapter.deleteInterruption.mock.calls) {
        expect(id).toBe('nossa');
      }
      expect(partnerStores).toEqual([
        expect.objectContaining({
          publicId: 'pub-a',
          done: true,
          until: null,
          pausedByOther: false,
          error: null,
        }),
        expect.objectContaining({
          publicId: 'pub-b',
          done: true,
          until: null,
          pausedByOther: false,
          error: null,
        }),
      ]);
      expect(h.trilhas.map((row) => row.action)).toEqual([REOPENED]);
      expect(lojasDaTrilha(h.trilhas[0])[0]).toEqual(
        expect.objectContaining({
          publicId: 'pub-a',
          removedIds: 'nossa',
          absentIds: '',
        }),
      );
    });

    it('lista vazia mas id na auditoria: remove pelo id, antes de listar, e da por reaberta', async () => {
      const adapter = adapterDeReligar([]);
      const h = montar({
        adapter,
        isActive: false,
        historico: [
          fechou(
            { publicId: 'pub-a', interruptionId: 'abc', created: true },
            { publicId: 'pub-b', interruptionId: null, created: false },
          ),
        ],
      });

      const { partnerStores } = await h.service.reopenPartnerStores(
        DONO,
        'brand-1',
      );

      expect(adapter.deleteInterruption).toHaveBeenCalledTimes(1);
      expect(adapter.deleteInterruption.mock.calls[0][1]).toBe('abc');
      expect(
        adapter.deleteInterruption.mock.invocationCallOrder[0],
      ).toBeLessThan(adapter.listInterruptions.mock.invocationCallOrder[0]);
      expect(partnerStores.map((store) => [store.done, store.error])).toEqual([
        [true, null],
        [true, null],
      ]);
      expect(lojasDaTrilha(h.trilhas[0])[0]).toEqual(
        expect.objectContaining({
          publicId: 'pub-a',
          recordedInterruptionId: 'abc',
          removedIds: 'abc',
        }),
      );
    });

    it('id gravado que a lista tambem traz e removido UMA vez, e a antiga pela descricao', async () => {
      const agora = Date.now();
      const adapter = adapterDeReligar([
        pausa(
          'abc',
          BRAND_OFF_INTERRUPTION_DESCRIPTION,
          agora - 60_000,
          agora + 6 * 86_400_000,
        ),
        pausa(
          'antiga',
          BRAND_OFF_INTERRUPTION_DESCRIPTION,
          agora - 86_400_000,
          agora + 86_400_000,
        ),
      ]);
      const h = montar({
        adapter,
        isActive: false,
        historico: [
          fechou({ publicId: 'pub-a', interruptionId: 'abc', created: true }),
        ],
      });

      await h.service.reopenPartnerStores(DONO, 'brand-1');

      expect(removidasNaLoja(adapter, 'conn-a')).toEqual(['abc', 'antiga']);
    });

    it('o id da 409 "recem-criada": a loja fica como nao reaberta, com a frase existente', async () => {
      const adapter = adapterDeReligar([], (id) =>
        id === 'abc'
          ? Promise.reject(
              new IntegrationAdapterError(
                'IFOOD_INTERRUPTION_TOO_RECENT',
                'Pausa recem-criada ainda nao pode ser removida',
                true,
              ),
            )
          : Promise.resolve({ removed: true }),
      );
      const h = montar({
        adapter,
        isActive: false,
        historico: [
          fechou({ publicId: 'pub-a', interruptionId: 'abc', created: true }),
        ],
      });

      const { partnerStores } = await h.service.reopenPartnerStores(
        DONO,
        'brand-1',
      );

      expect(partnerStores).toEqual([
        expect.objectContaining({
          publicId: 'pub-a',
          done: false,
          error: 'pausa recém-criada; tente em instantes',
        }),
        expect.objectContaining({ publicId: 'pub-b', done: true, error: null }),
      ]);
    });

    it('sem fechamento registrado e lista vazia: nao havia o que remover, reaberta', async () => {
      const adapter = adapterDeReligar([]);
      const h = montar({ adapter, isActive: false });

      const { partnerStores } = await h.service.reopenPartnerStores(
        DONO,
        'brand-1',
      );

      expect(adapter.deleteInterruption).not.toHaveBeenCalled();
      expect(partnerStores.every((store) => store.done)).toBe(true);
      expect(lojasDaTrilha(h.trilhas[0])[0]).toEqual(
        expect.objectContaining({
          recordedInterruptionId: null,
          removedIds: '',
          absentIds: '',
        }),
      );
    });

    it('id na auditoria, 404 do parceiro e lista vazia: ja tinha sumido, reaberta', async () => {
      const adapter = adapterDeReligar([], () =>
        Promise.resolve({ removed: false }),
      );
      const h = montar({
        adapter,
        isActive: false,
        historico: [
          fechou({ publicId: 'pub-a', interruptionId: 'abc', created: true }),
        ],
      });

      const { partnerStores } = await h.service.reopenPartnerStores(
        DONO,
        'brand-1',
      );

      expect(adapter.deleteInterruption).toHaveBeenCalledTimes(1);
      expect(partnerStores[0]).toEqual(
        expect.objectContaining({ publicId: 'pub-a', done: true, error: null }),
      );
      expect(lojasDaTrilha(h.trilhas[0])[0]).toEqual(
        expect.objectContaining({ removedIds: '', absentIds: 'abc' }),
      );
    });

    it('fechamos (sem id) e nada foi achado: NAO diz "reaberta" — manda conferir', async () => {
      const adapter = adapterDeReligar([]);
      const h = montar({
        adapter,
        isActive: false,
        // Aceita sem id (`IFOOD_INTERRUPTION_ID_ABSENT`) e a lista do parceiro
        // ainda nao a mostra: a pausa provavelmente existe.
        historico: [
          fechou({ publicId: 'pub-a', interruptionId: null, created: true }),
        ],
      });

      const { partnerStores } = await h.service.reopenPartnerStores(
        DONO,
        'brand-1',
      );

      expect(adapter.deleteInterruption).not.toHaveBeenCalled();
      expect(partnerStores[0]).toEqual(
        expect.objectContaining({
          publicId: 'pub-a',
          done: false,
          error: 'nenhuma pausa nossa encontrada; confira em Integrações',
        }),
      );
      expect(lojasDaTrilha(h.trilhas[0])[0]).toEqual(
        expect.objectContaining({ errorCode: 'BRAND_PAUSE_NOT_FOUND' }),
      );
    });
  });

  /*
   * "IFOOD REABERTO" COM A LOJA AINDA PAUSADA. O dono pausou a mao ate sexta,
   * desliga a marca (sobreposicao: a pausa nao e nossa) e religa: nada foi
   * removido, e a tela nao pode dizer que reabriu.
   */
  describe('pausa viva que nao e nossa', () => {
    const agora = Date.now();
    const SEXTA = agora + 2 * 86_400_000;
    const DOMINGO = agora + 4 * 86_400_000;
    const DO_DONO = (fim: number | null, id = 'do-dono') =>
      pausa(id, 'Sem entregador', agora - 600_000, fim);

    it('a pausa fica, a linha sai feita e diz ate quando', async () => {
      const adapter = adapterDeReligar([DO_DONO(SEXTA)]);
      const h = montar({
        adapter,
        isActive: false,
        historico: [
          fechou({ publicId: 'pub-a', interruptionId: null, created: false }),
        ],
      });

      const { partnerStores } = await h.service.reopenPartnerStores(
        DONO,
        'brand-1',
      );

      expect(adapter.deleteInterruption).not.toHaveBeenCalled();
      expect(partnerStores[0]).toEqual(
        expect.objectContaining({
          publicId: 'pub-a',
          done: true,
          until: new Date(SEXTA).toISOString(),
          pausedByOther: true,
          error: null,
        }),
      );
      expect(lojasDaTrilha(h.trilhas[0])[0]).toEqual(
        expect.objectContaining({ otherPauseIds: 'do-dono', removedIds: '' }),
      );
    });

    it('remove a nossa, mantem a do dono e o `until` e o MAIOR fim das que sobram', async () => {
      const adapter = adapterDeReligar([
        pausa(
          'nossa',
          BRAND_OFF_INTERRUPTION_DESCRIPTION,
          agora - 60_000,
          agora + 6 * 86_400_000,
        ),
        DO_DONO(SEXTA),
        DO_DONO(DOMINGO, 'penalidade'),
      ]);
      const h = montar({ adapter, isActive: false });

      const { partnerStores } = await h.service.reopenPartnerStores(
        DONO,
        'brand-1',
      );

      expect(removidasNaLoja(adapter, 'conn-a')).toEqual(['nossa']);
      // O fim da nossa pausa (6 dias) nao conta: ela acabou de sair.
      expect(partnerStores[0].until).toBe(new Date(DOMINGO).toISOString());
      expect(partnerStores[0].pausedByOther).toBe(true);
    });

    it('pausa sem fim legivel: sem data, mas nunca "reaberta"', async () => {
      const adapter = adapterDeReligar([DO_DONO(null)]);
      const h = montar({ adapter, isActive: false });

      const { partnerStores } = await h.service.reopenPartnerStores(
        DONO,
        'brand-1',
      );

      expect(adapter.deleteInterruption).not.toHaveBeenCalled();
      expect(partnerStores[0]).toEqual(
        expect.objectContaining({
          done: true,
          until: null,
          pausedByOther: true,
        }),
      );
    });

    it('sem sobrar nada: `until` nulo e nao segue pausada', async () => {
      const adapter = adapterDeReligar([
        pausa(
          'nossa',
          BRAND_OFF_INTERRUPTION_DESCRIPTION,
          agora - 60_000,
          agora + 6 * 86_400_000,
        ),
      ]);
      const h = montar({ adapter, isActive: false });

      const { partnerStores } = await h.service.reopenPartnerStores(
        DONO,
        'brand-1',
      );

      expect(partnerStores[0]).toEqual(
        expect.objectContaining({
          done: true,
          until: null,
          pausedByOther: false,
        }),
      );
    });
  });

  /*
   * A HISTORIA DE FECHAR/REABRIR, POR LOJA. So a ultima auditoria errava para os
   * dois lados: perdia o id quando o fechamento era repetido, e dizia "nao
   * achada" de uma pausa que ja tinha saido num ciclo anterior.
   */
  describe('a auditoria lida por loja', () => {
    it('le as 20 mais recentes de fechar E reabrir, com tenant e filial literais', async () => {
      const h = montar({ adapter: adapterDeReligar([]), isActive: false });

      await h.service.reopenPartnerStores(DONO, 'brand-1');

      expect(h.prisma.auditLog.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            tenantId: 'tenant-1',
            branchId: 'branch-1',
            action: { in: [CLOSED, REOPENED] },
            entity: 'Brand',
            entityId: 'brand-1',
          },
          orderBy: [{ createdAt: 'desc' }],
          take: 20,
        }),
      );
    });

    it('fechar sem id, religar com sucesso, desligar sem a caixa e religar: nao e "nao achada"', async () => {
      const adapter = adapterDeReligar([]);
      const h = montar({
        adapter,
        isActive: false,
        historico: [
          // O desligar sem a caixa nao deixa rastro aqui: so o PATCH.
          religou({ publicId: 'pub-a', done: true }),
          fechou({ publicId: 'pub-a', interruptionId: null, created: true }),
        ],
      });

      const { partnerStores } = await h.service.reopenPartnerStores(
        DONO,
        'brand-1',
      );

      expect(partnerStores[0]).toEqual(
        expect.objectContaining({
          publicId: 'pub-a',
          done: true,
          error: null,
        }),
      );
    });

    it('fechar com id, repetir em 2 s (sobreposicao, id nulo) e religar: o id nao se perde', async () => {
      const adapter = adapterDeReligar([]);
      const h = montar({
        adapter,
        isActive: false,
        historico: [
          fechou({ publicId: 'pub-a', interruptionId: null, created: false }),
          fechou({ publicId: 'pub-a', interruptionId: 'abc', created: true }),
        ],
      });

      const { partnerStores } = await h.service.reopenPartnerStores(
        DONO,
        'brand-1',
      );

      expect(removidasNaLoja(adapter, 'conn-a')).toEqual(['abc']);
      expect(partnerStores[0].done).toBe(true);
    });

    it('`created` e de QUALQUER fechamento em aberto, nao so do mais velho nem do mais novo', async () => {
      // O mais novo criou sem devolver id; o mais velho so achou sobreposicao.
      const novoCriou = montar({
        adapter: adapterDeReligar([]),
        isActive: false,
        historico: [
          fechou({ publicId: 'pub-a', interruptionId: null, created: true }),
          fechou({ publicId: 'pub-a', interruptionId: null, created: false }),
        ],
      });
      // O inverso: o mais velho criou sem id, e repetir deu sobreposicao.
      const velhoCriou = montar({
        adapter: adapterDeReligar([]),
        isActive: false,
        historico: [
          fechou({ publicId: 'pub-a', interruptionId: null, created: false }),
          fechou({ publicId: 'pub-a', interruptionId: null, created: true }),
        ],
      });

      for (const h of [novoCriou, velhoCriou]) {
        const { partnerStores } = await h.service.reopenPartnerStores(
          DONO,
          'brand-1',
        );
        expect(partnerStores[0]).toEqual(
          expect.objectContaining({
            publicId: 'pub-a',
            done: false,
            error: 'nenhuma pausa nossa encontrada; confira em Integrações',
          }),
        );
      }
    });

    it('religar que FALHOU naquela loja nao encerra a busca dela', async () => {
      const adapter = adapterDeReligar([]);
      const h = montar({
        adapter,
        isActive: false,
        historico: [
          religou({ publicId: 'pub-a', done: false }),
          fechou({ publicId: 'pub-a', interruptionId: 'abc', created: true }),
        ],
      });

      await h.service.reopenPartnerStores(DONO, 'brand-1');

      expect(removidasNaLoja(adapter, 'conn-a')).toEqual(['abc']);
    });

    it('fica com o id nao nulo MAIS RECENTE; os antigos saem pela descricao', async () => {
      const adapter = adapterDeReligar([]);
      const h = montar({
        adapter,
        isActive: false,
        historico: [
          fechou({ publicId: 'pub-a', interruptionId: 'novo', created: true }),
          fechou({ publicId: 'pub-a', interruptionId: 'velho', created: true }),
        ],
      });

      await h.service.reopenPartnerStores(DONO, 'brand-1');

      expect(removidasNaLoja(adapter, 'conn-a')).toEqual(['novo']);
    });

    it('cada loja tem a sua historia: religar feito numa nao encerra a da outra', async () => {
      const adapter = adapterDeReligar([]);
      const h = montar({
        adapter,
        isActive: false,
        historico: [
          religou(
            { publicId: 'pub-a', done: true },
            { publicId: 'pub-b', done: false },
          ),
          fechou(
            { publicId: 'pub-a', interruptionId: 'id-a', created: true },
            { publicId: 'pub-b', interruptionId: 'id-b', created: true },
          ),
        ],
      });

      await h.service.reopenPartnerStores(DONO, 'brand-1');

      expect(removidasNaLoja(adapter, 'conn-a')).toEqual([]);
      expect(removidasNaLoja(adapter, 'conn-b')).toEqual(['id-b']);
    });

    it('fechamento antes de um religar feito nao ressuscita depois de um fechamento novo', async () => {
      const adapter = adapterDeReligar([]);
      const h = montar({
        adapter,
        isActive: false,
        historico: [
          fechou({ publicId: 'pub-a', interruptionId: null, created: false }),
          religou({ publicId: 'pub-a', done: true }),
          fechou({
            publicId: 'pub-a',
            interruptionId: 'antigo',
            created: true,
          }),
        ],
      });

      const { partnerStores } = await h.service.reopenPartnerStores(
        DONO,
        'brand-1',
      );

      // 'antigo' ja saiu no religar do meio; so vale o que veio depois dele.
      expect(removidasNaLoja(adapter, 'conn-a')).toEqual([]);
      expect(partnerStores[0].done).toBe(true);
    });
  });
});

describe('pausar esta marca ("volto em 40 min")', () => {
  it('grava a pausa da loja publica da marca e pausa o iFood dela pelos mesmos minutos, com o motivo', async () => {
    const createInterruption = jest.fn(() => Promise.resolve({ id: 'int-1' }));
    const h = montar({ adapter: { createInterruption }, estadoFixo: true });
    const antes = Date.now();
    const result = await h.service.pauseBrand(DONO, 'brand-1', {
      minutes: 40,
      reason: 'lotados',
    });
    expect(h.gravacoes[0]).toMatchObject({ publicPauseReason: 'lotados' });
    const until = (h.gravacoes[0].publicPausedUntil as Date).getTime();
    expect(until - antes).toBeGreaterThanOrEqual(40 * 60_000 - 1_000);
    expect(until - antes).toBeLessThanOrEqual(40 * 60_000 + 5_000);
    expect(createInterruption).toHaveBeenCalledTimes(2);
    const [, pedido] = createInterruption.mock.calls[0] as unknown as [
      AdapterContext,
      PauseInput,
    ];
    expect(pedido.description).toBe('Pausa pelo MaWall: lotados');
    expect(Date.parse(pedido.end) - Date.parse(pedido.start)).toBe(40 * 60_000);
    expect(result.pausedUntil).not.toBeNull();
    expect(result.partnerStores.map((store) => store.done)).toEqual([
      true,
      true,
    ]);
    expect(h.trilhas.map((row) => row.action)).toEqual([
      'storefront.brand_paused',
      CLOSED,
    ]);
    expect(h.trilhas[1]).toMatchObject({
      entity: 'Brand',
      entityId: 'brand-1',
    });
  });

  it('0 minutos reabre: limpa a pausa da marca e remove so as pausas "Pausa pelo MaWall" do parceiro', async () => {
    const agora = Date.now();
    const adapter = adapterDeReligar([
      pausa(
        'nossa',
        'Pausa pelo MaWall: lotados',
        agora - 60_000,
        agora + 3_600_000,
      ),
      pausa(
        'desligar',
        BRAND_OFF_INTERRUPTION_DESCRIPTION,
        agora - 60_000,
        agora + 3_600_000,
      ),
      pausa('do-dono', 'Feriado', agora - 60_000, agora + 7_200_000),
    ]);
    const h = montar({ adapter, estadoFixo: true });
    const result = await h.service.pauseBrand(DONO, 'brand-1', { minutes: 0 });
    expect(h.gravacoes[0]).toEqual({
      publicPausedUntil: null,
      publicPauseReason: null,
    });
    expect(removidasNaLoja(adapter, 'conn-a')).toEqual(['nossa']);
    expect(result.pausedUntil).toBeNull();
    expect(result.partnerStores[0]).toMatchObject({
      done: true,
      pausedByOther: true,
      until: new Date(agora + 7_200_000).toISOString(),
    });
    expect(h.trilhas.map((row) => row.action)).toEqual([
      'storefront.brand_resumed',
      REOPENED,
    ]);
  });

  it('so o parceiro, ou so a loja publica, quando o dono pede', async () => {
    const createInterruption = jest.fn(() => Promise.resolve({ id: 'int-1' }));
    const h = montar({ adapter: { createInterruption }, estadoFixo: true });
    await h.service.pauseBrand(DONO, 'brand-1', {
      minutes: 15,
      partner: false,
    });
    expect(createInterruption).not.toHaveBeenCalled();
    expect(h.gravacoes).toHaveLength(1);
    await h.service.pauseBrand(DONO, 'brand-1', {
      minutes: 15,
      publicStore: false,
    });
    expect(h.gravacoes).toHaveLength(1);
    expect(createInterruption).toHaveBeenCalledTimes(2);
  });

  it('a rota e um comando de dominio (parceiro fora do recibo), com a autoridade da pausa da loja', () => {
    expect(politica('pause')).toMatchObject({
      scope: 'storefront-brand.pause',
      execution: 'domain',
    });
  });
});

describe('cada especie de pausa tem o proprio historico', () => {
  const BASE_DESLIGAR = BRAND_OFF_INTERRUPTION_DESCRIPTION;

  it('reabrir a pausa explicita nao remove, pelo id gravado, a pausa de marca desligada', async () => {
    // Historico: um fechamento de "desligar a marca" (sem descricao, registro
    // antigo) com o id X gravado. A lista do parceiro ainda nao mostra X.
    const adapter = adapterDeReligar([]);
    const h = montar({
      adapter,
      estadoFixo: true,
      historico: [
        fechou({ publicId: 'pub-a', interruptionId: 'X', created: true }),
      ],
    });
    const result = await h.service.pauseBrand(DONO, 'brand-1', { minutes: 0 });
    expect(removidasNaLoja(adapter, 'conn-a')).toEqual([]);
    // Nenhuma pausa nossa (da especie explicita) foi achada: a linha diz isso em
    // vez de "reaberta", e X continua la.
    expect(result.partnerStores[0]).toMatchObject({ done: true });
    expect(h.trilhas.map((row) => row.action)).toEqual([
      'storefront.brand_resumed',
      REOPENED,
    ]);
  });

  it('religar a marca nao remove, pelo id gravado, a pausa explicita ("volto em 40 min")', async () => {
    const adapter = adapterDeReligar([]);
    const h = montar({
      adapter,
      isActive: true,
      estadoFixo: true,
      historico: [
        {
          action: CLOSED,
          after: {
            description: 'Pausa pelo MaWall: lotados',
            stores: [
              {
                publicId: 'pub-a',
                done: true,
                interruptionId: 'Y',
                created: true,
              },
            ],
          },
        } as unknown as AuditEntry,
      ],
    });
    await h.service.reopenPartnerStores(DONO, 'brand-1');
    expect(removidasNaLoja(adapter, 'conn-a')).toEqual([]);
  });

  it('o id gravado so e removido quando a especie bate', async () => {
    const adapter = adapterDeReligar([]);
    const h = montar({
      adapter,
      estadoFixo: true,
      historico: [
        {
          action: CLOSED,
          after: {
            description: 'Pausa pelo MaWall: lotados',
            stores: [
              {
                publicId: 'pub-a',
                done: true,
                interruptionId: 'Y',
                created: true,
              },
            ],
          },
        } as unknown as AuditEntry,
        fechou({ publicId: 'pub-a', interruptionId: 'X', created: true }),
      ],
    });
    await h.service.pauseBrand(DONO, 'brand-1', { minutes: 0 });
    expect(removidasNaLoja(adapter, 'conn-a')).toEqual(['Y']);
    expect(BASE_DESLIGAR).toBe('Marca desligada no MaWall');
  });

  it('marca desligada nao pausa nem reabre por aqui: 409 BRAND_OFFLINE', async () => {
    const createInterruption = jest.fn(() => Promise.resolve({ id: 'int-1' }));
    const h = montar({
      adapter: { createInterruption },
      isActive: false,
      estadoFixo: true,
    });
    await expect(
      h.service.pauseBrand(DONO, 'brand-1', { minutes: 30 }),
    ).rejects.toMatchObject({ response: { code: 'BRAND_OFFLINE' } });
    expect(createInterruption).not.toHaveBeenCalled();
    expect(h.gravacoes).toHaveLength(0);
  });
});

describe('o cache da central e limpo a cada comando no parceiro', () => {
  it('pausar e reabrir a marca esquecem o status e as pausas da conexao, mesmo quando o comando falha', async () => {
    const createInterruption = jest.fn(() => Promise.resolve({ id: 'int-1' }));
    const h = montar({ adapter: { createInterruption }, estadoFixo: true });
    await h.service.pauseBrand(DONO, 'brand-1', { minutes: 30 });
    expect(h.merchant.forget).toHaveBeenCalledWith('tenant-1', 'conn-a');
    h.merchant.forget.mockClear();
    const adapter = adapterDeReligar([]);
    const r = montar({ adapter, estadoFixo: true });
    await r.service.pauseBrand(DONO, 'brand-1', { minutes: 0 });
    expect(r.merchant.forget).toHaveBeenCalledWith('tenant-1', 'conn-a');
    // Comando que falha no parceiro: o estado la pode ter mudado mesmo assim.
    const f = montar({
      adapter: {
        createInterruption: jest.fn(() =>
          Promise.reject(new Error('fora do ar')),
        ),
      },
      estadoFixo: true,
    });
    await f.service.pauseBrand(DONO, 'brand-1', { minutes: 30 });
    expect(f.merchant.forget).toHaveBeenCalledWith('tenant-1', 'conn-a');
  });
});
