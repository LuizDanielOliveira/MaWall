import { BadRequestException, ConflictException } from '@nestjs/common';
import { CourierStatus, DeliveryStatus } from '@prisma/client';
import type { AuditLogService } from '../audit/audit.service';
import {
  AUDIT_REDACTED,
  redactAuditPayload,
} from '../audit/audit-personal-data-redaction';
import { ERASED_SUBJECT_NAME } from '../customers/data-subject.service';
import { PERSONAL_DATA_MODELS } from '../data-retention/retention-policy';
import { TENANT_OFFBOARDING_PLAN } from '../data-retention/tenant-offboarding-plan';
import type { PrismaService } from '../database/prisma.service';
import type { RealtimeService } from '../realtime/realtime.service';
import {
  COURIER_EXTRA_CLEARED_FIELDS,
  CourierDataSubjectService,
  REDACT_COURIER_IDENTITY,
  validateCourierAnonymizationBoundary,
} from './courier-data-subject.service';

/**
 * OS DIREITOS DO ENTREGADOR, PROVADOS PELA FALHA.
 *
 * O caso mais caro deste arquivo nao e nenhuma das recusas: e o `select` da
 * consulta de entregas. Uma entrega guarda o nome, o telefone, o endereco e a
 * coordenada do CLIENTE. Devolver a linha inteira atenderia o direito de acesso
 * de UMA pessoa entregando o dado pessoal de centenas de outras, num arquivo
 * que sai do sistema e passa a viver no computador de alguem — e nada nesse
 * relatorio pareceria errado a quem o abrisse.
 *
 * Por isso os dubles abaixo OBEDECEM AO `select`: a linha inteira existe, com o
 * dado do cliente dentro, e so chega ao servico o que ele pediu. Um duble que
 * devolvesse um objeto ja limpo transformaria esta prova em decoracao.
 */

const TENANT = 'tenant-1';
const FILIAL = 'filial-1';

const OPERADOR = {
  sub: 'usuario-gerente',
  tenantId: TENANT,
  branchId: FILIAL,
  email: 'gerente@example.test',
} as never;

const TITULAR = {
  id: 'entregador-1',
  tenantId: TENANT,
  branchId: FILIAL,
  name: 'Rui Peixoto',
  phone: '(11) 97777-6666',
  document: '000.000.000-00',
  plate: 'ABC1D23',
  vehicle: 'MOTO',
  notes: 'Prefere zona sul.',
  isActive: true,
  status: CourierStatus.AVAILABLE,
  payModel: 'FIXED_PER_DELIVERY',
  payFixedCents: 700,
  payPerKmCents: null,
  payPercentBps: null,
  payZoneCents: [],
  createdAt: new Date('2025-06-01T12:00:00.000Z'),
  updatedAt: new Date('2026-08-20T12:00:00.000Z'),
};

/** A linha REAL de uma entrega, com o dado do cliente dentro. */
const ENTREGA_COMPLETA: Record<string, unknown> = {
  id: 'entrega-1',
  tenantId: TENANT,
  branchId: FILIAL,
  code: '#D-1042',
  customerName: 'Cliente Sintetico Silva',
  phone: '(11) 95555-4444',
  addressLine: 'Rua Sintetica, 100',
  neighborhood: 'Bairro Sintetico',
  latitude: -23.55,
  longitude: -46.63,
  arrivedLatitude: -23.5501,
  arrivedLongitude: -46.6301,
  status: DeliveryStatus.DELIVERED,
  placedAt: new Date('2026-08-19T20:00:00.000Z'),
  assignedAt: new Date('2026-08-19T20:05:00.000Z'),
  dispatchedAt: new Date('2026-08-19T20:10:00.000Z'),
  arrivedAt: new Date('2026-08-19T20:25:00.000Z'),
  deliveredAt: new Date('2026-08-19T20:27:00.000Z'),
  returnedAt: new Date('2026-08-19T20:45:00.000Z'),
  settledAt: new Date('2026-08-19T23:00:00.000Z'),
  distanceMeters: 3200,
  plannedLegMeters: 3100,
  returnDistanceMeters: 3000,
  deliveryFeeCents: 890,
};

/** A linha REAL de uma corrida, com o segredo do link dentro. */
const CORRIDA_COMPLETA: Record<string, unknown> = {
  id: 'corrida-1',
  tenantId: TENANT,
  branchId: FILIAL,
  courierId: TITULAR.id,
  tokenHash: 'hash-sintetico-do-link-do-motoboy',
  createdAt: new Date('2026-08-19T19:00:00.000Z'),
  expiresAt: new Date('2026-08-20T11:00:00.000Z'),
  revokedAt: null,
  lastLatitude: -23.54,
  lastLongitude: -46.62,
  lastPositionAt: new Date('2026-08-19T20:20:00.000Z'),
  lastSeenAt: new Date('2026-08-19T20:21:00.000Z'),
};

function projetar(linha: Record<string, unknown>, args: unknown) {
  const select = (args as { select?: Record<string, boolean> } | undefined)
    ?.select;
  if (!select) return { ...linha };
  return Object.fromEntries(
    Object.keys(select)
      .filter((coluna) => select[coluna])
      .map((coluna) => [coluna, linha[coluna]]),
  );
}

type Chamada = { model: string; op: string; args: unknown };

type Overrides = {
  courier?: Record<string, unknown> | null;
  holds?: Array<Record<string, unknown>>;
  inFlight?: number;
  awaitingReturn?: number;
  totalDeliveries?: number;
  unsettled?: number;
  redactedCount?: number;
  corridas?: number;
};

function montar(overrides: Overrides = {}) {
  const chamadas: Chamada[] = [];
  const auditoria: Array<Record<string, unknown>> = [];
  const eventos: Array<{ evento: string; dado: unknown }> = [];

  const registrar = (model: string, op: string, args: unknown) => {
    chamadas.push({ model, op, args });
  };
  const where = (args: unknown) =>
    (args as { where?: Record<string, unknown> } | undefined)?.where ?? {};

  const delegates = {
    $queryRaw: jest.fn().mockResolvedValue([{ locked: true }]),
    courier: {
      findFirst: (args: unknown) => {
        registrar('courier', 'findFirst', args);
        const w = where(args);
        // CONTROLE NEGATIVO estrutural: conta ou filial diferente nao devolve
        // linha. A ficha do entregador e por filial, e o operador de uma nao
        // pode exportar o entregador de outra.
        if (w.tenantId !== TENANT || w.branchId !== FILIAL) {
          return Promise.resolve(null);
        }
        return Promise.resolve(
          overrides.courier === undefined ? TITULAR : overrides.courier,
        );
      },
      updateMany: (args: unknown) => {
        registrar('courier', 'updateMany', args);
        return Promise.resolve({ count: overrides.redactedCount ?? 1 });
      },
    },
    courierRunToken: {
      findMany: (args: unknown) => {
        registrar('courierRunToken', 'findMany', args);
        return Promise.resolve(
          Array.from({ length: overrides.corridas ?? 1 }, () =>
            projetar(CORRIDA_COMPLETA, args),
          ),
        );
      },
      deleteMany: (args: unknown) => {
        registrar('courierRunToken', 'deleteMany', args);
        return Promise.resolve({ count: overrides.corridas ?? 1 });
      },
    },
    courierDeliveryTrace: {
      findMany: (args: unknown) => {
        registrar('courierDeliveryTrace', 'findMany', args);
        return Promise.resolve([]);
      },
      deleteMany: (args: unknown) => {
        registrar('courierDeliveryTrace', 'deleteMany', args);
        return Promise.resolve({ count: 2 });
      },
    },
    deliveryOrder: {
      findMany: (args: unknown) => {
        registrar('deliveryOrder', 'findMany', args);
        return Promise.resolve([projetar(ENTREGA_COMPLETA, args)]);
      },
      groupBy: (args: unknown) => {
        registrar('deliveryOrder', 'groupBy', args);
        return Promise.resolve([
          { status: DeliveryStatus.DELIVERED, _count: { _all: 12 } },
        ]);
      },
      count: (args: unknown) => {
        registrar('deliveryOrder', 'count', args);
        const w = where(args);
        const status = w.status as { in?: string[] } | string | undefined;
        if (typeof status === 'object' && status?.in) {
          return Promise.resolve(overrides.inFlight ?? 0);
        }
        if (status === DeliveryStatus.DELIVERED && w.returnedAt === null) {
          return Promise.resolve(overrides.awaitingReturn ?? 0);
        }
        if (status === DeliveryStatus.DELIVERED && w.settledAt === null) {
          return Promise.resolve(overrides.unsettled ?? 2);
        }
        return Promise.resolve(overrides.totalDeliveries ?? 12);
      },
    },
    dataRetentionHold: {
      findMany: (args: unknown) => {
        registrar('dataRetentionHold', 'findMany', args);
        return Promise.resolve(overrides.holds ?? []);
      },
    },
  };

  const prisma = {
    ...delegates,
    $transaction: (fn: (tx: unknown) => Promise<unknown>) => fn(delegates),
  } as unknown as PrismaService;

  const auditLogService = {
    create: (input: Record<string, unknown>) => {
      auditoria.push({ ...input, within: false });
      return Promise.resolve({});
    },
    createWithin: (_tx: unknown, input: Record<string, unknown>) => {
      auditoria.push({ ...input, within: true });
      return Promise.resolve({});
    },
  } as unknown as AuditLogService;

  const realtimeService = {
    emitToBranch: (
      _tenantId: string,
      _branchId: string,
      evento: string,
      dado: unknown,
    ) => {
      eventos.push({ evento, dado });
    },
  } as unknown as RealtimeService;

  const service = new CourierDataSubjectService(
    prisma,
    auditLogService,
    realtimeService,
  );

  return { service, chamadas, auditoria, eventos };
}

const PEDIDO = {
  confirmation: TITULAR.name,
  reason: 'Entregador pediu a eliminacao na saida do turno de 30/08/2026.',
};

describe('a fronteira reaproveitada, conferida no boot', () => {
  it('liga inventario, plano de conta e execucao', () => {
    expect(() => validateCourierAnonymizationBoundary()).not.toThrow();

    const inventario = PERSONAL_DATA_MODELS.find(
      (entry) => entry.model === 'Courier',
    );
    const plano = TENANT_OFFBOARDING_PLAN.find(
      (entry) => entry.model === 'Courier',
    );
    expect(inventario?.subject).toBe('COURIER');
    expect(plano?.disposition).toBe('REDACT');

    const executadas = Object.keys(REDACT_COURIER_IDENTITY)
      .filter(
        (campo) =>
          !(COURIER_EXTRA_CLEARED_FIELDS as readonly string[]).includes(campo),
      )
      .sort();
    // A anonimizacao por titular escreve EXATAMENTE o que o encerramento de
    // conta ja declarava. Nao ha segunda fronteira.
    expect(executadas).toEqual([...(plano?.fields ?? [])].sort());
    expect(executadas).toEqual([...(inventario?.fields ?? [])].sort());
  });

  it('a coluna extra e DECLARADA, e a lacuna do inventario esta nomeada', () => {
    const inventario = PERSONAL_DATA_MODELS.find(
      (entry) => entry.model === 'Courier',
    );
    /*
     * `Courier.notes` e texto livre que a equipe escreve SOBRE o entregador — a
     * mesma forma de `CustomerNote.note`, que o inventario declara e o plano de
     * conta manda APAGAR. Aqui ele nao esta declarado. Esta assercao existe
     * para que a lacuna seja um FATO cravado e nao uma frase de relatorio: no
     * dia em que a frente dona do inventario declarar a coluna, este teste
     * reprova e alguem le a decisao de novo.
     */
    expect(inventario?.fields).not.toContain('notes');
    expect(COURIER_EXTRA_CLEARED_FIELDS).toContain('notes');
  });
});

describe('acesso e portabilidade do entregador', () => {
  it('CONTROLE NEGATIVO: nao entrega o dado do CLIENTE junto com o do entregador', async () => {
    const { service } = montar();

    const relatorio = await service.exportPersonalData(OPERADOR, TITULAR.id);
    const documento = JSON.stringify(relatorio);

    expect(documento).not.toContain('Cliente Sintetico Silva');
    expect(documento).not.toContain('(11) 95555-4444');
    expect(documento).not.toContain('Rua Sintetica');
    expect(documento).not.toContain('Bairro Sintetico');
    // A coordenada de chegada e onde o ENTREGADOR estava — e tambem a porta da
    // casa do cliente. Um par de coordenadas reidentifica o endereco sem
    // precisar do texto dele.
    expect(documento).not.toContain('-46.6301');
    expect(documento).not.toContain('-23.5501');

    // E o que E dele continua saindo.
    expect(relatorio.entregas.registros[0].codigo).toBe('#D-1042');
    expect(relatorio.entregas.registros[0].taxaDeEntregaCentavos).toBe(890);
    expect(relatorio.entregas.porSituacao).toEqual({ DELIVERED: 12 });
  });

  it('devolve a posicao do trabalhador e NUNCA o segredo do link', async () => {
    const { service } = montar();

    const relatorio = await service.exportPersonalData(OPERADOR, TITULAR.id);

    expect(relatorio.corridas[0].ultimaPosicao).toEqual({
      latitude: -23.54,
      longitude: -46.62,
      em: CORRIDA_COMPLETA.lastPositionAt,
    });
    // `tokenHash` e a credencial do link de corrida: quem a tiver abre a rota
    // com os enderecos dos clientes do dia.
    expect(JSON.stringify(relatorio)).not.toContain(
      'hash-sintetico-do-link-do-motoboy',
    );
  });

  it('diz no proprio documento que o pedido foi operado pelo restaurante', async () => {
    const { service } = montar();

    const relatorio = await service.exportPersonalData(OPERADOR, TITULAR.id);

    /*
     * O entregador NAO TEM caminho autenticado para pedir este relatorio: a
     * ficha dele nao tem credencial, e o link do portal (`CourierRunToken`,
     * com escritor desde 18/09/2026) e credencial de RELATO da rota, que
     * circula em WhatsApp — nao serve para exercer direitos do titular. Quem
     * receber este arquivo precisa saber que ele nasceu da mao de um operador
     * — um relatorio que se apresentasse como auto-servico mentiria sobre a
     * propria procedencia.
     */
    expect(relatorio.pedidoOperadoPeloRestaurante.aviso).toContain(
      'caminho autenticado',
    );
  });

  it('audita a LEITURA com quem executou, e o recibo sobrevive a redacao', async () => {
    const { service, auditoria } = montar();

    await service.exportPersonalData(OPERADOR, TITULAR.id);

    expect(auditoria).toHaveLength(1);
    const [linha] = auditoria;
    expect(linha.action).toBe('courier.personal_data.exported');
    expect(linha.entity).toBe('Courier');
    expect(linha.userId).toBe(OPERADOR.sub);

    const redigido = redactAuditPayload(
      linha.metadata as never,
    ) as unknown as Record<string, unknown>;
    expect(redigido.deliveriesCount).toBe(1);
    expect(redigido.runsCount).toBe(1);
    expect(redigido.operatedByBranch).toBe(true);
    expect(JSON.stringify(redigido)).not.toContain(AUDIT_REDACTED);
    expect(JSON.stringify(redigido)).not.toContain(TITULAR.name);
    expect(JSON.stringify(redigido)).not.toContain(TITULAR.document);
  });

  it('CONTROLE NEGATIVO: entregador de outra filial nao existe para esta sessao', async () => {
    const { service, auditoria } = montar();

    await expect(
      service.exportPersonalData(
        { ...(OPERADOR as object), branchId: 'filial-2' } as never,
        TITULAR.id,
      ),
    ).rejects.toThrow('Entregador nao encontrado.');
    expect(auditoria).toHaveLength(0);
  });
});

describe('eliminacao = anonimizacao do entregador', () => {
  it('recusa quando a confirmacao nao repete o nome', async () => {
    const { service, chamadas } = montar();

    await expect(
      service.anonymize(OPERADOR, TITULAR.id, {
        ...PEDIDO,
        confirmation: 'Rui',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(
      chamadas.some((c) => c.model === 'courier' && c.op === 'updateMany'),
    ).toBe(false);
  });

  it('recusa sob bloqueio legal — e REGISTRA a recusa', async () => {
    const { service, auditoria, chamadas } = montar({
      holds: [{ id: 'hold-1', reason: 'ordem judicial', expiresAt: null }],
    });

    await expect(
      service.anonymize(OPERADOR, TITULAR.id, PEDIDO),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(auditoria).toHaveLength(1);
    expect(auditoria[0].action).toBe(
      'courier.personal_data.anonymization_blocked_by_legal_hold',
    );
    expect(
      chamadas.some((c) => c.model === 'courier' && c.op === 'updateMany'),
    ).toBe(false);
  });

  it('recusa com entrega em rota', async () => {
    const { service, chamadas } = montar({ inFlight: 1 });

    await expect(
      service.anonymize(OPERADOR, TITULAR.id, PEDIDO),
    ).rejects.toMatchObject({
      response: { code: 'COURIER_ANONYMIZATION_DELIVERY_IN_FLIGHT' },
    });
    // Quem esta com o pedido do cliente na mao precisa continuar tendo nome
    // ate ele chegar.
    expect(
      chamadas.some((c) => c.model === 'courier' && c.op === 'updateMany'),
    ).toBe(false);
  });

  it('recusa quando ele entregou e ainda nao voltou para acertar', async () => {
    const { service, chamadas } = montar({ awaitingReturn: 2 });

    await expect(
      service.anonymize(OPERADOR, TITULAR.id, PEDIDO),
    ).rejects.toMatchObject({
      response: { code: 'COURIER_ANONYMIZATION_AWAITING_RETURN' },
    });
    expect(
      chamadas.some((c) => c.model === 'courier' && c.op === 'updateMany'),
    ).toBe(false);
  });

  it('anonimiza: redige a ficha, tira de operacao e mata o link da corrida', async () => {
    const { service, chamadas, auditoria, eventos } = montar();

    const relatorio = await service.anonymize(OPERADOR, TITULAR.id, PEDIDO);

    const escrita = chamadas.find(
      (c) => c.model === 'courier' && c.op === 'updateMany',
    );
    const args = escrita?.args as {
      where: Record<string, unknown>;
      data: Record<string, unknown>;
    };
    expect(args.where.tenantId).toBe(TENANT);
    expect(args.where.branchId).toBe(FILIAL);
    expect(args.data.name).toBe(ERASED_SUBJECT_NAME);
    expect(args.data.phone).toBeNull();
    expect(args.data.document).toBeNull();
    expect(args.data.plate).toBeNull();
    // A anotacao da equipe sai junto: uma ficha sem nome com "chegou bebado na
    // sexta" ao lado nao anonimizou ninguem.
    expect(args.data.notes).toBeNull();
    /*
     * A FICHA SAI DE OPERACAO. Uma ficha anonimizada que continuasse
     * `AVAILABLE` apareceria na lista de atribuicao do salao como
     * "<eliminado a pedido do titular>", e alguem lhe daria uma entrega.
     */
    expect(args.data.isActive).toBe(false);
    expect(args.data.status).toBe(CourierStatus.OFFLINE);

    // O link vivo continuaria dando acesso ao endereco dos clientes do dia, e
    // guarda a ultima posicao conhecida do trabalhador.
    const apagou = chamadas.find(
      (c) => c.model === 'courierRunToken' && c.op === 'deleteMany',
    );
    expect(apagou).toBeTruthy();
    expect(
      (apagou?.args as { where: Record<string, unknown> }).where.tenantId,
    ).toBe(TENANT);
    expect(relatorio.deletedRows).toEqual({
      CourierRunToken: 1,
      CourierDeliveryTrace: 2,
    });
    const traceDelete = chamadas.find(
      (call) =>
        call.model === 'courierDeliveryTrace' && call.op === 'deleteMany',
    );
    expect(traceDelete?.args).toEqual({
      where: { tenantId: TENANT, branchId: FILIAL, courierId: TITULAR.id },
    });

    const trilha = auditoria.find(
      (linha) => linha.action === 'courier.personal_data.anonymized',
    );
    expect(trilha?.within).toBe(true);
    expect(JSON.stringify(trilha?.metadata)).not.toContain(TITULAR.name);
    expect(JSON.stringify(trilha?.metadata)).not.toContain(TITULAR.phone);

    expect(eventos).toEqual([
      { evento: 'courier.updated', dado: { courierId: TITULAR.id } },
    ]);
    expect(relatorio.remainders.map((r) => r.resource)).toEqual([
      'DeliveryOrder',
      'DeliveryOrder',
    ]);
    expect(relatorio.remainders.map((r) => r.basis)).toEqual([
      'SERVICE_EVIDENCE',
      'FISCAL_OBLIGATION',
    ]);
  });

  it('aborta quando a ficha muda no meio do caminho', async () => {
    const { service } = montar({ redactedCount: 0 });

    await expect(
      service.anonymize(OPERADOR, TITULAR.id, PEDIDO),
    ).rejects.toMatchObject({
      response: { code: 'COURIER_ANONYMIZATION_LOST_RACE' },
    });
  });
});
