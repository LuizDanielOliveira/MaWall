import { NotFoundException } from '@nestjs/common';
import { PaymentTerminalsService } from './payment-terminals.service';
import { PointTerminalUnavailableError } from './point-terminal.port';

/**
 * DESPAREAR DEVOLVE O APARELHO, nao so apaga a linha.
 *
 * Parear liga o modo integrado numa maquininha fisica; ate 03/09/2026 o
 * `unpair` apagava a linha e deixava o modo — o garcom ficava com um aparelho
 * que nem recebe ordem do sistema nem aceita valor digitado. Estas provas
 * fixam a ordem (aparelho primeiro, linha depois), a saida que nunca tranca
 * e a honestidade do resultado quando o provedor recusa.
 */
const USER = { sub: 'u-1', tenantId: 't-1', branchId: 'b-1' } as never;
const LINHA = { id: 'row-1', deviceId: 'GERTEC_MP35P__001', label: 'Salão' };

function servico(input: {
  linha?: typeof LINHA | null;
  provedor?: { disableRemoteOrders: jest.Mock };
  registryFalha?: Error;
}) {
  const ordem: string[] = [];
  const prisma = {
    paymentTerminal: {
      findFirst: jest.fn(() => Promise.resolve(input.linha ?? null)),
      deleteMany: jest.fn(() => {
        ordem.push('deleteMany');
        return Promise.resolve({ count: input.linha ? 1 : 0 });
      }),
      findMany: jest.fn(() => Promise.resolve([])),
    },
    paymentProviderAccount: { findFirst: jest.fn(() => Promise.resolve(null)) },
  };
  const provedor = input.provedor ?? {
    disableRemoteOrders: jest.fn(() => {
      ordem.push('disableRemoteOrders');
      return Promise.resolve();
    }),
  };
  const registry = {
    for: jest.fn(() =>
      input.registryFalha
        ? Promise.reject(input.registryFalha)
        : Promise.resolve(provedor),
    ),
    availableFor: jest.fn(() => Promise.resolve(true)),
  };
  const service = new PaymentTerminalsService(
    prisma as never,
    registry as never,
    {} as never,
  );
  return { service, prisma, provedor, registry, ordem };
}

describe('PaymentTerminalsService.unpair: o aparelho volta ao modo autonomo', () => {
  it('desliga o modo integrado ANTES de apagar a linha e diz que devolveu', async () => {
    const { service, provedor, prisma, ordem } = servico({ linha: LINHA });

    const resultado = await service.unpair(USER, 'pt_1');

    expect(provedor.disableRemoteOrders).toHaveBeenCalledWith(LINHA.deviceId);
    expect(ordem).toEqual(['disableRemoteOrders', 'deleteMany']);
    expect(prisma.paymentTerminal.deleteMany).toHaveBeenCalledWith({
      where: { id: LINHA.id, tenantId: 't-1', branchId: 'b-1' },
    });
    expect(resultado.unpaired).toEqual({
      deviceId: LINHA.deviceId,
      label: LINHA.label,
      modeRestored: 'restored',
      reason: null,
    });
    expect(resultado.terminals).toEqual([]);
  });

  it('provedor recusou: a linha sai mesmo assim e o resultado diz que o modo NAO voltou', async () => {
    const provedor = {
      disableRemoteOrders: jest.fn(() =>
        Promise.reject(
          Object.assign(new Error('HTTP 500'), {
            code: 'MERCADOPAGO_POINT_MODE_FAILED',
          }),
        ),
      ),
    };
    const { service, prisma } = servico({ linha: LINHA, provedor });

    const resultado = await service.unpair(USER, 'pt_1');

    expect(prisma.paymentTerminal.deleteMany).toHaveBeenCalledTimes(1);
    expect(resultado.unpaired.modeRestored).toBe('failed');
    expect(resultado.unpaired.reason).toBe('MERCADOPAGO_POINT_MODE_FAILED');
  });

  it('conta revogada: nao ha como falar com o aparelho, e o motivo e o do registry', async () => {
    const { service, prisma } = servico({
      linha: LINHA,
      registryFalha: new PointTerminalUnavailableError(
        'ACCOUNT_REVOKED',
        'vinculo revogado',
      ),
    });

    const resultado = await service.unpair(USER, 'pt_1');

    expect(prisma.paymentTerminal.deleteMany).toHaveBeenCalledTimes(1);
    expect(resultado.unpaired).toMatchObject({
      modeRestored: 'failed',
      reason: 'ACCOUNT_REVOKED',
    });
  });

  it('maquininha inexistente: 404 e nenhum toque no provedor', async () => {
    const { service, provedor, registry, prisma } = servico({ linha: null });

    await expect(service.unpair(USER, 'pt_x')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(registry.for).not.toHaveBeenCalled();
    expect(provedor.disableRemoteOrders).not.toHaveBeenCalled();
    expect(prisma.paymentTerminal.deleteMany).not.toHaveBeenCalled();
  });
});
