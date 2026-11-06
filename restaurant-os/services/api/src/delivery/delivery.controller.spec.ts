import { BadRequestException, type HttpException } from '@nestjs/common';
import { REQUIRED_PERMISSIONS_KEY } from '../auth/decorators/require-permissions.decorator';
import { requiredPermissions } from '../testing/controller-metadata';
import { DeliveryController } from './delivery.controller';

describe('DeliveryController permissions', () => {
  const permissionFor = (method: keyof DeliveryController) =>
    requiredPermissions(
      REQUIRED_PERMISSIONS_KEY,
      DeliveryController.prototype,
      method,
    );

  it.each([
    ['overview', 'delivery.view'],
    ['location', 'delivery.view'],
    ['isochrone', 'delivery.view'],
    ['getConfig', 'delivery.view'],
    ['couriers', 'delivery.view'],
    ['courierSummary', 'delivery.view'],
    ['setLocation', 'delivery.config.manage'],
    ['setConfig', 'delivery.config.manage'],
    ['createCourier', 'delivery.courier.manage'],
    ['updateCourier', 'delivery.courier.manage'],
    ['updateCourierStatus', 'delivery.courier.manage'],
    ['quote', 'delivery.create'],
    ['create', 'delivery.create'],
    ['routeOptions', 'delivery.dispatch'],
    ['assign', 'delivery.assign'],
    ['reassign', 'delivery.assign'],
    // Tirar o entregador e a mesma autoridade de atribuir: quem pode decidir
    // quem leva pode decidir que essa pessoa nao leva mais.
    ['unassign', 'delivery.assign'],
    // Cancelar NAO herda de `delivery.deliver`: baixar e receber dinheiro por
    // uma venda que aconteceu; cancelar e decidir perder a venda.
    ['cancel', 'delivery.cancel'],
    // Liberar o codigo da porta NAO herda de `delivery.cancel`: cancelar mata
    // a entrega, liberar deixa ela seguir sem a prova de que o motoboy chegou.
    ['waiveCode', 'delivery.code.waive'],
    ['dispatch', 'delivery.dispatch'],
    ['deliver', 'delivery.deliver'],
    ['confirmReturn', 'delivery.return'],
    ['optimize', 'delivery.dispatch'],
    // O link do entregador: mandar e de quem despacha; ver e da ficha;
    // revogar e a mesma autoridade de desativar a pessoa.
    ['issueCourierLink', 'delivery.dispatch'],
    ['courierLinkStatus', 'delivery.view'],
    ['revokeCourierLink', 'delivery.courier.manage'],
    // A corrida (26/09/2026): ler a ficha e o recibo e leitura, como o mapa.
    ['readRun', 'delivery.view'],
    ['runReceipt', 'delivery.view'],
    // O historico e o recibo canonico (Entregas V3 6.2): a MESMA leitura por
    // duas portas — a da operacao (`delivery.view`) e a do caixa
    // (`cash_register.view`, P3). Nenhuma das duas exige a outra.
    ['listRuns', 'delivery.view'],
    ['listFinanceRuns', 'cash_register.view'],
    ['financeRunReceipt', 'cash_register.view'],
    // O replanejamento da corrida (Entregas V3 5.5): a mesma autoridade de
    // quem monta a saida (D12), na previa e na aplicacao.
    ['replanPreview', 'delivery.dispatch'],
    ['replanApply', 'delivery.dispatch'],
  ] as Array<[keyof DeliveryController, string]>)(
    '%s requires %s',
    (method, permission) => {
      expect(permissionFor(method)).toEqual([permission]);
    },
  );

  /**
   * RECOLHER exige as DUAS autoridades, e a ordem nao importa: o clique
   * registra dinheiro (a baixa de cada parada, `delivery.deliver` no caminho
   * unitario) e presenca (o retorno, `delivery.return`). `PermissionGuard`
   * exige TODAS as chaves do decorador, entao um cargo que pode uma e nao a
   * outra nao pode o gesto que faz as duas.
   */
  it('collectRun requires delivery.deliver AND delivery.return', () => {
    expect([...(permissionFor('collectRun') ?? [])].sort()).toEqual([
      'delivery.deliver',
      'delivery.return',
    ]);
  });

  /**
   * CORRIGIR A CONTAGEM DO RECIBO (Entregas V3 6.5, P5) exige as DUAS
   * autoridades: `delivery.deliver` e `cash_register.adjust`. Quem so baixa
   * entrega nao reescreve o que foi contado; quem so ajusta caixa nao mexe
   * no recibo da corrida.
   */
  it('correctRunCount requires delivery.deliver AND cash_register.adjust', () => {
    expect([...(permissionFor('correctRunCount') ?? [])].sort()).toEqual([
      'cash_register.adjust',
      'delivery.deliver',
    ]);
  });

  describe('correctRunCount: o contrato HTTP antes do servico', () => {
    const user = {
      sub: 'operador',
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      email: 'operador@mawall.invalid',
      authVersion: 1,
    };
    const body = {
      countedCashCents: 9_500,
      reason: 'Recontado',
      baseReceiptId: '8a3c9a4e-7d1b-4f0e-9c2a-1b2c3d4e5f60',
    };
    const build = () => {
      const correct = jest.fn().mockResolvedValue({ ok: true });
      const controller = new DeliveryController(
        {} as never,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        { correct } as never,
      );
      return { controller, correct };
    };

    it('sem Idempotency-Key: 400 antes do servico', () => {
      const { controller, correct } = build();
      expect(() =>
        controller.correctRunCount(user, 'run-1', body, undefined, '"3"'),
      ).toThrow(BadRequestException);
      expect(correct).not.toHaveBeenCalled();
    });

    it('sem If-Match: 428; If-Match fraco ou torto: 400', () => {
      const { controller, correct } = build();
      const status = (ifMatch: string | undefined) => {
        try {
          void controller.correctRunCount(
            user,
            'run-1',
            body,
            'delivery.run.receipt.correct.run-1.k1',
            ifMatch,
          );
        } catch (error) {
          return (error as HttpException).getStatus();
        }
        return 0;
      };
      expect(status(undefined)).toBe(428);
      expect(status('W/"3"')).toBe(400);
      expect(status('"tres"')).toBe(400);
      expect(correct).not.toHaveBeenCalled();
    });

    it('com chave e versao, o servico recebe a versao numerica e a chave normalizada', async () => {
      const { controller, correct } = build();
      await controller.correctRunCount(
        user,
        'run-1',
        body,
        'delivery.run.receipt.correct.run-1.k1',
        '"3"',
      );
      expect(correct).toHaveBeenCalledWith(
        'tenant-1',
        'branch-1',
        'run-1',
        body,
        user,
        'delivery.run.receipt.correct.run-1.k1',
        3,
      );
    });
  });

  it('does not grant delivery commands through generic order/report permissions', () => {
    const forbiddenAliases = new Set(['order.create', 'report.view']);
    const methods = Object.getOwnPropertyNames(DeliveryController.prototype)
      .filter(
        (name) =>
          name !== 'constructor' &&
          name !== 'branch' &&
          name !== 'deliveryVersion' &&
          // Ajudantes privados do link do entregador, da corrida, do recibo,
          // das ocorrencias e do replanejamento, nao rotas.
          name !== 'courierLinks' &&
          name !== 'deliveryRuns' &&
          name !== 'runReceipts' &&
          name !== 'scope' &&
          name !== 'deliveryIncidents' &&
          name !== 'runReceiptCorrections' &&
          name !== 'runReplans',
      )
      .map((name) => name as keyof DeliveryController);

    for (const method of methods) {
      expect(
        permissionFor(method)?.some((key) => forbiddenAliases.has(key)),
      ).toBe(false);
    }
  });
});

describe('DeliveryController.create: o corpo chega ao servico', () => {
  const user = {
    sub: 'operador',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    email: 'operador@mawall.invalid',
    authVersion: 1,
  };
  const corpo = {
    customerName: 'Davi Entrega',
    phone: '5515988880004',
    address: 'Rua das Flores, 120',
    lat: -23.503,
    lng: -47.454,
    items: [{ productId: 'prod-1', qty: 1 }],
  };
  const build = () => {
    const create = jest.fn().mockResolvedValue({ id: 'delivery-1' });
    const controller = new DeliveryController({ create } as never);
    return { controller, create };
  };

  it('entrega lancada dentro de uma marca sai com a marca', async () => {
    const { controller, create } = build();
    await controller.create(user, { ...corpo, brandId: 'brand-sabor' });
    expect(create).toHaveBeenCalledWith(
      user,
      expect.objectContaining({ brandId: 'brand-sabor' }),
    );
  });

  it('sem marca no corpo, o servico nao recebe a chave', async () => {
    const { controller, create } = build();
    await controller.create(user, corpo);
    const input = create.mock.calls[0][1] as Record<string, unknown>;
    expect('brandId' in input).toBe(false);
    expect(input.customerName).toBe('Davi Entrega');
  });

  it('os complementos de cada linha chegam ao servico como vieram', async () => {
    const { controller, create } = build();
    const items = [
      {
        productId: 'prod-burger',
        qty: 2,
        modifiers: [{ modifierId: 'opt-rare', quantity: 1 }],
      },
    ];
    await controller.create(user, { ...corpo, items });
    expect(create.mock.calls[0][1]).toMatchObject({ items });
  });
});
