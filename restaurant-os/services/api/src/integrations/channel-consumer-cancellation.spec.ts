import {
  ProviderCommandStatus,
  type ProviderCommandType,
} from '@prisma/client';
import {
  resolveConsumerCancellation,
  type ConsumerCancellationCommandRow,
} from './channel-consumer-cancellation';

/**
 * A-04 (auditoria Order, 22/08/2026): CONSUMER_CANCELLATION_REQUESTED sem
 * resposta. O estado que o card e a rota de decisao leem vem de UMA funcao.
 */
const REQUESTED = {
  fullCode: 'CONSUMER_CANCELLATION_REQUESTED',
  at: '2026-08-22T12:00:00.000Z',
  metadata: {
    CANCEL_REASON: 'Pedi errado',
    CANCEL_CODE: '902',
    CANCEL_STAGE: 'PREPARATION',
  },
};

/** Mesmo cast duplo do adapter: o literal entra no enum por migration. */
const commandType = (name: string) => name as unknown as ProviderCommandType;

const command = (
  over: Partial<ConsumerCancellationCommandRow> = {},
): ConsumerCancellationCommandRow => ({
  id: 'cmd-1',
  type: commandType('ACCEPT_CONSUMER_CANCELLATION'),
  status: ProviderCommandStatus.PENDING,
  createdAt: new Date('2026-08-22T12:01:00.000Z'),
  lastError: null,
  abandonReason: null,
  ...over,
});

describe('resolveConsumerCancellation', () => {
  it('sem CONSUMER_CANCELLATION_REQUESTED na linha do tempo nao ha nada a decidir', () => {
    expect(
      resolveConsumerCancellation({
        timeline: [
          { fullCode: 'ASSIGN_DRIVER', at: '2026-08-22T11:00:00.000Z' },
        ],
        commands: [],
        externalStatus: 'CONFIRMED',
      }),
    ).toBeNull();
  });

  it('pedido do cliente sem resposta: PENDING, com motivo/codigo e os botoes liberados', () => {
    expect(
      resolveConsumerCancellation({
        timeline: [REQUESTED],
        commands: [],
        externalStatus: 'CONFIRMED',
      }),
    ).toEqual({
      state: 'PENDING',
      requestedAt: REQUESTED.at,
      reason: 'Pedi errado',
      code: '902',
      stage: 'PREPARATION',
      expiresAt: null,
      decision: null,
      commandStatus: null,
      partnerReason: null,
      canDecide: true,
    });
  });

  it('o prazo so existe se o evento trouxe um; vencido, o parceiro decide sozinho', () => {
    const withDeadline = {
      ...REQUESTED,
      metadata: {
        ...REQUESTED.metadata,
        expiresAt: '2026-08-22T12:10:00.000Z',
      },
    };
    const open = resolveConsumerCancellation({
      timeline: [withDeadline],
      commands: [],
      externalStatus: 'CONFIRMED',
      now: new Date('2026-08-22T12:05:00.000Z'),
    });
    expect(open?.state).toBe('PENDING');
    expect(open?.expiresAt).toBe('2026-08-22T12:10:00.000Z');

    const late = resolveConsumerCancellation({
      timeline: [withDeadline],
      commands: [],
      externalStatus: 'CONFIRMED',
      now: new Date('2026-08-22T12:10:00.000Z'),
    });
    expect(late).toMatchObject({ state: 'EXPIRED', canDecide: false });
  });

  it('decisao no diario (PENDING/IN_FLIGHT/SUCCEEDED) = DECISION_SENT, botoes travados', () => {
    for (const status of [
      ProviderCommandStatus.PENDING,
      ProviderCommandStatus.IN_FLIGHT,
      ProviderCommandStatus.SUCCEEDED,
    ]) {
      expect(
        resolveConsumerCancellation({
          timeline: [REQUESTED],
          commands: [command({ status })],
          externalStatus: 'CONFIRMED',
        }),
      ).toMatchObject({
        state: 'DECISION_SENT',
        decision: 'ACCEPT',
        commandStatus: status,
        canDecide: false,
      });
    }
  });

  it('decisao recusada pelo parceiro (409 = ja decidido) e DECISION_REFUSED com o motivo', () => {
    expect(
      resolveConsumerCancellation({
        timeline: [REQUESTED],
        commands: [
          command({
            type: commandType('DENY_CONSUMER_CANCELLATION'),
            status: ProviderCommandStatus.REJECTED,
            lastError: 'IFOOD_CONSUMER_CANCELLATION_ALREADY_DECIDED: HTTP 409',
          }),
        ],
        externalStatus: 'CONFIRMED',
      }),
    ).toMatchObject({
      state: 'DECISION_REFUSED',
      decision: 'DENY',
      partnerReason: 'IFOOD_CONSUMER_CANCELLATION_ALREADY_DECIDED: HTTP 409',
      canDecide: false,
    });
  });

  it('uma decisao ANTERIOR ao pedido atual nao conta (e um pedido novo do cliente)', () => {
    expect(
      resolveConsumerCancellation({
        timeline: [REQUESTED],
        commands: [
          command({ createdAt: new Date('2026-08-22T11:00:00.000Z') }),
        ],
        externalStatus: 'CONFIRMED',
      }),
    ).toMatchObject({ state: 'PENDING', canDecide: true });
  });

  it('o desfecho publicado pelo parceiro vence o diario: ACCEPTED/DENIED/CAN', () => {
    const denied = resolveConsumerCancellation({
      timeline: [
        REQUESTED,
        {
          fullCode: 'CONSUMER_CANCELLATION_DENIED',
          at: '2026-08-22T12:02:00.000Z',
        },
      ],
      commands: [command()],
      externalStatus: 'CONFIRMED',
    });
    expect(denied).toMatchObject({ state: 'DENIED', canDecide: false });

    const accepted = resolveConsumerCancellation({
      timeline: [
        REQUESTED,
        { fullCode: 'CANCELLED', at: '2026-08-22T12:02:00.000Z' },
      ],
      commands: [],
      externalStatus: 'CANCELLED',
    });
    expect(accepted).toMatchObject({ state: 'ACCEPTED', canDecide: false });
  });

  it('so o ULTIMO pedido do cliente conta: um aceito antes nao esconde o novo', () => {
    const state = resolveConsumerCancellation({
      timeline: [
        { ...REQUESTED, at: '2026-08-22T11:00:00.000Z' },
        {
          fullCode: 'CONSUMER_CANCELLATION_DENIED',
          at: '2026-08-22T11:01:00.000Z',
        },
        REQUESTED,
      ],
      commands: [],
      externalStatus: 'CONFIRMED',
    });
    expect(state).toMatchObject({
      state: 'PENDING',
      requestedAt: REQUESTED.at,
      canDecide: true,
    });
  });
});
