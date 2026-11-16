import { BadRequestException, ConflictException } from '@nestjs/common';
import { AUTHORITY_REASONS } from './integration-authority';
import {
  assertAuthorityCoherent,
  AUTHORITY_POLICY_ENTITY_TYPE,
  IntegrationAuthorityPolicyService,
} from './integration-authority-policy.service';

type AnyRecord = Record<string, any>;

const USER = {
  sub: 'user-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  email: 'dono@loja.test',
} as AnyRecord;

const CONNECTION = {
  id: 'conn-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  publicId: 'pub-1',
  provider: 'ifood',
};

const STORED = {
  id: 'policy-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  connectionId: 'conn-1',
  entityType: AUTHORITY_POLICY_ENTITY_TYPE,
  authorityMode: 'RESTAURANT_OS_SOR',
  ownsOrderLifecycle: true,
  ownsStockEffects: true,
  ownsKitchenTickets: true,
  ownsBilling: false,
  ownsFiscal: false,
  reason: 'PDV externo saiu; o Restaurant OS assumiu a venda do canal.',
  decidedBy: 'user-9',
  decidedAt: new Date('2026-07-30T12:00:00.000Z'),
  createdAt: new Date('2026-07-30T12:00:00.000Z'),
  updatedAt: new Date('2026-07-30T12:00:00.000Z'),
};

function buildHarness(
  options: {
    current?: AnyRecord | null;
    userName?: string | null;
    environment?: Record<string, unknown>;
    provider?: string;
  } = {},
) {
  const audits: AnyRecord[] = [];
  const updates: AnyRecord[] = [];
  const creates: AnyRecord[] = [];
  const locks: string[] = [];
  const current = options.current === undefined ? null : options.current;

  const tx: AnyRecord = {
    $queryRaw: jest.fn(async (sql: AnyRecord) => {
      locks.push(JSON.stringify(sql?.values ?? []));
      return [{ locked: true }];
    }),
    integrationAuthorityPolicy: {
      findUnique: jest.fn(async () => current),
      update: jest.fn(async ({ where, data }: AnyRecord) => {
        updates.push({ where, data });
        return {
          ...STORED,
          ...data,
          updatedAt: new Date('2026-08-01T09:00:00.000Z'),
        };
      }),
      create: jest.fn(async ({ data }: AnyRecord) => {
        creates.push(data);
        return {
          ...data,
          id: 'policy-new',
          createdAt: new Date('2026-08-01T09:00:00.000Z'),
          updatedAt: new Date('2026-08-01T09:00:00.000Z'),
        };
      }),
    },
  };

  const prisma: AnyRecord = {
    integrationAuthorityPolicy: { findUnique: jest.fn(async () => current) },
    user: {
      findFirst: jest.fn(async () =>
        options.userName === undefined
          ? { name: 'Ana Gerente' }
          : options.userName === null
            ? null
            : { name: options.userName },
      ),
    },
    $transaction: jest.fn(async (fn: (client: AnyRecord) => Promise<unknown>) =>
      fn(tx),
    ),
  };

  const connections: AnyRecord = {
    findScoped: jest.fn().mockResolvedValue({
      ...CONNECTION,
      provider: options.provider ?? CONNECTION.provider,
    }),
  };
  const audit: AnyRecord = {
    create: jest.fn(async (input: AnyRecord) => {
      audits.push(input);
      return input;
    }),
  };

  const service = new IntegrationAuthorityPolicyService(
    prisma as never,
    connections as never,
    audit as never,
    options.environment
      ? ({ get: (key: string) => options.environment?.[key] } as never)
      : undefined,
  );
  return {
    service,
    prisma,
    tx,
    connections,
    audit,
    audits,
    updates,
    creates,
    locks,
  };
}

/**
 * A matriz de autoridade decide se o pedido do marketplace vira venda de
 * verdade aqui: se materializa, se baixa estoque, se abre comanda, se emite
 * nota. Ate agora ela so se configurava por SQL — nenhum create/update/upsert
 * existia no codigo — e por isso instalacao nova espelhava para sempre.
 *
 * Estes testes cobrem, nesta ordem de importancia:
 *  1. o DEFAULT aparece como default (a ausencia de linha e o estado mais
 *     comum e o mais caro de confundir com uma escolha);
 *  2. combinacao incoerente e RECUSADA na gravacao, nao aceita para ser negada
 *     depois em silencio;
 *  3. campo ausente do corpo nao apaga nada sem intencao explicita;
 *  4. toda mudanca deixa trilha com o antes e o depois.
 */
describe('IntegrationAuthorityPolicyService.find', () => {
  it('keeps the management-only production authority route scoped to iFood', async () => {
    const environment = {
      NODE_ENV: 'production',
      IFOOD_MANAGEMENT_ENABLED: true,
      IFOOD_ORDERS_ENABLED: false,
      INTEGRATION_WRITES_ENABLED: false,
    };
    const blocked = buildHarness({ environment, provider: 'other-provider' });
    const blockedPrisma = blocked.prisma as {
      integrationAuthorityPolicy: { findUnique: jest.Mock };
      $transaction: jest.Mock;
    };
    await expect(
      blocked.service.find(USER as never, 'pub-1'),
    ).rejects.toMatchObject({
      status: 404,
    });
    await expect(
      blocked.service.save(USER as never, 'pub-1', {
        reason: 'Trying to change an unrelated provider',
        authorityMode: 'ASSISTED_WRITE',
      }),
    ).rejects.toMatchObject({ status: 404 });
    expect(
      blockedPrisma.integrationAuthorityPolicy.findUnique,
    ).not.toHaveBeenCalled();
    expect(blockedPrisma.$transaction).not.toHaveBeenCalled();

    const allowed = buildHarness({ environment });
    const allowedConnections = allowed.connections as { findScoped: jest.Mock };
    await expect(
      allowed.service.find(USER as never, 'pub-1'),
    ).resolves.toMatchObject({
      isDefault: true,
    });
    expect(allowedConnections.findScoped).toHaveBeenCalledWith(
      'tenant-1',
      'branch-1',
      'pub-1',
    );
  });
  it('devolve o DEFAULT marcado como default quando ninguem decidiu', async () => {
    const h = buildHarness({ current: null });

    const view = await h.service.find(USER as never, 'pub-1');

    expect(view.isDefault).toBe(true);
    expect(view.authorityMode).toBe('CONTROL_PLANE_READ');
    expect(view.ownsOrderLifecycle).toBe(false);
    expect(view.ownsStockEffects).toBe(false);
    expect(view.ownsKitchenTickets).toBe(false);
    expect(view.ownsBilling).toBe(false);
    expect(view.ownsFiscal).toBe(false);
    // Sem linha nao ha justificativa nem autor: inventar um faria a tela
    // afirmar que alguem escolheu espelhar.
    expect(view.reason).toBeNull();
    expect(view.decidedBy).toBeNull();
    expect(view.decidedByName).toBeNull();
    expect(view.decidedAt).toBeNull();
    expect(view.updatedAt).toBeNull();
    // E o motivo da decisao e o de "ninguem configurou", nao o de "decidiram
    // espelhar" — a tela consegue distinguir omissao de escolha.
    expect(view.effects.decisionReason).toBe(AUTHORITY_REASONS.UNCONFIGURED);
  });

  it('nao vai atras do nome de quem decidiu quando nao ha decisao', async () => {
    const h = buildHarness({ current: null });
    await h.service.find(USER as never, 'pub-1');
    expect(h.prisma.user.findFirst).not.toHaveBeenCalled();
  });

  it('devolve a linha gravada com o autor, e nao como default', async () => {
    const h = buildHarness({ current: STORED });

    const view = await h.service.find(USER as never, 'pub-1');

    expect(view.isDefault).toBe(false);
    expect(view.authorityMode).toBe('RESTAURANT_OS_SOR');
    expect(view.ownsStockEffects).toBe(true);
    expect(view.decidedBy).toBe('user-9');
    expect(view.decidedByName).toBe('Ana Gerente');
    expect(view.updatedAt).toBe('2026-07-30T12:00:00.000Z');
  });

  it('a leitura da politica e escopada ao tenant', async () => {
    const h = buildHarness({ current: STORED });
    await h.service.find(USER as never, 'pub-1');
    expect(
      h.prisma.integrationAuthorityPolicy.findUnique.mock.calls[0][0].where
        .tenantId,
    ).toBe('tenant-1');
    expect(h.connections.findScoped).toHaveBeenCalledWith(
      'tenant-1',
      'branch-1',
      'pub-1',
    );
  });

  /**
   * O painel precisa dizer o que a configuracao PRODUZ, nao so repetir os
   * interruptores — e tem que dizer usando a mesma funcao do processamento.
   * Um resumo calculado por conta propria na tela mentiria no primeiro caso
   * torto (flags ligados com o modo ainda em leitura, por exemplo).
   */
  it('os efeitos vem da mesma resolveAuthority do runtime', async () => {
    const h = buildHarness({
      current: {
        ...STORED,
        authorityMode: 'CONTROL_PLANE_READ',
        ownsOrderLifecycle: true,
        ownsStockEffects: true,
      },
    });

    const view = await h.service.find(USER as never, 'pub-1');

    // Flags ligados, modo em leitura: nada acontece — e a tela mostra isso.
    expect(view.ownsOrderLifecycle).toBe(true);
    expect(view.effects.mayMaterializeOrder).toBe(false);
    expect(view.effects.mayApplyStockEffects).toBe(false);
    expect(view.effects.mayCommandProvider).toBe(false);
    expect(view.effects.mayMirror).toBe(true);
    expect(view.effects.decisionReason).toBe(AUTHORITY_REASONS.CONTROL_PLANE);
  });

  it('usuario removido nao apaga a decisao dele', async () => {
    const h = buildHarness({ current: STORED, userName: null });
    const view = await h.service.find(USER as never, 'pub-1');
    expect(view.decidedBy).toBe('user-9');
    expect(view.decidedByName).toBeNull();
  });

  it('sem filial ativa nao existe conexao a configurar', async () => {
    const h = buildHarness();
    await expect(
      h.service.find({ ...USER, branchId: null } as never, 'pub-1'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('IntegrationAuthorityPolicyService.save', () => {
  const grantAll = {
    authorityMode: 'RESTAURANT_OS_SOR' as never,
    ownsOrderLifecycle: true,
    ownsStockEffects: true,
    ownsKitchenTickets: true,
    ownsBilling: true,
    ownsFiscal: true,
    reason: 'Assumimos a venda do iFood no Restaurant OS.',
  };

  it('cria a linha quando nao havia nenhuma, com autor e data', async () => {
    const h = buildHarness({ current: null });

    const view = await h.service.save(USER as never, 'pub-1', grantAll);

    expect(h.creates).toHaveLength(1);
    expect(h.creates[0]).toMatchObject({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      connectionId: 'conn-1',
      entityType: AUTHORITY_POLICY_ENTITY_TYPE,
      authorityMode: 'RESTAURANT_OS_SOR',
      ownsOrderLifecycle: true,
      ownsStockEffects: true,
      decidedBy: 'user-1',
    });
    expect(h.creates[0].decidedAt).toBeInstanceOf(Date);
    expect(view.isDefault).toBe(false);
    expect(view.effects.mayApplyStockEffects).toBe(true);
    expect(view.effects.decisionReason).toBe(AUTHORITY_REASONS.SOR);
  });

  it('recusa a venda da 99Food sem a chave do ambiente, e nao grava nada', async () => {
    const semFiscal = { ...grantAll, ownsFiscal: false };
    for (const environment of [
      undefined,
      { NINETYNINE_FOOD_ORDER_SALE_ENABLED: 'false' },
    ]) {
      const h = buildHarness({
        current: null,
        provider: 'ninetynine-food',
        environment,
      });
      await expect(
        h.service.save(USER as never, 'pub-1', semFiscal),
      ).rejects.toMatchObject({
        response: { code: 'NINETYNINE_FOOD_ORDER_SALE_UNAVAILABLE' },
      });
      expect(h.creates).toHaveLength(0);
      expect(h.updates).toHaveLength(0);
      expect(h.audits).toHaveLength(0);
    }
  });

  it('em producao a venda da 99Food fica fechada mesmo com a chave ligada', async () => {
    // Duas paredes, e qualquer uma basta: sem a chave de producao da 99Food
    // a rota da matriz so abre em producao para o iFood (404), e a propria
    // trava da 99Food recusa.
    for (const extra of [{}, { INTEGRATION_WRITES_ENABLED: 'true' }]) {
      const h = buildHarness({
        current: null,
        provider: 'ninetynine-food',
        environment: {
          NINETYNINE_FOOD_ORDER_SALE_ENABLED: 'true',
          NODE_ENV: 'production',
          ...extra,
        },
      });
      await expect(
        h.service.save(USER as never, 'pub-1', {
          ...grantAll,
          ownsFiscal: false,
        }),
      ).rejects.toBeDefined();
      expect(h.creates).toHaveLength(0);
      expect(h.updates).toHaveLength(0);
    }
  });

  it('aceita a venda da 99Food com a chave ligada fora de producao', async () => {
    const h = buildHarness({
      current: null,
      provider: 'ninetynine-food',
      environment: {
        NINETYNINE_FOOD_ORDER_SALE_ENABLED: 'true',
        NODE_ENV: 'development',
      },
    });
    await h.service.save(USER as never, 'pub-1', {
      ...grantAll,
      ownsFiscal: false,
    });
    expect(h.creates).toHaveLength(1);
    expect(h.creates[0]).toMatchObject({
      authorityMode: 'RESTAURANT_OS_SOR',
      ownsOrderLifecycle: true,
      ownsFiscal: false,
    });
  });

  it('nunca aceita fiscal para a 99Food, nem com a venda ligada', async () => {
    const h = buildHarness({
      current: null,
      provider: 'ninetynine-food',
      environment: {
        NINETYNINE_FOOD_ORDER_SALE_ENABLED: 'true',
        NODE_ENV: 'development',
      },
    });
    await expect(
      h.service.save(USER as never, 'pub-1', grantAll),
    ).rejects.toMatchObject({
      response: { code: 'NINETYNINE_FOOD_FISCAL_UNAVAILABLE' },
    });
    expect(h.creates).toHaveLength(0);
  });

  it('a chave da 99Food nao muda nada para o iFood', async () => {
    for (const environment of [
      undefined,
      { NINETYNINE_FOOD_ORDER_SALE_ENABLED: 'true', NODE_ENV: 'development' },
    ]) {
      const h = buildHarness({ current: null, environment });
      await h.service.save(USER as never, 'pub-1', grantAll);
      expect(h.creates).toHaveLength(1);
      expect(h.creates[0]).toMatchObject({
        authorityMode: 'RESTAURANT_OS_SOR',
        ownsFiscal: true,
      });
    }
  });

  it('a 99Food aceita espelho e comando assistido', async () => {
    for (const authorityMode of ['CONTROL_PLANE_READ', 'ASSISTED_WRITE']) {
      const h = buildHarness({ current: null, provider: 'ninetynine-food' });
      await h.service.save(USER as never, 'pub-1', {
        authorityMode: authorityMode as never,
        reason: 'Homologacao da 99Food: ainda sem venda local.',
      });
      expect(h.creates).toHaveLength(1);
      expect(h.creates[0].authorityMode).toBe(authorityMode);
    }
  });

  it('atualiza a linha existente escopada por tenant', async () => {
    const h = buildHarness({ current: STORED });

    await h.service.save(USER as never, 'pub-1', {
      ...grantAll,
      reason: 'Passamos a emitir a nota tambem pelo canal.',
    });

    expect(h.updates).toHaveLength(1);
    expect(h.updates[0].where).toEqual({
      id: 'policy-1',
      tenantId: 'tenant-1',
    });
    expect(h.updates[0].data.ownsFiscal).toBe(true);
    expect(h.updates[0].data.decidedBy).toBe('user-1');
  });

  /**
   * O requisito central: combinacao incoerente e RECUSADA, com o porque. Uma
   * linha aceita aqui e negada depois por `resolveAuthority` seria o pior dos
   * dois mundos — a tela mostra "baixar estoque" ligado, o inventario nunca
   * mexe, e nao ha erro em lugar nenhum para investigar.
   */
  it('recusa efeito de estoque sem posse do ciclo do pedido, e explica', async () => {
    const h = buildHarness({ current: null });

    const failure = await h.service
      .save(USER as never, 'pub-1', {
        authorityMode: 'RESTAURANT_OS_SOR',
        ownsOrderLifecycle: false,
        ownsStockEffects: true,
        reason: 'Quero apenas a baixa de estoque do iFood.',
      })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(BadRequestException);
    const body = (failure as BadRequestException).getResponse() as AnyRecord;
    expect(body.code).toBe('INTEGRATION_AUTHORITY_INCOHERENT');
    expect(body.fields).toEqual(['ownsStockEffects']);
    expect(body.message).toMatch(/estoque/i);
    // E NADA foi gravado: recusar e escrever "so um pouquinho" seria pior.
    expect(h.creates).toHaveLength(0);
    expect(h.updates).toHaveLength(0);
    expect(h.audits).toHaveLength(0);
  });

  it('cita TODOS os campos incoerentes, nao so o primeiro', async () => {
    const h = buildHarness({ current: null });

    const failure = await h.service
      .save(USER as never, 'pub-1', {
        authorityMode: 'RESTAURANT_OS_SOR',
        ownsOrderLifecycle: false,
        ownsStockEffects: true,
        ownsKitchenTickets: true,
        ownsBilling: true,
        ownsFiscal: true,
        reason: 'Ligando tudo de uma vez para ver o que acontece.',
      })
      .catch((error: unknown) => error);

    const body = (failure as BadRequestException).getResponse() as AnyRecord;
    expect(body.fields).toEqual([
      'ownsStockEffects',
      'ownsKitchenTickets',
      'ownsBilling',
      'ownsFiscal',
    ]);
  });

  /**
   * `resolveAuthority` so olha os flags sob RESTAURANT_OS_SOR — entao uma
   * linha incoerente gravada em modo espelho fica DORMENTE ate alguem promover
   * o modo, e ai o efeito e negado sem que ninguem tenha tocado nos flags.
   * Recusar na gravacao, em qualquer modo, e o que impede a bomba-relogio.
   */
  it('recusa a incoerencia tambem em modo espelho', async () => {
    const h = buildHarness({ current: null });

    await expect(
      h.service.save(USER as never, 'pub-1', {
        authorityMode: 'CONTROL_PLANE_READ',
        ownsOrderLifecycle: false,
        ownsFiscal: true,
        reason: 'Deixando preparado para quando virarmos a chave.',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(h.creates).toHaveLength(0);
  });

  it('a incoerencia tambem e barrada quando nasce da MESCLAGEM', async () => {
    // O corpo, sozinho, e inocente: desliga o ciclo do pedido e nao fala de
    // estoque. E o valor MANTIDO da linha atual que fica orfao. Validar so o
    // corpo deixaria passar exatamente este caso.
    const h = buildHarness({ current: STORED });

    const failure = await h.service
      .save(USER as never, 'pub-1', {
        ownsOrderLifecycle: false,
        reason: 'O PDV externo voltou a ser o dono do pedido.',
      })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(BadRequestException);
    const body = (failure as BadRequestException).getResponse() as AnyRecord;
    expect(body.fields).toEqual(['ownsStockEffects', 'ownsKitchenTickets']);
  });

  it('campo ausente do corpo e MANTIDO, nunca zerado por omissao', async () => {
    const h = buildHarness({ current: STORED });

    await h.service.save(USER as never, 'pub-1', {
      ownsFiscal: true,
      reason: 'Passamos a emitir a nota do canal por aqui.',
    });

    // Um PUT com um campo so nao pode revogar a materializacao de pedido nem
    // a baixa de estoque de uma loja que esta vendendo agora.
    expect(h.updates[0].data).toMatchObject({
      authorityMode: 'RESTAURANT_OS_SOR',
      ownsOrderLifecycle: true,
      ownsStockEffects: true,
      ownsKitchenTickets: true,
      ownsBilling: false,
      ownsFiscal: true,
    });
  });

  it('`omitted: reset` e a intencao explicita de voltar tudo ao padrao', async () => {
    const h = buildHarness({ current: STORED });

    await h.service.save(USER as never, 'pub-1', {
      omitted: 'reset',
      reason: 'Voltando esta conexao para o modo espelho.',
    });

    expect(h.updates[0].data).toMatchObject({
      authorityMode: 'CONTROL_PLANE_READ',
      ownsOrderLifecycle: false,
      ownsStockEffects: false,
      ownsKitchenTickets: false,
      ownsBilling: false,
      ownsFiscal: false,
    });
  });

  it('`omitted: reset` continua honrando o que VEIO no corpo', async () => {
    const h = buildHarness({ current: STORED });

    await h.service.save(USER as never, 'pub-1', {
      omitted: 'reset',
      authorityMode: 'ASSISTED_WRITE',
      reason: 'Operamos o iFood daqui, mas quem fatura e o PDV.',
    });

    expect(h.updates[0].data).toMatchObject({
      authorityMode: 'ASSISTED_WRITE',
      ownsOrderLifecycle: false,
      ownsStockEffects: false,
    });
  });

  it('exige motivo de verdade — a matriz e decisao revisavel', async () => {
    const h = buildHarness({ current: null });

    for (const reason of ['', '   ', 'oi']) {
      const failure = await h.service
        .save(USER as never, 'pub-1', { ...grantAll, reason })
        .catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(BadRequestException);
      expect(
        ((failure as BadRequestException).getResponse() as AnyRecord).code,
      ).toBe('INTEGRATION_AUTHORITY_REASON_REQUIRED');
    }
    expect(h.creates).toHaveLength(0);
    // A conexao nem chega a ser lida: motivo invalido morre na porta.
    expect(h.connections.findScoped).not.toHaveBeenCalled();
  });

  it('grava o motivo sem espaco sobrando nas pontas', async () => {
    const h = buildHarness({ current: null });
    await h.service.save(USER as never, 'pub-1', {
      ...grantAll,
      reason: '   Assumimos a venda do iFood.   ',
    });
    expect(h.creates[0].reason).toBe('Assumimos a venda do iFood.');
  });

  it('recusa gravar por cima de uma decisao que mudou desde a leitura', async () => {
    const h = buildHarness({ current: STORED });

    const failure = await h.service
      .save(USER as never, 'pub-1', {
        ...grantAll,
        expectedUpdatedAt: '2026-07-01T00:00:00.000Z',
      })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ConflictException);
    expect(
      ((failure as ConflictException).getResponse() as AnyRecord).code,
    ).toBe('INTEGRATION_AUTHORITY_STALE');
    expect(h.updates).toHaveLength(0);
  });

  it('`expectedUpdatedAt: null` afirma "li o default" e cai se ja ha linha', async () => {
    const h = buildHarness({ current: STORED });
    await expect(
      h.service.save(USER as never, 'pub-1', {
        ...grantAll,
        expectedUpdatedAt: null,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('aceita quando a versao lida bate com a gravada', async () => {
    const h = buildHarness({ current: STORED });
    await h.service.save(USER as never, 'pub-1', {
      ...grantAll,
      expectedUpdatedAt: '2026-07-30T12:00:00.000Z',
    });
    expect(h.updates).toHaveLength(1);
  });

  it('sem `expectedUpdatedAt` a checagem de versao nao acontece', async () => {
    const h = buildHarness({ current: STORED });
    await h.service.save(USER as never, 'pub-1', grantAll);
    expect(h.updates).toHaveLength(1);
  });

  it('trava a politica antes de ler o estado que vai mesclar', async () => {
    // Sem o lock, duas abas salvando juntas fazem leitura-modificacao-escrita
    // sobre o mesmo "atual" e a segunda mescla sobre um passado.
    const h = buildHarness({ current: STORED });
    await h.service.save(USER as never, 'pub-1', grantAll);
    expect(h.tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(h.locks[0]).toContain('integration-authority:conn-1:ORDER');
    expect(h.tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      h.tx.integrationAuthorityPolicy.findUnique.mock.invocationCallOrder[0],
    );
  });

  it('audita quem, quando, de que para que', async () => {
    const h = buildHarness({ current: STORED });

    await h.service.save(USER as never, 'pub-1', {
      ownsBilling: true,
      reason: 'A conta do canal passa a ser lancada no nosso caixa.',
    });

    expect(h.audits).toHaveLength(1);
    const entry = h.audits[0];
    expect(entry.action).toBe('integration_authority.updated');
    expect(entry.entity).toBe('IntegrationAuthorityPolicy');
    expect(entry.tenantId).toBe('tenant-1');
    expect(entry.branchId).toBe('branch-1');
    expect(entry.userId).toBe('user-1');
    expect(entry.before).toMatchObject({
      isDefault: false,
      ownsBilling: false,
      reason: STORED.reason,
    });
    expect(entry.after).toMatchObject({ isDefault: false, ownsBilling: true });
    expect(entry.metadata).toMatchObject({
      publicId: 'pub-1',
      provider: 'ifood',
      entityType: AUTHORITY_POLICY_ENTITY_TYPE,
      omitted: 'keep',
      wasDefault: false,
      decisionReason: AUTHORITY_REASONS.SOR,
    });
  });

  /**
   * A primeira mudanca de todas e a mais importante da trilha: e ela que
   * documenta que a conexao vinha espelhando POR OMISSAO. Um `before` vazio
   * faria a auditoria comecar do nada.
   */
  it('o "antes" da primeira decisao e o default, marcado como default', async () => {
    const h = buildHarness({ current: null });

    await h.service.save(USER as never, 'pub-1', grantAll);

    expect(h.audits[0].before).toEqual({
      isDefault: true,
      authorityMode: 'CONTROL_PLANE_READ',
      ownsOrderLifecycle: false,
      ownsStockEffects: false,
      ownsKitchenTickets: false,
      ownsBilling: false,
      ownsFiscal: false,
      reason: null,
      decidedBy: null,
    });
    expect(h.audits[0].metadata.wasDefault).toBe(true);
  });
});

/**
 * H-3 (16/11/2026): em producao a conexao da 99Food nascia DRAFT e a matriz
 * "A venda e nossa" respondia 404 — a porta da rota so abria para o iFood.
 * Sem a matriz a 99Food so espelhava o cardapio: nem pedido, nem comanda.
 *
 * A chave de producao da 99Food (`NINETYNINE_FOOD_PRODUCTION_ENABLED`) abre a
 * porta da ROTA so para ela. A venda continua pedindo a chave de venda, a nota
 * continua recusada, e o iFood nao passa por aqui.
 */
describe('99Food em producao: a rota da matriz "A venda e nossa"', () => {
  const PRODUCAO = {
    NODE_ENV: 'production',
    INTEGRATION_WRITES_ENABLED: 'false',
    NINETYNINE_FOOD_ORDER_SALE_ENABLED: 'true',
  };
  const ABERTA = { ...PRODUCAO, NINETYNINE_FOOD_PRODUCTION_ENABLED: 'true' };
  const vendaNossa = {
    authorityMode: 'RESTAURANT_OS_SOR' as never,
    ownsOrderLifecycle: true,
    ownsStockEffects: true,
    ownsKitchenTickets: true,
    ownsBilling: true,
    ownsFiscal: false,
    reason: 'A venda da 99Food e nossa: pedido, comanda, estoque e conta.',
  };
  const tracked = (h: ReturnType<typeof buildHarness>) =>
    h.prisma as {
      integrationAuthorityPolicy: { findUnique: jest.Mock };
      $transaction: jest.Mock;
    };

  it('com a chave de producao da 99Food, le e grava "A venda e nossa"', async () => {
    const h = buildHarness({
      current: null,
      provider: 'ninetynine-food',
      environment: ABERTA,
    });

    await expect(h.service.find(USER as never, 'pub-1')).resolves.toMatchObject(
      {
        isDefault: true,
        authorityMode: 'CONTROL_PLANE_READ',
      },
    );
    const view = await h.service.save(USER as never, 'pub-1', vendaNossa);

    expect(h.creates).toHaveLength(1);
    expect(h.creates[0]).toMatchObject({
      connectionId: 'conn-1',
      authorityMode: 'RESTAURANT_OS_SOR',
      ownsOrderLifecycle: true,
      ownsKitchenTickets: true,
      ownsStockEffects: true,
      ownsBilling: true,
      ownsFiscal: false,
    });
    expect(view.isDefault).toBe(false);
    expect(view.effects.decisionReason).toBe(AUTHORITY_REASONS.SOR);
    expect(h.audits).toHaveLength(1);
    expect(h.audits[0]).toMatchObject({
      action: 'integration_authority.updated',
      metadata: { provider: 'ninetynine-food' },
    });
  });

  it('a chave de producao abre a rota, nao a venda nem a nota', async () => {
    const semVenda = buildHarness({
      current: null,
      provider: 'ninetynine-food',
      environment: { ...ABERTA, NINETYNINE_FOOD_ORDER_SALE_ENABLED: 'false' },
    });
    await expect(
      semVenda.service.save(USER as never, 'pub-1', vendaNossa),
    ).rejects.toMatchObject({
      response: { code: 'NINETYNINE_FOOD_ORDER_SALE_UNAVAILABLE' },
    });
    expect(semVenda.creates).toHaveLength(0);

    // Sem a chave de venda, o comando assistido continua gravando.
    const assistido = buildHarness({
      current: null,
      provider: 'ninetynine-food',
      environment: { ...ABERTA, NINETYNINE_FOOD_ORDER_SALE_ENABLED: 'false' },
    });
    await assistido.service.save(USER as never, 'pub-1', {
      authorityMode: 'ASSISTED_WRITE',
      reason: 'A 99Food comandada daqui, ainda sem venda local.',
    });
    expect(assistido.creates).toHaveLength(1);
    expect(assistido.creates[0]).toMatchObject({
      authorityMode: 'ASSISTED_WRITE',
    });

    const nota = buildHarness({
      current: null,
      provider: 'ninetynine-food',
      environment: ABERTA,
    });
    await expect(
      nota.service.save(USER as never, 'pub-1', {
        ...vendaNossa,
        ownsFiscal: true,
      }),
    ).rejects.toMatchObject({
      response: { code: 'NINETYNINE_FOOD_FISCAL_UNAVAILABLE' },
    });
    expect(nota.creates).toHaveLength(0);
  });

  it('sem a chave de producao (ou com ela desligada), a rota segue 404 para a 99Food', async () => {
    for (const chave of [{}, { NINETYNINE_FOOD_PRODUCTION_ENABLED: 'false' }]) {
      const h = buildHarness({
        current: null,
        provider: 'ninetynine-food',
        environment: { ...PRODUCAO, ...chave },
      });
      await expect(
        h.service.find(USER as never, 'pub-1'),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        h.service.save(USER as never, 'pub-1', vendaNossa),
      ).rejects.toMatchObject({ status: 404 });
      expect(
        tracked(h).integrationAuthorityPolicy.findUnique,
      ).not.toHaveBeenCalled();
      expect(tracked(h).$transaction).not.toHaveBeenCalled();
      expect(h.creates).toHaveLength(0);
    }
  });

  it('a chave da 99Food nao abre a rota para outro provedor', async () => {
    const h = buildHarness({
      current: null,
      provider: 'other-provider',
      environment: ABERTA,
    });
    await expect(h.service.find(USER as never, 'pub-1')).rejects.toMatchObject({
      status: 404,
    });
    await expect(
      h.service.save(USER as never, 'pub-1', {
        authorityMode: 'ASSISTED_WRITE',
        reason: 'Outro provedor nao entra pela chave da 99Food.',
      }),
    ).rejects.toMatchObject({ status: 404 });
    expect(tracked(h).$transaction).not.toHaveBeenCalled();
  });

  it('o iFood segue igual, com a chave da 99Food ligada ou nao', async () => {
    for (const environment of [PRODUCAO, ABERTA]) {
      const h = buildHarness({ current: null, environment });
      await expect(
        h.service.find(USER as never, 'pub-1'),
      ).resolves.toMatchObject({ isDefault: true });
      await h.service.save(USER as never, 'pub-1', {
        ...vendaNossa,
        ownsFiscal: true,
      });
      expect(h.creates).toHaveLength(1);
      expect(h.creates[0]).toMatchObject({
        authorityMode: 'RESTAURANT_OS_SOR',
        ownsFiscal: true,
      });
    }
  });
});

describe('assertAuthorityCoherent', () => {
  it('deixa passar a combinacao coerente', () => {
    expect(() =>
      assertAuthorityCoherent({
        authorityMode: 'RESTAURANT_OS_SOR',
        ownsOrderLifecycle: true,
        ownsStockEffects: true,
        ownsKitchenTickets: true,
        ownsBilling: true,
        ownsFiscal: true,
      }),
    ).not.toThrow();
  });

  it('deixa passar o espelho puro', () => {
    expect(() =>
      assertAuthorityCoherent({
        authorityMode: 'CONTROL_PLANE_READ',
        ownsOrderLifecycle: false,
        ownsStockEffects: false,
        ownsKitchenTickets: false,
        ownsBilling: false,
        ownsFiscal: false,
      }),
    ).not.toThrow();
  });
});
