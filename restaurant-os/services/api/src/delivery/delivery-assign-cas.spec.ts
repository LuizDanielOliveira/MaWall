import { DeliveryController } from './delivery.controller';
import { DeliveryService } from './delivery.service';
import type { JwtPayload } from '../auth/auth.types';

/**
 * DL-01 — o CONTRATO de concorrencia do assign/reassign, item a item.
 *
 * A prova de que "exatamente um ganha" mora na suite de integracao
 * (refund-delivery-cas.integration.spec.ts, com Postgres e FOR UPDATE reais).
 * O que faltava era o contrato NEGATIVO: os codigos que a UI usa para reagir
 * (412 versao velha, 409 troca exigida, estado invalido) e a camada HTTP do
 * If-Match — ETag forte apenas, 428 quando a troca vem sem precondicao. Sem
 * estes testes, uma refatoracao podia silenciosamente transformar "recuse e
 * explique" em "sobrescreva o entregador do colega".
 */

type AnyRecord = Record<string, any>;

const TENANT = 'tenant-1';
const BRANCH = 'branch-1';
const DELIVERY_ID = 'delivery-1';

function cenario(delivery: {
  status: string;
  courierId: string | null;
  version: number;
}) {
  const updateMany = jest.fn().mockResolvedValue({ count: 1 });
  const tx: AnyRecord = {
    $queryRaw: jest.fn().mockResolvedValue([{ id: DELIVERY_ID }]),
    deliveryOrder: {
      findFirst: jest.fn().mockResolvedValue(delivery),
      // A fila do entregador, lida para as travas em ordem de id (8.7).
      findMany: jest.fn().mockResolvedValue([]),
      updateMany,
    },
    courier: { findFirst: jest.fn(), updateMany: jest.fn() },
    channelDriverRequest: { findFirst: jest.fn().mockResolvedValue(null) },
  };
  const prisma: AnyRecord = {
    $transaction: jest.fn((run: (client: AnyRecord) => Promise<unknown>) =>
      run(tx),
    ),
  };
  const audit: AnyRecord = { createWithin: jest.fn() };
  const service = new DeliveryService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    audit as never,
    { emitToBranch: jest.fn() } as never,
    {} as never,
  );
  return { service, updateMany };
}

describe('DL-01: CAS de versao no assign/reassign', () => {
  it('assign com versao velha devolve 412 com a versao atual, sem escrever', async () => {
    const h = cenario({ status: 'PENDING', courierId: null, version: 5 });

    await expect(
      h.service.assign(TENANT, BRANCH, DELIVERY_ID, 'courier-2', 'gerente', 3),
    ).rejects.toMatchObject({
      status: 412,
      response: { code: 'DELIVERY_VERSION_MISMATCH', currentVersion: 5 },
    });
    expect(h.updateMany).not.toHaveBeenCalled();
  });

  it('assign sobre entrega ja atribuida a OUTRO exige a troca explicita', async () => {
    const h = cenario({
      status: 'ASSIGNED',
      courierId: 'courier-1',
      version: 2,
    });

    await expect(
      h.service.assign(TENANT, BRANCH, DELIVERY_ID, 'courier-2', 'gerente'),
    ).rejects.toMatchObject({
      response: {
        code: 'DELIVERY_REASSIGN_REQUIRED',
        currentVersion: 2,
        currentCourierId: 'courier-1',
      },
    });
    expect(h.updateMany).not.toHaveBeenCalled();
  });

  it('reassign com versao velha devolve 412 antes de tocar o entregador novo', async () => {
    const h = cenario({
      status: 'ASSIGNED',
      courierId: 'courier-1',
      version: 4,
    });

    await expect(
      h.service.reassign(
        TENANT,
        BRANCH,
        DELIVERY_ID,
        'courier-2',
        'Moto quebrou',
        'gerente',
        1,
      ),
    ).rejects.toMatchObject({
      status: 412,
      response: { code: 'DELIVERY_VERSION_MISMATCH', currentVersion: 4 },
    });
    expect(h.updateMany).not.toHaveBeenCalled();
  });

  it('reassign de entrega que nao esta atribuida e estado invalido', async () => {
    const h = cenario({ status: 'PENDING', courierId: null, version: 0 });

    await expect(
      h.service.reassign(
        TENANT,
        BRANCH,
        DELIVERY_ID,
        'courier-2',
        'Cliente ligou',
        'gerente',
        0,
      ),
    ).rejects.toMatchObject({
      response: { code: 'DELIVERY_REASSIGN_INVALID_STATE' },
    });
    expect(h.updateMany).not.toHaveBeenCalled();
  });
});

describe('DL-01: If-Match na borda HTTP', () => {
  const user = {
    sub: 'gerente',
    tenantId: TENANT,
    branchId: BRANCH,
  } as JwtPayload;

  function controllerCom(stub: AnyRecord) {
    return new DeliveryController(stub as never);
  }

  it('traduz ETag forte para a versao esperada do assign', async () => {
    const assign = jest.fn().mockResolvedValue({ version: 8 });
    await controllerCom({ assign }).assign(
      user,
      DELIVERY_ID,
      { courierId: 'courier-2' },
      '"7"',
    );
    expect(assign).toHaveBeenCalledWith(
      TENANT,
      BRANCH,
      DELIVERY_ID,
      'courier-2',
      'gerente',
      7,
    );
  });

  it('assign sem If-Match segue com versao nula (compatibilidade), nunca zero', async () => {
    const assign = jest.fn().mockResolvedValue({ version: 1 });
    await controllerCom({ assign }).assign(
      user,
      DELIVERY_ID,
      { courierId: 'courier-2' },
      undefined,
    );
    expect(assign).toHaveBeenCalledWith(
      TENANT,
      BRANCH,
      DELIVERY_ID,
      'courier-2',
      'gerente',
      null,
    );
  });

  it('reassign sem If-Match responde 428 sem chamar o servico', () => {
    const reassign = jest.fn();
    let capturado: unknown;
    // O retorno passou a ser guardado, e isso e prova, nao arrumacao: a rota
    // devolve promessa: se um dia a recusa deixar de ser SINCRONA, `devolvido`
    // deixa de ser `undefined`, o 428 vira rejeicao solta (que o Nest nao
    // transforma em resposta a tempo) e este caso reprova em vez de seguir
    // verde sobre uma promessa que ninguem esperou.
    let devolvido: unknown;
    try {
      devolvido = controllerCom({ reassign }).reassign(
        user,
        DELIVERY_ID,
        { courierId: 'courier-2', reason: 'Moto quebrou' },
        undefined,
      );
    } catch (error) {
      capturado = error;
    }
    expect(devolvido).toBeUndefined();
    expect(capturado).toMatchObject({ status: 428 });
    expect(reassign).not.toHaveBeenCalled();
  });

  it.each(['W/"3"', 'abc', '"03"', '"-1"'])(
    'recusa precondicao fraca ou malformada (%s)',
    (ifMatch) => {
      const reassign = jest.fn();
      expect(() =>
        controllerCom({ reassign }).reassign(
          user,
          DELIVERY_ID,
          { courierId: 'courier-2', reason: 'Moto quebrou' },
          ifMatch,
        ),
      ).toThrow('If-Match de entrega invalido.');
      expect(reassign).not.toHaveBeenCalled();
    },
  );
});

describe('DL-01: cotacao admin sem origem nunca inventa taxa zero', () => {
  it('devolve feeCents null e originConfigured false, nao um preco', async () => {
    const prisma: AnyRecord = {
      branch: {
        findFirst: jest.fn().mockResolvedValue({
          latitude: null,
          longitude: null,
          deliveryConfig: null,
        }),
      },
    };
    const service = new DeliveryService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const quote = await service.quote(TENANT, BRANCH, 'Rua Exemplo, 100', {
      lat: -23.55,
      lng: -46.63,
    });

    expect(quote).toMatchObject({
      feeCents: null,
      distanceKm: null,
      originConfigured: false,
      // "Nao medido" nao e "estimado": o selo de estimativa sobre taxa
      // inexistente induziria o operador a prometer um preco.
      estimated: false,
    });
    expect(quote.feeCents).not.toBe(0);
  });
});
