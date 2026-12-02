import { IfoodAdapter } from '../integrations/adapters/ifood.adapter';
import { NinetyNineFoodAdapter } from '../integrations/adapters/ninetynine-food.adapter';
import {
  CATALOG_COMMAND_TYPES,
  CATALOG_COMMANDS_BY_PROVIDER,
  channelOutcomeDecision,
  describeChannelOutcomes,
} from './channel-outcome';

/**
 * A TRADUCAO DOS DESFECHOS para a tela do dono (onda S3).
 *
 * Os defeitos que estes testes pegam: a tabela de comandos por provedor
 * divergir do adapter (a tela diria "enviado a 99Food" para um comando que
 * fica parado no diario), o id interno da conexao vazar para a resposta, e o
 * garcom/painel passarem a pagar leitura de conexoes numa troca sem canal.
 */
describe('channel-outcome: a tabela de comandos espelha os adapters', () => {
  const adapters = [new IfoodAdapter(), new NinetyNineFoodAdapter()];

  it.each(adapters.map((adapter) => [adapter.provider, adapter] as const))(
    '%s: os comandos de catalogo da tabela sao exatamente os do adapter',
    (provider, adapter) => {
      const fromAdapter = CATALOG_COMMAND_TYPES.filter((type) =>
        (adapter.supportedCommands as readonly string[]).includes(type),
      );
      expect(
        [...(CATALOG_COMMANDS_BY_PROVIDER[provider] ?? [])].sort(),
      ).toEqual([...fromAdapter].sort());
    },
  );

  it('a 99Food nao recebe preco nem pausa: o envio vira NOT_SUPPORTED', () => {
    for (const type of CATALOG_COMMAND_TYPES)
      expect(
        channelOutcomeDecision('ninetynine-food', {
          type,
          decision: 'ENQUEUED',
        }),
      ).toBe('NOT_SUPPORTED');
  });

  it('NOT_SUPPORTED vence "falta liberar producao": a liberacao nunca resolveria', () => {
    expect(
      channelOutcomeDecision('ninetynine-food', {
        type: 'PAUSE_CATALOG_ITEM',
        decision: 'PRODUCTION_GRANT_REQUIRED',
      }),
    ).toBe('NOT_SUPPORTED');
  });

  it('no iFood ENQUEUED vira SENT e os outros motivos passam como estao', () => {
    const decide = (
      decision: Parameters<typeof channelOutcomeDecision>[1]['decision'],
    ) =>
      channelOutcomeDecision('ifood', {
        type: 'UPDATE_CATALOG_ITEM_PRICE',
        decision,
      });
    expect(decide('ENQUEUED')).toBe('SENT');
    expect(decide('PRODUCTION_GRANT_REQUIRED')).toBe(
      'PRODUCTION_GRANT_REQUIRED',
    );
    expect(decide('NOT_PUBLISHED_BY_US')).toBe('NOT_PUBLISHED_BY_US');
    expect(decide('CHANNEL_PRICE_OVERRIDES')).toBe('CHANNEL_PRICE_OVERRIDES');
    expect(decide('ALREADY_IN_STATE')).toBe('ALREADY_IN_STATE');
    expect(decide('OSCILLATION_GUARD')).toBe('OSCILLATION_GUARD');
  });
});

describe('describeChannelOutcomes', () => {
  const scope = { tenantId: 'tenant-1', branchId: 'branch-1' };

  function db(rows: unknown[]) {
    return {
      integrationConnection: { findMany: jest.fn().mockResolvedValue(rows) },
    };
  }

  it('sem desfecho nao consulta o banco e devolve []', async () => {
    const client = db([]);
    await expect(
      describeChannelOutcomes(client as never, scope, [
        { change: 'PRICE', outcomes: [] },
      ]),
    ).resolves.toEqual([]);
    expect(client.integrationConnection.findMany).not.toHaveBeenCalled();
  });

  it('uma leitura so, no escopo da filial, e nenhum id interno na resposta', async () => {
    const client = db([
      {
        id: 'conn-secreto-1',
        provider: 'ifood',
        displayName: 'iFood Caserita',
        brandId: 'brand-1',
      },
    ]);
    const views = await describeChannelOutcomes(client as never, scope, [
      {
        change: 'PRICE',
        outcomes: [
          {
            connectionId: 'conn-secreto-1',
            decision: 'ENQUEUED',
            type: 'UPDATE_CATALOG_ITEM_PRICE',
          },
          // Dois vinculos na mesma loja: um item so.
          {
            connectionId: 'conn-secreto-1',
            decision: 'ENQUEUED',
            type: 'UPDATE_CATALOG_ITEM_PRICE',
          },
        ],
      },
    ]);
    expect(views).toEqual([
      {
        provider: 'ifood',
        displayName: 'iFood Caserita',
        brandId: 'brand-1',
        change: 'PRICE',
        decision: 'SENT',
      },
    ]);
    expect(JSON.stringify(views)).not.toContain('conn-secreto-1');
    expect(client.integrationConnection.findMany).toHaveBeenCalledTimes(1);
    expect(client.integrationConnection.findMany).toHaveBeenCalledWith({
      where: { ...scope, id: { in: ['conn-secreto-1'] } },
      select: { id: true, provider: true, displayName: true, brandId: true },
    });
  });

  it('preco e pausa na mesma chamada viram um item por troca, na ordem', async () => {
    const client = db([
      { id: 'c1', provider: 'ifood', displayName: 'iFood', brandId: null },
    ]);
    const views = await describeChannelOutcomes(client as never, scope, [
      {
        change: 'AVAILABILITY',
        outcomes: [
          {
            connectionId: 'c1',
            decision: 'ENQUEUED',
            type: 'PAUSE_CATALOG_ITEM',
          },
        ],
      },
      {
        change: 'PRICE',
        outcomes: [
          {
            connectionId: 'c1',
            decision: 'CHANNEL_PRICE_OVERRIDES',
            type: 'UPDATE_CATALOG_ITEM_PRICE',
          },
        ],
      },
    ]);
    expect(views.map((view) => [view.change, view.decision])).toEqual([
      ['AVAILABILITY', 'SENT'],
      ['PRICE', 'CHANNEL_PRICE_OVERRIDES'],
    ]);
  });

  it('conexao que a leitura escopada nao devolve fica de fora (sem nome, sem item)', async () => {
    const client = db([]);
    await expect(
      describeChannelOutcomes(client as never, scope, [
        {
          change: 'PRICE',
          outcomes: [
            {
              connectionId: 'de-outra-filial',
              decision: 'ENQUEUED',
              type: 'UPDATE_CATALOG_ITEM_PRICE',
            },
          ],
        },
      ]),
    ).resolves.toEqual([]);
  });
});
