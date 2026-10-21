import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ServiceUnavailableException } from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { IntegrationAdapterError } from '../integrations/contracts/integration-adapter';
import { PairTerminalDto } from './payment-terminals.controller';
import { PaymentTerminalsService } from './payment-terminals.service';
import { pointUnavailable } from './point-terminal.port';

/**
 * O QUE O PROVEDOR DIZ SOBRE O APARELHO CHEGA AO PAINEL (varredura de
 * 03/09/2026, achados 4, 5 e 6 da maquininha).
 *
 * `acceptsRemoteOrders` so era escrito como `true`, no parear e no reativar:
 * "Pronta para cobrar" era o retrato do dia do pareamento e nunca mais era
 * conferido. E o que o aparelho respondia depois da credencial aberta
 * (`listDevices`, `enableRemoteOrders`) escapava como `Error` puro — 500,
 * "Internal server error" em ingles —, inclusive a conta revogada, que ja
 * tinha frase pronta no catalogo e nunca chegava a ela.
 */
describe('PaymentTerminalsService: reconciliacao e traducao das recusas', () => {
  const USER = {
    sub: 'u1',
    tenantId: 't1',
    branchId: 'b1',
    email: 'dono@casa.test',
    authVersion: 1,
  } as unknown as JwtPayload;

  function build(provedor: Record<string, jest.Mock>) {
    const prisma = {
      paymentProviderAccount: {
        findFirst: jest.fn().mockResolvedValue({
          credentialRef: 'ref',
          externalAccountRef: 'acc',
        }),
      },
      paymentTerminal: {
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest
          .fn()
          .mockResolvedValue({
            id: 'row-1',
            deviceId: 'DEV_1',
            apiVersion: 'LEGACY',
          }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        create: jest.fn(),
        deleteMany: jest.fn(),
      },
      $transaction: jest.fn(async (fn: (tx: unknown) => Promise<void>) => {
        await fn(prisma);
      }),
    };
    const registry = { for: jest.fn().mockResolvedValue(provedor) };
    const tenantContext = {
      runWithSystemScope: jest.fn((_meta: unknown, fn: () => unknown) => fn()),
    };
    const service = new PaymentTerminalsService(
      prisma as never,
      registry as never,
      tenantContext as never,
    );
    return { service, prisma };
  }

  it('discover reconcilia o modo e a confirmacao de cada aparelho ja pareado com o que o provedor listou', async () => {
    const { service, prisma } = build({
      listDevices: jest.fn().mockResolvedValue([
        { id: 'DEV_1', label: 'GERTEC', acceptsRemoteOrders: false },
        { id: 'DEV_2', label: 'PAX', acceptsRemoteOrders: true },
      ]),
    });

    const resultado = await service.discover(USER);

    expect(resultado.devices).toHaveLength(2);
    expect(resultado.panel).toEqual({ accountLinked: true, terminals: [] });
    // Um updateMany por aparelho listado, escopado em tenant + filial, com o
    // modo REAL e a hora em que o provedor respondeu.
    expect(prisma.paymentTerminal.updateMany).toHaveBeenCalledTimes(2);
    const chamadas = prisma.paymentTerminal.updateMany.mock
      .calls as unknown as Array<
      [
        {
          where: Record<string, unknown>;
          data: { acceptsRemoteOrders: boolean; lastSeenAt: unknown };
        },
      ]
    >;
    const primeira = chamadas[0][0];
    expect(primeira.where).toMatchObject({
      tenantId: 't1',
      branchId: 'b1',
      deviceId: 'DEV_1',
    });
    expect(primeira.data.acceptsRemoteOrders).toBe(false);
    expect(primeira.data.lastSeenAt).toBeInstanceOf(Date);
    // O retrato devolvido e lido DEPOIS da reconciliacao: a tela o adota
    // inteiro, e um retrato de antes mostraria o modo velho.
    const escritas = prisma.paymentTerminal.updateMany.mock.invocationCallOrder;
    const leituras = prisma.paymentTerminal.findMany.mock.invocationCallOrder;
    expect(leituras.length).toBeGreaterThan(0);
    expect(Math.min(...leituras)).toBeGreaterThan(Math.max(...escritas));
  });

  it('provedor fora do ar em discover vira 503 com o setimo motivo, nunca 500 em ingles', async () => {
    const { service } = build({
      listDevices: jest
        .fn()
        .mockRejectedValue(
          new IntegrationAdapterError(
            'MERCADOPAGO_POINT_DEVICES_FAILED',
            'Provedor recusou com HTTP 502.',
            true,
          ),
        ),
    });

    await expect(service.discover(USER)).rejects.toMatchObject({
      response: {
        code: 'POINT_TERMINAL_UNAVAILABLE',
        reason: 'PROVIDER_UNREACHABLE',
        providerCode: 'MERCADOPAGO_POINT_DEVICES_FAILED',
      },
    });
    await expect(service.discover(USER)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('conta revogada no momento de parear chega como ACCOUNT_REVOKED, que a tela sabe traduzir', async () => {
    const { service, prisma } = build({
      enableRemoteOrders: jest
        .fn()
        .mockRejectedValue(pointUnavailable('ACCOUNT_REVOKED')),
    });

    await expect(
      service.pair(USER, { deviceId: 'DEV_1', label: 'Salao' }),
    ).rejects.toMatchObject({
      response: {
        code: 'POINT_TERMINAL_UNAVAILABLE',
        reason: 'ACCOUNT_REVOKED',
      },
    });
    // Nada foi escrito: a recusa veio antes da transacao.
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('aparelho que nao aceita a troca de modo ao reativar tambem vira 503 traduzido', async () => {
    const { service, prisma } = build({
      enableRemoteOrders: jest
        .fn()
        .mockRejectedValue(
          new IntegrationAdapterError(
            'MERCADOPAGO_POINT_MODE_FAILED',
            'Provedor recusou com HTTP 504.',
            true,
          ),
        ),
    });

    await expect(service.activate(USER, 'pt_1')).rejects.toMatchObject({
      response: { reason: 'PROVIDER_UNREACHABLE' },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('parear com o provedor recusando a troca de modo vira 503 traduzido, sem linha nova', async () => {
    const { service, prisma } = build({
      enableRemoteOrders: jest
        .fn()
        .mockRejectedValue(
          new IntegrationAdapterError(
            'MERCADOPAGO_POINT_MODE_FAILED',
            'Provedor recusou com HTTP 504.',
            true,
          ),
        ),
    });

    const recusa = await service
      .pair(USER, { deviceId: 'DEV_1', label: 'Salao' })
      .catch((error: unknown) => error);
    expect(recusa).toBeInstanceOf(ServiceUnavailableException);
    expect(recusa).toMatchObject({
      response: {
        code: 'POINT_TERMINAL_UNAVAILABLE',
        reason: 'PROVIDER_UNREACHABLE',
      },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

/**
 * O teto do apelido e o mesmo nos dois lados: o painel corta e conta ate 40
 * (`point-terminal-panel.behavior`), e o DTO recusa o 41o caractere. Antes o
 * campo aceitava 60 e o servidor devolvia 400.
 */
describe('PairTerminalDto: o apelido tem o teto que o painel mostra', () => {
  const dto = (label: string) =>
    validate(plainToInstance(PairTerminalDto, { deviceId: 'PAX_A910', label }));

  it('aceita 40 caracteres e recusa 41, e recusa vazio', async () => {
    await expect(dto('x'.repeat(40))).resolves.toHaveLength(0);
    const longo = await dto('x'.repeat(41));
    expect(longo.map((erro) => erro.property)).toEqual(['label']);
    expect(longo[0]?.constraints).toHaveProperty('maxLength');
    const vazio = await dto('');
    expect(vazio[0]?.constraints).toHaveProperty('minLength');
  });
});
