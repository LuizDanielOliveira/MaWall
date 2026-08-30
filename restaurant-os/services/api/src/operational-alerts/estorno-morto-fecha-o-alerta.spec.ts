import { AlertSeverity, AlertStatus, RefundIntentStatus } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { OperationalAlertsService } from './operational-alerts.service';

/**
 * O BOTAO "MARCAR RESOLVIDA" PARA DE MENTIR NO ALERTA DE ESTORNO MORTO.
 *
 * O QUE ACONTECIA. `inspect` nasce com `conditionActive = true` e so desliga
 * essa afirmacao dentro de um `if` por tipo. `PAYMENT_REFUND_DEAD_LETTER` — o
 * unico alerta CRITICAL que o worker de estorno cria — nao tinha ramo nenhum.
 * Entao a causa era declarada ATIVA sempre, inclusive depois de resolvida de
 * verdade, e `resolve` devolvia `{ resolved: false }` deixando o alerta OPEN
 * (o atalho `canCloseAsReviewed` so vale para `CASH_REGISTER_DIFFERENCE`).
 *
 * O operador clicava, era informado de que funcionou, e o cartao continuava la.
 * Nas oito ocorrencias criticas de producao a unica alavanca que se moveu foi
 * "Ignorar", com justificativas do tipo "era teste" e "t" — nao porque o
 * operador fosse desleixado, mas porque era o unico botao com efeito.
 *
 * O QUE ESTAS PROVAS EXIGEM. O ramo le a linha REAL do `RefundIntent`
 * (`entityId` carrega o id em claro) e desliga a causa quando, e somente
 * quando, o intent saiu de `DEAD_LETTER`. Nem antes — senao trocariamos
 * "dispensar" por "resolver", mentira nova no lugar da velha —, nem depois.
 */

const user: JwtPayload = {
  sub: 'user-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  email: 'dono@restaurante.test',
  authVersion: 1,
};

const INTENT_ID = 'refund-morto-1';

function alertaDeEstornoMorto(overrides: Record<string, unknown> = {}) {
  return {
    id: 'alert-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    severity: AlertSeverity.CRITICAL,
    status: AlertStatus.OPEN,
    type: 'PAYMENT_REFUND_DEAD_LETTER',
    title: 'Estorno Pix exige conciliacao',
    message: 'A devolucao automatica esgotou as tentativas.',
    entity: 'RefundIntent',
    entityId: INTENT_ID,
    metadata: { module: 'SYSTEM', attempts: 8 },
    acknowledgedBy: null,
    acknowledgedAt: null,
    resolvedBy: null,
    resolvedAt: null,
    createdAt: new Date('2026-08-27T12:00:00.000Z'),
    updatedAt: new Date('2026-08-27T12:00:00.000Z'),
    ...overrides,
  };
}

type Registro = Record<string, unknown>;

function setup(intentRow: Registro | null) {
  const record = alertaDeEstornoMorto();
  const prisma = {
    operationalAlert: {
      findFirst: jest.fn().mockResolvedValue(record),
      update: jest
        .fn()
        .mockImplementation(({ data }: { data: Registro }) =>
          Promise.resolve({ ...record, ...data }),
        ),
    },
    userRole: {
      findMany: jest.fn().mockResolvedValue([
        {
          role: { permissions: [{ permission: { key: 'bill.view' } }] },
        },
      ]),
    },
    // Tipado, e nao lido com `as` depois: a afirmacao que importa aqui e sobre
    // o ARGUMENTO da consulta (o escopo de tenant e filial), e um cast apagaria
    // justamente o lugar onde o compilador ainda podia discordar.
    refundIntent: {
      findFirst: jest.fn<Promise<Registro | null>, [{ where: Registro }]>(() =>
        Promise.resolve(intentRow),
      ),
    },
  };
  const audit = { create: jest.fn().mockResolvedValue(undefined) };
  const realtime = { emitToBranch: jest.fn() };
  const settings = {
    ensureBranchSettings: jest.fn().mockResolvedValue({
      lowStockAlertEnabled: true,
      lateOrderThresholdMinutes: 10,
      criticalOrderThresholdMinutes: 20,
      occupiedTableAlertMinutes: 90,
      waitingPaymentAlertMinutes: 10,
      dirtyTableAlertMinutes: 10,
      reservationArrivalToleranceMinutes: 10,
      reservationNoShowAfterMinutes: 30,
    }),
  };
  const service = new OperationalAlertsService(
    prisma as never,
    audit as never,
    realtime as never,
    settings as never,
  );
  return { service, prisma, audit };
}

describe('alerta de estorno morto: a causa e verificada, nao presumida', () => {
  it('mantem a causa ativa enquanto o intent segue em DEAD_LETTER', async () => {
    const { service } = setup({
      status: RefundIntentStatus.DEAD_LETTER,
      outcome: null,
      amountCents: 4200,
      attempts: 8,
      lastErrorCode: 'REFUND_PROVIDER_NOT_TERMINAL',
      deadLetteredAt: new Date('2026-08-27T12:00:00.000Z'),
    });

    const contexto = await service.context(user, 'alert-1');

    expect(contexto.conditionActive).toBe(true);
    expect(contexto.details).toMatchObject({
      refundStatus: RefundIntentStatus.DEAD_LETTER,
      amountCents: 4200,
      attempts: 8,
    });
  });

  it('le a linha do estorno escopada por tenant e filial', async () => {
    const { service, prisma } = setup({
      status: RefundIntentStatus.DEAD_LETTER,
      outcome: null,
      amountCents: 4200,
      attempts: 8,
      lastErrorCode: null,
      deadLetteredAt: new Date(),
    });

    await service.context(user, 'alert-1');

    const busca = prisma.refundIntent.findFirst.mock.calls.at(0)?.at(0);
    expect(busca?.where).toMatchObject({
      id: INTENT_ID,
      tenantId: 'tenant-1',
      branchId: 'branch-1',
    });
  });

  it('desliga a causa quando o operador encerrou o estorno sem devolver', async () => {
    const { service } = setup({
      status: RefundIntentStatus.SUCCEEDED,
      outcome: 'NOT_CAPTURED',
      amountCents: 4200,
      attempts: 8,
      lastErrorCode: null,
      deadLetteredAt: null,
    });

    const contexto = await service.context(user, 'alert-1');

    expect(contexto.conditionActive).toBe(false);
  });

  it('desliga a causa quando o estorno voltou para a fila do worker', async () => {
    const { service } = setup({
      status: RefundIntentStatus.PENDING,
      outcome: null,
      amountCents: 4200,
      attempts: 0,
      lastErrorCode: 'REFUND_PROVIDER_NOT_TERMINAL',
      deadLetteredAt: null,
    });

    const contexto = await service.context(user, 'alert-1');

    expect(contexto.conditionActive).toBe(false);
  });

  it('nao trava o alerta quando a linha do estorno nao existe mais', async () => {
    // Sem esta guarda o cartao ficaria imortal: causa ativa para sempre sobre
    // um `entityId` que nao aponta para nada.
    const { service } = setup(null);

    const contexto = await service.context(user, 'alert-1');

    expect(contexto.conditionActive).toBe(false);
  });

  it('ENCERRA DE VERDADE quando o operador clica em resolver e a causa saiu', async () => {
    const { service, audit } = setup({
      status: RefundIntentStatus.SUCCEEDED,
      outcome: 'NOT_CAPTURED',
      amountCents: 4200,
      attempts: 8,
      lastErrorCode: null,
      deadLetteredAt: null,
    });

    const resultado = await service.resolve(user, 'alert-1');

    expect(resultado.resolved).toBe(true);
    expect(resultado.alert.status).toBe(AlertStatus.RESOLVED);
    expect(audit.create).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'alert.resolved' }),
    );
  });

  it('continua recusando encerrar enquanto o dinheiro segue preso', async () => {
    const { service } = setup({
      status: RefundIntentStatus.DEAD_LETTER,
      outcome: null,
      amountCents: 4200,
      attempts: 8,
      lastErrorCode: 'REFUND_PROVIDER_NOT_TERMINAL',
      deadLetteredAt: new Date(),
    });

    const resultado = await service.resolve(user, 'alert-1');

    expect(resultado.resolved).toBe(false);
  });
});
