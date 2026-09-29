import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { IDEMPOTENCY_KEY_PATTERN } from '../domain-events/idempotency-key';
import {
  ACTIVE_INCIDENT_STATUSES,
  AUTO_INCIDENT_RESOLUTIONS,
  COURIER_INCIDENT_KINDS,
  DELIVERY_AFTER_RETURN_AUTHORIZED,
  DELIVERY_INCIDENT_KINDS,
  DELIVERY_INCIDENT_PERMISSIONS,
  DELIVERY_INCIDENT_RENOTIFY_AFTER_MS,
  DELIVERY_INCIDENT_RESOLUTIONS,
  DELIVERY_INCIDENT_STATUSES,
  DELIVERY_INCIDENT_TEXT_RETENTION_DAYS,
  DELIVERY_INCIDENT_UNSEEN_ALERT_AFTER_MS,
  INCIDENT_EVIDENCE_TYPES,
  INCIDENT_RESOLUTIONS_BY_KIND,
  MONEY_PENDING_INCIDENT_KINDS,
  ORDER_PROBLEM_REASON_CODES,
  PAYMENT_INCIDENT_KINDS,
  PUBLIC_TRACKING_ATTEMPT_ENDED,
  RUN_LEVEL_INCIDENT_KINDS,
  SYSTEM_INCIDENT_KINDS,
  courierIncidentIdempotencyKey,
  courierIncidentKeyMismatch,
  deliveryIncidentAttention,
  deliveryIncidentFacts,
  incidentReasonAllowed,
  incidentResolutionAllowed,
  incidentSeverity,
  isActiveIncidentStatus,
  isCourierIncidentKind,
  isDeliveryIncidentKind,
  isRunLevelIncidentKind,
  parseCourierIncidentIdempotencyKey,
  transitionDeliveryIncident,
  type CourierIncidentKeyTarget,
  type DeliveryIncidentEvent,
  type DeliveryIncidentFacts,
  type DeliveryIncidentKind,
  type DeliveryIncidentSeverity,
  type DeliveryIncidentState,
  type DeliveryIncidentStatus,
  type DeliveryIncidentTimestamps,
  type DeliveryIncidentTransition,
} from './delivery-incident';

/**
 * AS OCORRENCIAS DA ENTREGA, provadas sem banco (incremento 4, passo 4.0).
 *
 * O que estes casos fixam antes de existir tabela: o vocabulario que vira
 * CHECK no 4.1, a maquina de estados inteira (cada celula status x evento),
 * os tres fatos independentes que as telas mostram (avisada, vista,
 * resolvida) e a chave de idempotencia por intencao — no MESMO padrao que o
 * kernel da API e o portal aceitam.
 */

// ---------------------------------------------------------------------------
// Taxonomia (§2.2) e decisoes do dono
// ---------------------------------------------------------------------------

describe('taxonomia das ocorrencias (§2.2)', () => {
  it('fixa os tipos do motoboy e do sistema, sem repeticao', () => {
    expect([...COURIER_INCIDENT_KINDS]).toEqual([
      'CUSTOMER_ABSENT',
      'WRONG_ADDRESS',
      'ACCESS_BLOCKED',
      'ORDER_PROBLEM',
      'PAYMENT_PROBLEM',
      'COURIER_UNABLE',
    ]);
    expect([...SYSTEM_INCIDENT_KINDS]).toEqual([
      'PAYMENT_NOT_RECEIVED',
      'PAYMENT_PARTIAL',
      'PAYMENT_CONFLICT',
      'STORE_CANCELLED_IN_ROUTE',
    ]);
    expect(new Set(DELIVERY_INCIDENT_KINDS).size).toBe(
      DELIVERY_INCIDENT_KINDS.length,
    );
    expect(DELIVERY_INCIDENT_KINDS).toHaveLength(10);
    expect([...RUN_LEVEL_INCIDENT_KINDS]).toEqual(['COURIER_UNABLE']);
  });

  it('PAYMENT_* e literal, e o dinheiro pendente e so do sistema', () => {
    expect([...PAYMENT_INCIDENT_KINDS]).toEqual(
      DELIVERY_INCIDENT_KINDS.filter((kind) => kind.startsWith('PAYMENT_')),
    );
    for (const kind of MONEY_PENDING_INCIDENT_KINDS) {
      expect(SYSTEM_INCIDENT_KINDS).toContain(kind);
    }
  });

  it.each([
    ['CUSTOMER_ABSENT', true, true, false],
    ['COURIER_UNABLE', true, true, true],
    ['PAYMENT_CONFLICT', true, false, false],
    ['STORE_CANCELLED_IN_ROUTE', true, false, false],
    ['PIX_ONLINE', false, false, false],
    ['customer_absent', false, false, false],
  ] as const)(
    '%s: tipo=%s, do motoboy=%s, de corrida=%s',
    (value, isKind, isCourier, runLevel) => {
      expect(isDeliveryIncidentKind(value)).toBe(isKind);
      expect(isCourierIncidentKind(value)).toBe(isCourier);
      if (isDeliveryIncidentKind(value)) {
        expect(isRunLevelIncidentKind(value)).toBe(runLevel);
      }
    },
  );

  it.each([
    ['ORDER_PROBLEM', 'DAMAGED', true],
    ['ORDER_PROBLEM', 'ITEM_MISSING', true],
    ['ORDER_PROBLEM', 'CARD_DECLINED', false],
    ['PAYMENT_PROBLEM', 'CARD_DECLINED', true],
    ['PAYMENT_NOT_RECEIVED', 'CUSTOMER_CLAIMS_PAID_ONLINE', true],
    ['PAYMENT_PARTIAL', 'NO_CHANGE', true],
    ['PAYMENT_CONFLICT', 'OTHER', false],
    ['CUSTOMER_ABSENT', 'DAMAGED', false],
    ['CUSTOMER_ABSENT', null, true],
    ['ORDER_PROBLEM', undefined, true],
    ['WRONG_ADDRESS', 'OTHER', false],
  ] as Array<[DeliveryIncidentKind, string | null | undefined, boolean]>)(
    'motivo: %s + %s → %s',
    (kind, reason, ok) => {
      expect(incidentReasonAllowed(kind, reason)).toBe(ok);
    },
  );

  it('os sub-motivos do pedido', () => {
    expect([...ORDER_PROBLEM_REASON_CODES]).toEqual([
      'ITEM_MISSING',
      'WRONG_ITEM',
      'DAMAGED',
      'CUSTOMER_REFUSED',
    ]);
  });

  it('D6: a severidade vem do tipo', () => {
    const expected: Record<DeliveryIncidentKind, DeliveryIncidentSeverity> = {
      CUSTOMER_ABSENT: 'WARNING',
      WRONG_ADDRESS: 'WARNING',
      ACCESS_BLOCKED: 'WARNING',
      ORDER_PROBLEM: 'WARNING',
      PAYMENT_PROBLEM: 'WARNING',
      COURIER_UNABLE: 'CRITICAL',
      PAYMENT_NOT_RECEIVED: 'WARNING',
      PAYMENT_PARTIAL: 'WARNING',
      PAYMENT_CONFLICT: 'CRITICAL',
      STORE_CANCELLED_IN_ROUTE: 'INFO',
    };
    for (const kind of DELIVERY_INCIDENT_KINDS) {
      expect(incidentSeverity(kind)).toBe(expected[kind]);
    }
    // As tres que o dono decidiu, escritas de novo para nao sumirem num refator.
    expect(incidentSeverity('CUSTOMER_ABSENT')).toBe('WARNING');
    expect(incidentSeverity('PAYMENT_CONFLICT')).toBe('CRITICAL');
    expect(incidentSeverity('COURIER_UNABLE')).toBe('CRITICAL');
  });

  it('status ativos sao os do indice unico parcial', () => {
    expect([...DELIVERY_INCIDENT_STATUSES]).toEqual([
      'OPEN',
      'IN_REVIEW',
      'ROUTED',
      'RESOLVED',
      'VOID',
    ]);
    expect([...ACTIVE_INCIDENT_STATUSES]).toEqual([
      'OPEN',
      'IN_REVIEW',
      'ROUTED',
    ]);
    expect(isActiveIncidentStatus('RESOLVED')).toBe(false);
    expect(isActiveIncidentStatus('VOID')).toBe(false);
  });

  it('as decisoes do dono ficam fixadas como constantes (D6, D8, D9, D10, D12, D13)', () => {
    expect(DELIVERY_INCIDENT_UNSEEN_ALERT_AFTER_MS).toBe(2 * 60 * 1000);
    expect(DELIVERY_INCIDENT_RENOTIFY_AFTER_MS).toBe(30 * 1000);
    expect(DELIVERY_INCIDENT_PERMISSIONS).toEqual({
      list: 'delivery.view',
      detail: 'delivery.view',
      seen: 'delivery.view',
      instruction: 'delivery.dispatch',
      RETRY_NOW: 'delivery.dispatch',
      RETURN_TO_STORE: 'delivery.dispatch',
      NO_ACTION: 'delivery.dispatch',
      ROUTE: 'delivery.dispatch',
      CLOSE_WITH_EVIDENCE: 'delivery.dispatch',
      destination: 'delivery.dispatch',
      cancel: 'delivery.cancel',
    });
    expect(DELIVERY_AFTER_RETURN_AUTHORIZED).toBe('ALLOWED');
    expect(DELIVERY_INCIDENT_TEXT_RETENTION_DAYS).toBe(90);
    expect(PUBLIC_TRACKING_ATTEMPT_ENDED).toEqual({
      status: 'ENTREGA_NAO_CONCLUIDA',
      text: 'Não conseguimos entregar; a loja vai falar com você',
    });
    expect([...INCIDENT_EVIDENCE_TYPES]).toEqual([
      'refundIntent',
      'paymentReversal',
      'stockMovement',
      'cashMovement',
      'payment',
    ]);
    expect(INCIDENT_EVIDENCE_TYPES).not.toContain('photo');
  });
});

describe('resolucoes por tipo (§2.5, D14)', () => {
  it('dinheiro pendente so fecha com a conta quitada ou com prova', () => {
    for (const kind of MONEY_PENDING_INCIDENT_KINDS) {
      expect([...INCIDENT_RESOLUTIONS_BY_KIND[kind]]).toEqual([
        'PAYMENT_SETTLED',
        'CLOSE_WITH_EVIDENCE',
      ]);
      expect(incidentResolutionAllowed(kind, 'DELIVERED')).toBe(false);
      expect(incidentResolutionAllowed(kind, 'NO_ACTION')).toBe(false);
    }
  });

  it('nenhuma PAYMENT_* fecha com NO_ACTION; nenhuma outra fecha com PAYMENT_SETTLED', () => {
    for (const kind of DELIVERY_INCIDENT_KINDS) {
      const payment = (PAYMENT_INCIDENT_KINDS as readonly string[]).includes(
        kind,
      );
      if (payment) {
        expect(incidentResolutionAllowed(kind, 'NO_ACTION')).toBe(false);
      } else {
        expect(incidentResolutionAllowed(kind, 'PAYMENT_SETTLED')).toBe(false);
      }
      // Toda ocorrencia tem ao menos uma saida.
      expect(INCIDENT_RESOLUTIONS_BY_KIND[kind].length).toBeGreaterThan(0);
    }
    // O relato do motoboy sobre pagamento fecha quando a entrega se conclui.
    expect(incidentResolutionAllowed('PAYMENT_PROBLEM', 'DELIVERED')).toBe(
      true,
    );
  });

  it('D14: motoboy impossibilitado — seguir, voltar com tudo, ou nada a fazer; sem transferencia', () => {
    expect([...INCIDENT_RESOLUTIONS_BY_KIND.COURIER_UNABLE]).toEqual([
      'RETRY_NOW',
      'RETURN_TO_STORE',
      'NO_ACTION',
    ]);
  });

  it('cada lista so usa resolucoes do vocabulario', () => {
    for (const kind of DELIVERY_INCIDENT_KINDS) {
      for (const resolution of INCIDENT_RESOLUTIONS_BY_KIND[kind]) {
        expect(DELIVERY_INCIDENT_RESOLUTIONS).toContain(resolution);
      }
    }
    expect([...AUTO_INCIDENT_RESOLUTIONS]).toEqual([
      'DELIVERED',
      'PAYMENT_SETTLED',
    ]);
  });
});

// ---------------------------------------------------------------------------
// Maquina de estados (§2.2) — a matriz inteira
// ---------------------------------------------------------------------------

describe('transitionDeliveryIncident — a matriz status x evento', () => {
  type Expected =
    { to: DeliveryIncidentStatus; changed: boolean; entry: string } | 'REFUSED';
  const events: Record<string, DeliveryIncidentEvent> = {
    SEEN: { type: 'SEEN' },
    INSTRUCTION: { type: 'INSTRUCTION' },
    ROUTE: { type: 'ROUTE' },
    RESOLVE: { type: 'RESOLVE', resolution: 'NO_ACTION' },
    REOPEN: { type: 'REOPEN', kind: 'CUSTOMER_ABSENT' },
  };
  const stay = (status: DeliveryIncidentStatus, entry: string): Expected => ({
    to: status,
    changed: false,
    entry,
  });
  const go = (to: DeliveryIncidentStatus, entry: string): Expected => ({
    to,
    changed: true,
    entry,
  });
  const matrix: Record<DeliveryIncidentStatus, Record<string, Expected>> = {
    OPEN: {
      SEEN: go('IN_REVIEW', 'SEEN'),
      INSTRUCTION: go('IN_REVIEW', 'INSTRUCTION'),
      ROUTE: go('ROUTED', 'ROUTED'),
      RESOLVE: go('RESOLVED', 'RESOLVED'),
      REOPEN: 'REFUSED',
    },
    IN_REVIEW: {
      SEEN: stay('IN_REVIEW', 'SEEN'),
      INSTRUCTION: stay('IN_REVIEW', 'INSTRUCTION'),
      ROUTE: go('ROUTED', 'ROUTED'),
      RESOLVE: go('RESOLVED', 'RESOLVED'),
      REOPEN: 'REFUSED',
    },
    ROUTED: {
      SEEN: stay('ROUTED', 'SEEN'),
      INSTRUCTION: stay('ROUTED', 'INSTRUCTION'),
      ROUTE: 'REFUSED',
      RESOLVE: go('RESOLVED', 'RESOLVED'),
      REOPEN: 'REFUSED',
    },
    RESOLVED: {
      SEEN: stay('RESOLVED', 'SEEN'),
      INSTRUCTION: 'REFUSED',
      ROUTE: 'REFUSED',
      RESOLVE: 'REFUSED',
      // Resolvida com NO_ACTION: so RETRY_NOW reabre (ver abaixo).
      REOPEN: 'REFUSED',
    },
    VOID: {
      SEEN: stay('VOID', 'SEEN'),
      INSTRUCTION: 'REFUSED',
      ROUTE: 'REFUSED',
      RESOLVE: 'REFUSED',
      REOPEN: 'REFUSED',
    },
  };
  const cells = DELIVERY_INCIDENT_STATUSES.flatMap((status) =>
    Object.keys(events).map((event) => ({
      status,
      event,
      expected: matrix[status][event],
    })),
  );

  it('cobre as 25 celulas', () => {
    expect(cells).toHaveLength(25);
  });

  it.each(cells)('$status + $event', ({ status, event, expected }) => {
    const current: DeliveryIncidentState = {
      status,
      kind: 'CUSTOMER_ABSENT',
      resolution: status === 'RESOLVED' ? 'NO_ACTION' : null,
    };
    const result = transitionDeliveryIncident(current, events[event]);
    if (expected === 'REFUSED') {
      if (result.ok) throw new Error(`esperava recusa em ${status}+${event}`);
      expect(result.refusal).toMatchObject({
        status: 409,
        code: 'DELIVERY_INCIDENT_TRANSITION',
        from: status,
        event: events[event].type,
      });
      expect(result.refusal.message.length).toBeGreaterThan(10);
      return;
    }
    const expectedResult: DeliveryIncidentTransition = {
      ok: true,
      status: expected.to,
      changed: expected.changed,
      entry: expected.entry as Extract<
        DeliveryIncidentTransition,
        { ok: true }
      >['entry'],
    };
    expect(result).toEqual(expectedResult);
  });

  const reopenCases: Array<{
    name: string;
    current: DeliveryIncidentState;
    event: DeliveryIncidentEvent;
    ok: boolean;
  }> = [
    {
      name: 'novo relato do mesmo tipo depois de RETRY_NOW reabre (REPEATED)',
      current: {
        status: 'RESOLVED',
        kind: 'CUSTOMER_ABSENT',
        resolution: 'RETRY_NOW',
      },
      event: { type: 'REOPEN', kind: 'CUSTOMER_ABSENT' },
      ok: true,
    },
    {
      name: 'outro tipo depois de RETRY_NOW nao reabre',
      current: {
        status: 'RESOLVED',
        kind: 'CUSTOMER_ABSENT',
        resolution: 'RETRY_NOW',
      },
      event: { type: 'REOPEN', kind: 'ACCESS_BLOCKED' },
      ok: false,
    },
    {
      name: 'resolvida por entrega nao reabre',
      current: {
        status: 'RESOLVED',
        kind: 'CUSTOMER_ABSENT',
        resolution: 'DELIVERED',
      },
      event: { type: 'REOPEN', kind: 'CUSTOMER_ABSENT' },
      ok: false,
    },
    {
      name: 'volta autorizada nao reabre',
      current: {
        status: 'RESOLVED',
        kind: 'WRONG_ADDRESS',
        resolution: 'RETURN_TO_STORE',
      },
      event: { type: 'REOPEN', kind: 'WRONG_ADDRESS' },
      ok: false,
    },
  ];

  it.each(reopenCases)('$name', ({ current, event, ok }) => {
    const result = transitionDeliveryIncident(current, event);
    if (ok) {
      expect(result).toEqual({
        ok: true,
        status: 'OPEN',
        changed: true,
        entry: 'REPEATED',
      });
    } else {
      expect(result).toMatchObject({
        ok: false,
        refusal: { code: 'DELIVERY_INCIDENT_TRANSITION', from: 'RESOLVED' },
      });
    }
  });

  const resolveCases: Array<{
    name: string;
    kind: DeliveryIncidentKind;
    status: DeliveryIncidentStatus;
    resolution: Extract<
      DeliveryIncidentEvent,
      { type: 'RESOLVE' }
    >['resolution'];
    entry: 'RESOLVED' | 'AUTO_RESOLVED' | 'REFUSED';
  }> = [
    {
      name: 'entrega concluida encerra o "cliente nao atende" sozinha',
      kind: 'CUSTOMER_ABSENT',
      status: 'OPEN',
      resolution: 'DELIVERED',
      entry: 'AUTO_RESOLVED',
    },
    {
      name: 'conta quitada encerra o nao recebido sozinha',
      kind: 'PAYMENT_NOT_RECEIVED',
      status: 'ROUTED',
      resolution: 'PAYMENT_SETTLED',
      entry: 'AUTO_RESOLVED',
    },
    {
      name: 'prova fecha o conflito encaminhado',
      kind: 'PAYMENT_CONFLICT',
      status: 'ROUTED',
      resolution: 'CLOSE_WITH_EVIDENCE',
      entry: 'RESOLVED',
    },
    {
      name: 'destino corrigido encerra o endereco errado',
      kind: 'WRONG_ADDRESS',
      status: 'IN_REVIEW',
      resolution: 'ADDRESS_CORRECTED',
      entry: 'RESOLVED',
    },
    {
      name: 'a loja autoriza a volta com a mercadoria',
      kind: 'ORDER_PROBLEM',
      status: 'IN_REVIEW',
      resolution: 'RETURN_TO_STORE',
      entry: 'RESOLVED',
    },
    {
      name: 'NO_ACTION nao apaga pagamento parcial',
      kind: 'PAYMENT_PARTIAL',
      status: 'IN_REVIEW',
      resolution: 'NO_ACTION',
      entry: 'REFUSED',
    },
    {
      name: 'NO_ACTION nao apaga o relato de pagamento do motoboy',
      kind: 'PAYMENT_PROBLEM',
      status: 'OPEN',
      resolution: 'NO_ACTION',
      entry: 'REFUSED',
    },
    {
      name: '"entregue" nao e "pago"',
      kind: 'PAYMENT_NOT_RECEIVED',
      status: 'OPEN',
      resolution: 'DELIVERED',
      entry: 'REFUSED',
    },
    {
      name: 'corrida impossibilitada nao fecha por entrega de uma parada',
      kind: 'COURIER_UNABLE',
      status: 'OPEN',
      resolution: 'DELIVERED',
      entry: 'REFUSED',
    },
    {
      name: 'conta quitada nao descreve cliente ausente',
      kind: 'CUSTOMER_ABSENT',
      status: 'OPEN',
      resolution: 'PAYMENT_SETTLED',
      entry: 'REFUSED',
    },
  ];

  it.each(resolveCases)('$name', ({ kind, status, resolution, entry }) => {
    const result = transitionDeliveryIncident(
      { status, kind, resolution: null },
      { type: 'RESOLVE', resolution },
    );
    if (entry === 'REFUSED') {
      expect(result).toMatchObject({
        ok: false,
        refusal: {
          status: 409,
          code: 'DELIVERY_INCIDENT_TRANSITION',
          from: status,
          event: 'RESOLVE',
        },
      });
      return;
    }
    expect(result).toEqual({
      ok: true,
      status: 'RESOLVED',
      changed: true,
      entry,
    });
  });

  it('a recusa nao carrega nada alem de codigo, estado, evento e mensagem', () => {
    const result = transitionDeliveryIncident(
      { status: 'RESOLVED', kind: 'CUSTOMER_ABSENT', resolution: 'NO_ACTION' },
      { type: 'INSTRUCTION' },
    );
    if (result.ok) throw new Error('esperava recusa');
    expect(Object.keys(result.refusal).sort()).toEqual([
      'code',
      'event',
      'from',
      'message',
      'status',
    ]);
    expect(result.refusal.message).toBe('Esta ocorrência já foi encerrada.');
  });

  it('a mensagem da resolucao recusada so fala de pagamento quando a ocorrencia e de pagamento', () => {
    const message = (
      kind: DeliveryIncidentKind,
      resolution: Extract<
        DeliveryIncidentEvent,
        { type: 'RESOLVE' }
      >['resolution'],
    ) => {
      const result = transitionDeliveryIncident(
        { status: 'OPEN', kind, resolution: null },
        { type: 'RESOLVE', resolution },
      );
      return result.ok ? null : result.refusal.message;
    };
    expect(message('PAYMENT_PARTIAL', 'NO_ACTION')).toBe(
      'Pendência de pagamento só se encerra com a conta quitada ou com o comprovante.',
    );
    expect(message('PAYMENT_PROBLEM', 'NO_ACTION')).toBe(
      'Pendência de pagamento só se encerra com a conta quitada ou com o comprovante.',
    );
    expect(message('CUSTOMER_ABSENT', 'PAYMENT_SETTLED')).toBe(
      'Esta ocorrência não se encerra desta forma.',
    );
    expect(message('COURIER_UNABLE', 'DELIVERED')).toBe(
      'Esta ocorrência não se encerra desta forma.',
    );
  });
});

// ---------------------------------------------------------------------------
// Os fatos das telas (§2.2, INC01, INC04)
// ---------------------------------------------------------------------------

describe('deliveryIncidentFacts — avisada, vista e resolvida sao tres fatos', () => {
  const t0 = new Date('2026-09-27T20:00:00.000Z');
  const at = (seconds: number) => new Date(t0.getTime() + seconds * 1000);
  const base: DeliveryIncidentTimestamps = {
    status: 'OPEN',
    notifiedAt: null,
    seenAt: null,
    instructionSeq: 0,
    instructionAt: null,
    instructionFetchedAt: null,
    instructionAckAt: null,
    resolution: null,
    resolvedAt: null,
  };
  const facts = (
    overrides: Partial<DeliveryIncidentFacts>,
  ): DeliveryIncidentFacts => ({
    notified: false,
    seen: false,
    routed: false,
    resolved: false,
    courierStage: 'SENT',
    instruction: null,
    resolution: null,
    ...overrides,
  });

  const cases: Array<{
    name: string;
    incident: Partial<DeliveryIncidentTimestamps>;
    expected: DeliveryIncidentFacts;
  }> = [
    {
      name: 'gravada e ainda nao emitida: "Enviado a loja"',
      incident: {},
      expected: facts({}),
    },
    {
      name: 'emitida para a sala: "Loja avisada"',
      incident: { notifiedAt: at(1) },
      expected: facts({ notified: true, courierStage: 'NOTIFIED' }),
    },
    {
      name: 'vista antes de o aviso ser carimbado: vista nao implica avisada',
      incident: { status: 'IN_REVIEW', seenAt: at(2) },
      expected: facts({ seen: true, courierStage: 'SEEN' }),
    },
    {
      name: 'avisada e vista: "Em analise pela loja"',
      incident: { status: 'IN_REVIEW', notifiedAt: at(1), seenAt: at(5) },
      expected: facts({ notified: true, seen: true, courierStage: 'SEEN' }),
    },
    {
      name: 'encaminhada sem ninguem ter aberto: "A loja esta resolvendo"',
      incident: { status: 'ROUTED', notifiedAt: at(1) },
      expected: facts({ notified: true, routed: true, courierStage: 'ROUTED' }),
    },
    {
      name: 'resolvida pela entrega sem nunca ter sido vista',
      incident: {
        status: 'RESOLVED',
        notifiedAt: at(1),
        resolution: 'DELIVERED',
        resolvedAt: at(90),
      },
      expected: facts({
        notified: true,
        resolved: true,
        courierStage: 'RESOLVED',
        resolution: { code: 'DELIVERED', at: at(90).toISOString() },
      }),
    },
    {
      name: 'anulada',
      incident: { status: 'VOID', notifiedAt: at(1) },
      expected: facts({ notified: true, courierStage: 'VOID' }),
    },
    {
      name: 'instrucao enviada: "Enviada"',
      incident: {
        status: 'IN_REVIEW',
        notifiedAt: at(1),
        seenAt: at(5),
        instructionSeq: 1,
        instructionAt: at(10),
      },
      expected: facts({
        notified: true,
        seen: true,
        courierStage: 'SEEN',
        instruction: {
          seq: 1,
          sentAt: at(10).toISOString(),
          fetched: false,
          acked: false,
          ackedAt: null,
          staffStage: 'SENT',
        },
      }),
    },
    {
      name: 'instrucao lida pelo portal: "Recebida no celular"',
      incident: {
        status: 'IN_REVIEW',
        seenAt: at(5),
        instructionSeq: 1,
        instructionAt: at(10),
        instructionFetchedAt: at(12),
      },
      expected: facts({
        seen: true,
        courierStage: 'SEEN',
        instruction: {
          seq: 1,
          sentAt: at(10).toISOString(),
          fetched: true,
          acked: false,
          ackedAt: null,
          staffStage: 'FETCHED',
        },
      }),
    },
    {
      name: '"Entendi": "Vista pelo entregador"',
      incident: {
        status: 'IN_REVIEW',
        seenAt: at(5),
        instructionSeq: 1,
        instructionAt: at(10),
        instructionFetchedAt: at(12),
        instructionAckAt: at(20),
      },
      expected: facts({
        seen: true,
        courierStage: 'SEEN',
        instruction: {
          seq: 1,
          sentAt: at(10).toISOString(),
          fetched: true,
          acked: true,
          ackedAt: at(20).toISOString(),
          staffStage: 'ACKED',
        },
      }),
    },
    {
      name: 'o "Entendi" nao implica a leitura carimbada',
      incident: {
        status: 'IN_REVIEW',
        seenAt: at(5),
        instructionSeq: 1,
        instructionAt: at(10),
        instructionAckAt: at(20),
      },
      expected: facts({
        seen: true,
        courierStage: 'SEEN',
        instruction: {
          seq: 1,
          sentAt: at(10).toISOString(),
          fetched: false,
          acked: true,
          ackedAt: at(20).toISOString(),
          staffStage: 'ACKED',
        },
      }),
    },
    {
      name: 'instrucao nova nao herda leitura nem "Entendi" da anterior',
      incident: {
        status: 'IN_REVIEW',
        seenAt: at(5),
        instructionSeq: 2,
        instructionAt: at(60),
        instructionFetchedAt: at(12),
        instructionAckAt: at(20),
      },
      expected: facts({
        seen: true,
        courierStage: 'SEEN',
        instruction: {
          seq: 2,
          sentAt: at(60).toISOString(),
          fetched: false,
          acked: false,
          ackedAt: null,
          staffStage: 'SENT',
        },
      }),
    },
  ];

  it.each(cases)('$name', ({ incident, expected }) => {
    expect(deliveryIncidentFacts({ ...base, ...incident })).toEqual(expected);
  });
});

describe('deliveryIncidentAttention — o detector (§2.6, D6)', () => {
  const createdAt = new Date('2026-09-27T20:00:00.000Z');
  const after = (ms: number) => new Date(createdAt.getTime() + ms);
  const incident = {
    status: 'OPEN' as DeliveryIncidentStatus,
    createdAt,
    notifiedAt: null as Date | null,
    seenAt: null as Date | null,
  };

  it.each([
    {
      name: '29 s sem aviso',
      ms: 29_999,
      over: {},
      renotify: false,
      unattended: false,
    },
    {
      name: '30 s sem aviso: reemite',
      ms: 30_000,
      over: {},
      renotify: true,
      unattended: false,
    },
    {
      name: 'avisada nao reemite',
      ms: 60_000,
      over: { notifiedAt: after(1_000) },
      renotify: false,
      unattended: false,
    },
    {
      name: 'avisada e sem ciencia ha 2 min: alerta',
      ms: 120_000,
      over: { notifiedAt: after(1_000) },
      renotify: false,
      unattended: true,
    },
    {
      name: 'vista nao alerta',
      ms: 600_000,
      over: { notifiedAt: after(1_000), seenAt: after(5_000) },
      renotify: false,
      unattended: false,
    },
    {
      name: 'encaminhada sem ciencia ainda alerta',
      ms: 600_000,
      over: {
        status: 'ROUTED' as DeliveryIncidentStatus,
        notifiedAt: after(1_000),
      },
      renotify: false,
      unattended: true,
    },
    {
      name: 'resolvida nao pede atencao',
      ms: 600_000,
      over: { status: 'RESOLVED' as DeliveryIncidentStatus },
      renotify: false,
      unattended: false,
    },
  ])('$name', ({ ms, over, renotify, unattended }) => {
    expect(
      deliveryIncidentAttention({ ...incident, ...over }, after(ms)),
    ).toEqual({ renotify, unattended });
  });
});

// ---------------------------------------------------------------------------
// Idempotencia por intencao (§2.4, INC05)
// ---------------------------------------------------------------------------

describe('a chave do relato — courier.v2.incident.<run|legacy>.<entrega|run>.<tentativa>.<intencao>', () => {
  const RUN = '6f1c2d3e-4b5a-4c6d-8e7f-9a0b1c2d3e4f';
  const DELIVERY = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
  const INTENT = '9f86d081884c7d659a2feaa0c55ad015';

  it('usa o MESMO padrao no kernel da API e no portal do motoboy', () => {
    const menuApi = readFileSync(
      join(__dirname, '../../../../apps/menu/src/courier/api.ts'),
      'utf8',
    );
    const declared =
      /export const IDEMPOTENCY_KEY_PATTERN = (\/.+\/[a-z]*);/u.exec(menuApi);
    expect(declared?.[1]).toBe(String(IDEMPOTENCY_KEY_PATTERN));
  });

  const targets: Array<{
    name: string;
    target: CourierIncidentKeyTarget;
    key: string;
  }> = [
    {
      name: 'parada de corrida persistida',
      target: {
        runId: RUN,
        deliveryId: DELIVERY,
        attempt: 2,
        intentId: INTENT,
      },
      key: `courier.v2.incident.${RUN}.${DELIVERY}.2.${INTENT}`,
    },
    {
      name: 'corrida legada, tentativa legada',
      target: {
        runId: null,
        deliveryId: DELIVERY,
        attempt: 0,
        intentId: INTENT,
      },
      key: `courier.v2.incident.legacy.${DELIVERY}.0.${INTENT}`,
    },
    {
      name: 'ocorrencia de nivel corrida (motoboy impossibilitado)',
      target: { runId: RUN, deliveryId: null, attempt: 1, intentId: INTENT },
      key: `courier.v2.incident.${RUN}.run.1.${INTENT}`,
    },
    {
      name: 'intencao do fallback sem crypto (base36)',
      target: {
        runId: RUN,
        deliveryId: DELIVERY,
        attempt: 12,
        intentId: 'mg2x9k1a0zq4w8e7r6t5y4u3i2',
      },
      key: `courier.v2.incident.${RUN}.${DELIVERY}.12.mg2x9k1a0zq4w8e7r6t5y4u3i2`,
    },
  ];

  it.each(targets)(
    '$name: monta, cabe no padrao e le de volta',
    ({ target, key }) => {
      const built = courierIncidentIdempotencyKey(target);
      expect(built).toBe(key);
      expect(IDEMPOTENCY_KEY_PATTERN.test(built)).toBe(true);
      expect(built.length).toBeLessThanOrEqual(200);
      expect(parseCourierIncidentIdempotencyKey(built)).toEqual(target);
      expect(courierIncidentKeyMismatch(built, target)).toBeNull();
    },
  );

  it('com uuids e intencao de 128 bits fica perto de 130 caracteres (§2.4)', () => {
    const key = courierIncidentIdempotencyKey({
      runId: RUN,
      deliveryId: DELIVERY,
      attempt: 3,
      intentId: INTENT,
    });
    // 20 (prefixo + ponto) + 36 + 1 + 36 + 1 + 1 + 1 + 32.
    expect(key.length).toBe(128);
  });

  it.each([
    ['runId reservado', { runId: 'legacy' }],
    ['deliveryId reservado', { deliveryId: 'run' }],
    ['id com ponto', { deliveryId: 'a.b' }],
    ['id vazio', { runId: '' }],
    ['tentativa negativa', { attempt: -1 }],
    ['tentativa fracionada', { attempt: 1.5 }],
    ['intencao curta', { intentId: 'abc' }],
    ['intencao com ponto', { intentId: '9f86d081.84c7d659' }],
    [
      'chave acima de 200',
      {
        runId: 'r'.repeat(64),
        deliveryId: 'd'.repeat(64),
        intentId: 'i'.repeat(64),
      },
    ],
  ] as Array<[string, Partial<CourierIncidentKeyTarget>]>)(
    'recusa montar: %s',
    (_label, override) => {
      expect(() =>
        courierIncidentIdempotencyKey({
          runId: RUN,
          deliveryId: DELIVERY,
          attempt: 1,
          intentId: INTENT,
          ...override,
        }),
      ).toThrow(TypeError);
    },
  );

  it.each([
    ['outro comando v2', `courier.v2.deliver.${RUN}.${DELIVERY}.1.${INTENT}`],
    ['chave v1 do portal de hoje', `courier.delivered.${DELIVERY}`],
    ['segmento a mais', `courier.v2.incident.${RUN}.${DELIVERY}.1.x.${INTENT}`],
    ['segmento a menos', `courier.v2.incident.${RUN}.1.${INTENT}`],
    [
      'tentativa com zero a esquerda',
      `courier.v2.incident.${RUN}.${DELIVERY}.01.${INTENT}`,
    ],
    ['tentativa texto', `courier.v2.incident.${RUN}.${DELIVERY}.x.${INTENT}`],
    ['intencao curta', `courier.v2.incident.${RUN}.${DELIVERY}.1.abc`],
    ['espaco', `courier.v2.incident.${RUN}.${DELIVERY}.1.${INTENT} `],
    [
      'acima de 200',
      `courier.v2.incident.${'r'.repeat(80)}.${'d'.repeat(80)}.1.${INTENT}`,
    ],
  ])('nao le: %s', (_label, key) => {
    expect(parseCourierIncidentIdempotencyKey(key)).toBeNull();
  });

  it('chave e corpo tem de dizer a mesma intencao e o mesmo alvo', () => {
    const target: CourierIncidentKeyTarget = {
      runId: RUN,
      deliveryId: DELIVERY,
      attempt: 2,
      intentId: INTENT,
    };
    const key = courierIncidentIdempotencyKey(target);
    const mismatch = {
      status: 400,
      code: 'IDEMPOTENCY_KEY_INTENT_MISMATCH',
      message: 'A chave de idempotência não corresponde a este envio.',
    };
    expect(courierIncidentKeyMismatch(key, target)).toBeNull();
    for (const body of [
      { ...target, intentId: 'ffffffffffffffffffffffffffffffff' },
      { ...target, attempt: 3 },
      { ...target, deliveryId: null },
      { ...target, runId: null },
    ]) {
      const refusal = courierIncidentKeyMismatch(key, body);
      expect(refusal).toEqual(mismatch);
      // Nada da chave nem do corpo volta na recusa.
      expect(JSON.stringify(refusal)).not.toContain(INTENT);
      expect(JSON.stringify(refusal)).not.toContain(RUN);
    }
    expect(courierIncidentKeyMismatch('lixo', target)).toEqual(mismatch);
  });
});
