import { PaymentMethod } from '@prisma/client';
import type { PointOrderSnapshot, PointOrderStatus } from './point-orders.port';
import {
  dispatchRetryDecision,
  declineReasonOf,
  isTerminalPostBlockedMark,
  lancamentoDaOrder,
  notSentReasonOf,
  orderViuDinheiro,
  TERMINAL_DISPATCH_RETRY_AT_MS,
  TERMINAL_DISPATCH_LAST_RETRY_LEAD_MS,
  TERMINAL_DISPATCH_RETRY_CUTOFF_MS,
  TERMINAL_PAYMENT_UNVERIFIED,
  TERMINAL_PROVIDER_SILENT_GRACE_MS,
  terminalAttentionOf,
  terminalCancelGateOf,
  terminalClosedVerdictOf,
  terminalHintOf,
  terminalMarkMayReplace,
  terminalPhaseOf,
  terminalTransition,
  type TerminalOrderRow,
  type TerminalTransition,
} from './terminal-charge-machine';
import {
  POINT_ORDER_ERROR_KINDS,
  POINT_ORDER_STATUSES,
} from './point-orders.port';

/**
 * MAQ — a maquina da cobranca Orders, sem Postgres.
 *
 * A tabela inteira estado x evento mora aqui (S30): cada posto gravado contra
 * cada retrato que o provedor pode devolver, inclusive os proibidos. Um aviso
 * fora de ordem que regredisse a fase faria a tela voltar de "aproxime o
 * cartao" para "enviado" e, pior, uma linha paga voltar a ser cobravel.
 */

const AGORA = new Date('2026-10-16T20:41:00.000Z');
const CHARGE = 'charge-maq-0001';

function linha(parcial: Partial<TerminalOrderRow> = {}): TerminalOrderRow & {
  id: string;
} {
  return {
    id: CHARGE,
    status: 'PENDING',
    amountCents: 5_400,
    providerChargeId: null,
    settleError: null,
    createdAt: new Date(AGORA.getTime() - 30_000),
    terminalIntentId: 'ORD01',
    terminalOrderStatus: 'created',
    terminalOrderDetail: null,
    terminalOrderVersion: null,
    terminalDispatchedAt: new Date(AGORA.getTime() - 20_000),
    terminalDispatchAttempts: 1,
    terminalCancelRequestedAt: null,
    terminalProviderExpiresAt: new Date(AGORA.getTime() + 240_000),
    terminalReviewVerdict: null,
    ...parcial,
  };
}

function retrato(
  status: PointOrderStatus,
  parcial: {
    statusDetail?: string | null;
    paymentDetail?: string | null;
    paidCents?: number | null;
    referenceId?: string | null;
    methodType?: string | null;
    version?: number | null;
    externalReference?: string;
  } = {},
): PointOrderSnapshot {
  const comPagamento = status !== 'created';
  return {
    orderId: 'ORD01',
    status,
    statusDetail: parcial.statusDetail ?? null,
    version: parcial.version ?? null,
    externalReference: parcial.externalReference ?? CHARGE,
    terminalId: 'NEWLAND_N950__SBX0000001',
    createdAt: '2026-10-16T20:40:00.000Z',
    expiresAt: '2026-10-16T20:45:00.000Z',
    payment: comPagamento
      ? {
          transactionId: 'PAY01',
          referenceId:
            parcial.referenceId === undefined
              ? status === 'processed' || status === 'refunded'
                ? '12345678'
                : null
              : parcial.referenceId,
          amountCents: 5_400,
          paidCents:
            parcial.paidCents === undefined
              ? status === 'processed'
                ? 5_400
                : null
              : parcial.paidCents,
          refundedCents: null,
          status,
          statusDetail: parcial.paymentDetail ?? null,
          methodId: 'debvisa',
          methodType:
            parcial.methodType === undefined
              ? 'debit_card'
              : parcial.methodType,
          installments: 1,
          last4: '1234',
        }
      : null,
  };
}

describe('terminal-charge-machine (MAQ)', () => {
  it.each(['FAILED', 'CANCELLED', 'EXPIRED'])(
    'devolucao tardia confirmada em %s e REFUNDED sem inventar lancamento',
    (status) => {
      expect(
        terminalPhaseOf(
          linha({
            status,
            terminalOrderStatus: 'refunded',
            providerChargeId: '12345678',
          }),
          AGORA,
        ),
      ).toBe('REFUNDED');
    },
  );
  describe('[S30] tabela inteira: posto gravado x retrato do provedor', () => {
    const POSTOS_VIVOS: (string | null)[] = [
      null,
      'created',
      'at_terminal',
      'action_required',
    ];
    const RETRATOS: PointOrderStatus[] = [
      'created',
      'at_terminal',
      'action_required',
      'processed',
      'failed',
      'canceled',
      'expired',
    ];
    const posto = (estado: string | null): number =>
      estado === null
        ? -1
        : (({ created: 0, at_terminal: 1, action_required: 2 } as const)[
            estado as 'created'
          ] ?? 3);

    for (const gravado of POSTOS_VIVOS) {
      for (const novo of RETRATOS) {
        it(`[S30] PENDING em ${String(gravado)} recebendo ${novo}`, () => {
          const decisao = terminalTransition(
            linha({
              terminalOrderStatus: gravado,
              terminalIntentId: gravado === null ? 'ORD01' : 'ORD01',
            }),
            retrato(novo),
          );
          if (posto(novo) < posto(gravado)) {
            expect(decisao).toEqual({ kind: 'ignore', reason: 'REGRESSION' });
            return;
          }
          if (novo === gravado) {
            expect(decisao).toEqual({ kind: 'ignore', reason: 'SAME' });
            return;
          }
          expect(decisao.kind).toBe('apply');
          const aplicada = decisao as Extract<
            TerminalTransition,
            { kind: 'apply' }
          >;
          expect(aplicada.update.terminalOrderStatus).toBe(novo);
          const esperado: Record<PointOrderStatus, string> = {
            created: 'none',
            at_terminal: 'none',
            action_required: 'none',
            processed: 'settle',
            failed: 'final',
            canceled: 'final',
            expired: 'final',
            refunded: 'settle',
          };
          expect(aplicada.then).toBe(esperado[novo]);
          const statusEsperado: Partial<Record<PointOrderStatus, string>> = {
            failed: 'FAILED',
            canceled: 'CANCELLED',
            expired: 'EXPIRED',
          };
          expect(aplicada.update.status).toBe(statusEsperado[novo]);
        });
      }
    }

    for (const fechada of ['FAILED', 'CANCELLED', 'EXPIRED'] as const) {
      for (const novo of RETRATOS) {
        it(`[S30] linha ${fechada} recebendo ${novo}: so dinheiro tardio muda algo`, () => {
          const decisao = terminalTransition(
            linha({ status: fechada, terminalOrderStatus: 'canceled' }),
            retrato(novo),
          );
          if (novo === 'processed') {
            expect(decisao).toMatchObject({ kind: 'apply', then: 'late' });
            const aplicada = decisao as Extract<
              TerminalTransition,
              { kind: 'apply' }
            >;
            // Nunca reabre a linha: o status nao esta no update.
            expect(aplicada.update.status).toBeUndefined();
            expect(aplicada.update.settleError).toBe('TERMINAL_LATE_PAYMENT');
            expect(aplicada.update.providerChargeId).toBe('12345678');
          } else {
            expect(decisao).toEqual({ kind: 'ignore', reason: 'FINAL' });
          }
        });
      }
    }

    for (const viva of ['SETTLED', 'PAID', 'DISPUTED'] as const) {
      it(`[S30] linha ${viva} nunca muda por aviso (inclusive processed repetido)`, () => {
        for (const novo of RETRATOS) {
          expect(
            terminalTransition(
              linha({
                status: viva,
                terminalOrderStatus: 'processed',
                providerChargeId: '12345678',
              }),
              retrato(novo),
            ),
          ).toEqual({ kind: 'ignore', reason: 'FINAL' });
        }
      });
    }

    it('[S30] versao menor que a gravada e descartada antes do posto', () => {
      expect(
        terminalTransition(
          linha({ terminalOrderVersion: 5, terminalOrderStatus: 'created' }),
          retrato('processed', { version: 4 }),
        ),
      ).toEqual({ kind: 'ignore', reason: 'STALE_VERSION' });
      const nova = terminalTransition(
        linha({ terminalOrderVersion: 5 }),
        retrato('at_terminal', { version: 6 }),
      );
      expect(nova).toMatchObject({
        kind: 'apply',
        update: { terminalOrderVersion: 6, terminalOrderStatus: 'at_terminal' },
      });
    });

    it('[S30] retrato de OUTRA cobranca nunca escreve nesta linha', () => {
      expect(
        terminalTransition(
          linha(),
          retrato('processed', { externalReference: 'outra-cobranca' }),
        ),
      ).toEqual({ kind: 'ignore', reason: 'FOREIGN' });
    });

    it('[S30] processed sem o id do pagamento grava o retrato e nao liquida; o id chegando depois liquida', () => {
      const sem = terminalTransition(
        linha({ terminalOrderStatus: 'at_terminal' }),
        retrato('processed', { referenceId: null }),
      );
      expect(sem).toMatchObject({ kind: 'apply', then: 'none' });
      const aplicada = sem as Extract<TerminalTransition, { kind: 'apply' }>;
      expect(aplicada.update.providerChargeId).toBeUndefined();

      const depois = terminalTransition(
        linha({ terminalOrderStatus: 'processed' }),
        retrato('processed'),
      );
      expect(depois).toMatchObject({
        kind: 'apply',
        then: 'settle',
        update: { providerChargeId: '12345678' },
      });
    });
  });

  describe('fase derivada', () => {
    it('RESERVED, DISPATCHING, QUEUED, ON_DEVICE, CANCEL_REQUESTED, REVIEW, SILENT', () => {
      expect(
        terminalPhaseOf(
          linha({
            terminalIntentId: null,
            terminalDispatchedAt: null,
            terminalOrderStatus: null,
          }),
          AGORA,
        ),
      ).toBe('RESERVED');
      expect(
        terminalPhaseOf(
          linha({ terminalIntentId: null, terminalOrderStatus: null }),
          AGORA,
        ),
      ).toBe('DISPATCHING');
      expect(terminalPhaseOf(linha(), AGORA)).toBe('QUEUED');
      expect(
        terminalPhaseOf(linha({ terminalOrderStatus: 'at_terminal' }), AGORA),
      ).toBe('ON_DEVICE');
      expect(
        terminalPhaseOf(
          linha({
            terminalOrderStatus: 'at_terminal',
            terminalCancelRequestedAt: AGORA,
          }),
          AGORA,
        ),
      ).toBe('CANCEL_REQUESTED');
      expect(
        terminalPhaseOf(
          linha({ terminalOrderStatus: 'action_required' }),
          AGORA,
        ),
      ).toBe('REVIEW');
      expect(
        terminalPhaseOf(
          linha({
            terminalOrderStatus: 'action_required',
            terminalReviewVerdict: 'approved_on_device',
          }),
          AGORA,
        ),
      ).toBe('REVIEW_SEARCHING');
      expect(
        terminalPhaseOf(
          linha({
            terminalProviderExpiresAt: new Date(
              AGORA.getTime() - TERMINAL_PROVIDER_SILENT_GRACE_MS - 1,
            ),
          }),
          AGORA,
        ),
      ).toBe('PROVIDER_SILENT');
    });

    it('finais: NOT_SENT, CANCELLED, EXPIRED, DECLINED, RELEASED, LATE_PAYMENT, POST_BLOCKED, AMOUNT_HELD', () => {
      expect(
        terminalPhaseOf(
          linha({
            status: 'CANCELLED',
            settleError: 'TERMINAL_NOT_SENT:BUSY_EXTERNAL',
          }),
          AGORA,
        ),
      ).toBe('NOT_SENT');
      expect(
        terminalPhaseOf(
          linha({ status: 'CANCELLED', settleError: 'TERMINAL_CANCELED:API' }),
          AGORA,
        ),
      ).toBe('CANCELLED');
      expect(terminalPhaseOf(linha({ status: 'EXPIRED' }), AGORA)).toBe(
        'EXPIRED',
      );
      expect(terminalPhaseOf(linha({ status: 'FAILED' }), AGORA)).toBe(
        'DECLINED',
      );
      expect(
        terminalPhaseOf(
          linha({
            status: 'CANCELLED',
            terminalReviewVerdict: 'not_approved_on_device',
          }),
          AGORA,
        ),
      ).toBe('RELEASED');
      expect(
        terminalPhaseOf(
          linha({
            status: 'EXPIRED',
            settleError: 'TERMINAL_LATE_PAYMENT',
            providerChargeId: '1',
          }),
          AGORA,
        ),
      ).toBe('LATE_PAYMENT');
      expect(
        terminalPhaseOf(
          linha({ status: 'PAID', settleError: 'TERMINAL_METHOD_UNMAPPED:qr' }),
          AGORA,
        ),
      ).toBe('POST_BLOCKED');
      expect(
        terminalPhaseOf(
          linha({
            settleError: 'PAGSEGURO_AMOUNT_MISMATCH:5000!=5400',
            terminalOrderStatus: 'processed',
          }),
          AGORA,
        ),
      ).toBe('AMOUNT_HELD');
    });
  });

  describe('recusa pelo banco (S39-S42)', () => {
    it('[S39] rejected_by_issuer vira DECLINED com balde ISSUER', () => {
      const decisao = terminalTransition(
        linha({ terminalOrderStatus: 'at_terminal' }),
        retrato('failed', { paymentDetail: 'rejected_by_issuer' }),
      );
      expect(decisao).toMatchObject({
        kind: 'apply',
        then: 'final',
        update: {
          status: 'FAILED',
          settleError: 'TERMINAL_DECLINED:rejected_by_issuer',
        },
      });
      expect(declineReasonOf('rejected_by_issuer')).toBe('ISSUER');
    });

    it('[S40] saldo e limite caem no balde FUNDS', () => {
      expect(declineReasonOf('insufficient_amount')).toBe('FUNDS');
      expect(declineReasonOf('amount_limit_exceeded')).toBe('FUNDS');
    });

    it('[S41] cartao bloqueado, risco e ligar para o banco caem em CARD, sem jargao', () => {
      for (const motivo of [
        'card_disabled',
        'high_risk',
        'required_call_for_authorize',
      ]) {
        expect(declineReasonOf(motivo)).toBe('CARD');
      }
    });

    it('[S42] senha, leitura, processamento e qualquer motivo novo caem em READ', () => {
      for (const motivo of [
        'max_attempts_exceeded',
        'bad_filled_card_data',
        'processing_error',
        'invalid_installments',
        'motivo_que_ninguem_documentou',
      ]) {
        expect(declineReasonOf(motivo)).toBe('READ');
      }
      expect(declineReasonOf(null)).toBe('READ');
      // Motivo fora do formato do provedor nao atravessa para a coluna.
      const decisao = terminalTransition(
        linha(),
        retrato('failed', { paymentDetail: null, statusDetail: null }),
      );
      expect(decisao).toMatchObject({
        update: { settleError: 'TERMINAL_DECLINED:unknown' },
      });
    });
  });

  describe('[S60] o lancamento sai do tipo REAL do pagamento', () => {
    it('[S60] debito, pre-pago e credito lancam no trilho de cartao', () => {
      expect(
        lancamentoDaOrder({
          cardPaymentType: 'debit_card',
          terminalSurface: 'TABLE',
        }),
      ).toEqual({
        kind: 'post',
        method: PaymentMethod.CARD_TERMINAL_DEBIT,
        rotulo: 'Debito na maquininha',
      });
      expect(
        lancamentoDaOrder({
          cardPaymentType: 'prepaid_card',
          terminalSurface: 'TABLE',
        }),
      ).toMatchObject({ method: PaymentMethod.CARD_TERMINAL_DEBIT });
      expect(
        lancamentoDaOrder({
          cardPaymentType: 'credit_card',
          terminalSurface: 'SELL',
        }),
      ).toMatchObject({ method: PaymentMethod.CARD_TERMINAL_CREDIT });
    });

    it('[S60] vale, Pix e saldo NUNCA viram credito: sem a D-20 nao lancam em lugar nenhum', () => {
      for (const tipo of ['voucher_card', 'qr', 'account_money', null]) {
        for (const superficie of ['TABLE', 'QUEUE', null]) {
          expect(
            lancamentoDaOrder({
              cardPaymentType: tipo,
              terminalSurface: superficie,
            }),
          ).toEqual({ kind: 'unmapped', tipo: tipo ?? 'unknown' });
        }
      }
    });

    it('[S60] modo fila com a D-20: qr e saldo viram PIX_ONLINE, vale vira VOUCHER; na mao continua sem lancar', () => {
      expect(
        lancamentoDaOrder(
          { cardPaymentType: 'qr', terminalSurface: 'QUEUE' },
          true,
        ),
      ).toMatchObject({ kind: 'post', method: PaymentMethod.PIX_ONLINE });
      expect(
        lancamentoDaOrder(
          { cardPaymentType: 'account_money', terminalSurface: 'QUEUE' },
          true,
        ),
      ).toMatchObject({ kind: 'post', method: PaymentMethod.PIX_ONLINE });
      expect(
        lancamentoDaOrder(
          { cardPaymentType: 'voucher_card', terminalSurface: 'QUEUE' },
          true,
        ),
      ).toMatchObject({ kind: 'post', method: PaymentMethod.VOUCHER });
      expect(
        lancamentoDaOrder(
          { cardPaymentType: 'voucher_card', terminalSurface: 'TABLE' },
          true,
        ),
      ).toEqual({ kind: 'unmapped', tipo: 'voucher_card' });
      // Tipo desconhecido continua sem lancar, com ou sem a D-20.
      expect(
        lancamentoDaOrder(
          { cardPaymentType: 'crypto', terminalSurface: 'QUEUE' },
          true,
        ),
      ).toEqual({ kind: 'unmapped', tipo: 'crypto' });
    });

    it('[S60] o tipo do pagamento vai para a linha a partir do retrato da order', () => {
      const decisao = terminalTransition(
        linha({ terminalOrderStatus: 'at_terminal' }),
        retrato('processed', { methodType: 'voucher_card' }),
      );
      expect(decisao).toMatchObject({
        kind: 'apply',
        then: 'settle',
        update: { cardPaymentType: 'voucher_card' },
      });
    });
  });

  describe('repeticao do POST identico (#5, #6)', () => {
    const despachada = (attempts: number, decorridoMs: number) =>
      linha({
        terminalIntentId: null,
        terminalOrderStatus: null,
        terminalDispatchAttempts: attempts,
        terminalDispatchedAt: new Date(AGORA.getTime() - decorridoMs),
      });

    it('so nos instantes 2, 5, 10, 20, 40, 60 s e na vaga dos 90 s, sempre antes do corte', () => {
      expect(dispatchRetryDecision(despachada(1, 1_999), AGORA)).toBe('WAIT');
      expect(dispatchRetryDecision(despachada(1, 2_000), AGORA)).toBe('RETRY');
      expect(dispatchRetryDecision(despachada(2, 4_000), AGORA)).toBe('WAIT');
      expect(dispatchRetryDecision(despachada(2, 5_000), AGORA)).toBe('RETRY');
      // Cada uma das seis primeiras sai no proprio instante, nunca antes.
      for (let n = 1; n < TERMINAL_DISPATCH_RETRY_AT_MS.length; n += 1) {
        const instante = TERMINAL_DISPATCH_RETRY_AT_MS[n - 1];
        expect(dispatchRetryDecision(despachada(n, instante - 1), AGORA)).toBe(
          'WAIT',
        );
        expect(dispatchRetryDecision(despachada(n, instante), AGORA)).toBe(
          'RETRY',
        );
      }
    });

    it('nenhum POST depois de 90 s: QUALQUER tentativa atrasada fecha a janela', () => {
      for (let n = 1; n <= TERMINAL_DISPATCH_RETRY_AT_MS.length + 1; n += 1) {
        expect(
          dispatchRetryDecision(
            despachada(n, TERMINAL_DISPATCH_RETRY_CUTOFF_MS),
            AGORA,
          ),
        ).toBe('WINDOW_CLOSED');
        expect(
          dispatchRetryDecision(
            despachada(n, TERMINAL_DISPATCH_RETRY_CUTOFF_MS + 1),
            AGORA,
          ),
        ).toBe('WINDOW_CLOSED');
      }
      // A repeticao dos 20 s que ninguem disparou (a tela fechou) nao sai
      // tarde: a varredura dos 5 min a encontra e so fecha.
      expect(dispatchRetryDecision(despachada(3, 300_000), AGORA)).toBe(
        'WINDOW_CLOSED',
      );
    });

    it('a vaga dos 90 s abre 3 s antes do corte, para a consulta de 3 s da tela a pegar dentro da janela', () => {
      const abre =
        TERMINAL_DISPATCH_RETRY_CUTOFF_MS -
        TERMINAL_DISPATCH_LAST_RETRY_LEAD_MS;
      expect(abre).toBe(87_000);
      expect(dispatchRetryDecision(despachada(7, abre - 1), AGORA)).toBe(
        'WAIT',
      );
      for (const decorrido of [
        abre,
        88_500,
        TERMINAL_DISPATCH_RETRY_CUTOFF_MS - 1,
      ]) {
        expect(dispatchRetryDecision(despachada(7, decorrido), AGORA)).toBe(
          'RETRY',
        );
      }
      // A tentativa dos 90 s ja saiu (8 POSTs) e nao confirmou: espera o
      // corte e fecha (transicao 6).
      expect(dispatchRetryDecision(despachada(8, 89_999), AGORA)).toBe('WAIT');
      expect(dispatchRetryDecision(despachada(8, 90_000), AGORA)).toBe(
        'WINDOW_CLOSED',
      );
    });

    it('pedido de cancelamento gravado: nenhuma repeticao, a janela so fecha', () => {
      const comCancel = {
        ...despachada(1, 3_000),
        terminalCancelRequestedAt: AGORA,
      };
      expect(dispatchRetryDecision(comCancel, AGORA)).toBe('WAIT');
      expect(
        dispatchRetryDecision(
          {
            ...despachada(7, TERMINAL_DISPATCH_RETRY_CUTOFF_MS + 1),
            terminalCancelRequestedAt: AGORA,
          },
          AGORA,
        ),
      ).toBe('WINDOW_CLOSED');
      expect(dispatchRetryDecision(linha(), AGORA)).toBe('NOT_DISPATCHING');
    });
  });

  describe('NOT_SENT por kind (#7-#10)', () => {
    it('cada um dos 10 kind tem destino; so TRANSIENT deixa a linha em DISPATCHING', () => {
      for (const kind of POINT_ORDER_ERROR_KINDS) {
        const motivo = notSentReasonOf(kind);
        if (kind === 'TRANSIENT') expect(motivo).toBeNull();
        else expect(motivo).not.toBeNull();
      }
      expect(notSentReasonOf('BUSY_EXTERNAL')).toBe('BUSY_EXTERNAL');
      expect(notSentReasonOf('OTHER_OWNER')).toBe('OTHER_OWNER');
      expect(notSentReasonOf('IDEMPOTENCY_CONFLICT')).toBe('REJECTED');
    });
  });

  describe('dica e atencao', () => {
    it('ainda nao pegou aos 15 s, esta ligada? aos 45 s', () => {
      const em = (ms: number) =>
        linha({ terminalDispatchedAt: new Date(AGORA.getTime() - ms) });
      expect(terminalHintOf(em(14_000), AGORA)).toBeNull();
      expect(terminalHintOf(em(15_000), AGORA)).toBe('DEVICE_NOT_PICKED');
      expect(terminalHintOf(em(45_000), AGORA)).toBe('DEVICE_STUCK');
      expect(
        terminalHintOf(
          { ...em(60_000), terminalOrderStatus: 'at_terminal' },
          AGORA,
        ),
      ).toBeNull();
    });

    it('cada marcador de POST_BLOCKED tem a sua atencao', () => {
      const paga = (settleError: string) =>
        linha({
          status: 'PAID',
          settleError,
          terminalOrderStatus: 'processed',
        });
      expect(
        terminalAttentionOf(paga('TERMINAL_METHOD_UNMAPPED:qr'), AGORA),
      ).toBe('METHOD_UNMAPPED');
      expect(terminalAttentionOf(paga('TERMINAL_ACCOUNT_CHANGED'), AGORA)).toBe(
        'ACCOUNT_CHANGED',
      );
      expect(terminalAttentionOf(paga('TARGET_ALREADY_PAID'), AGORA)).toBe(
        'TARGET_ALREADY_PAID',
      );
      expect(terminalAttentionOf(paga('ConflictException'), AGORA)).toBe(
        'SETTLE_BLOCKED',
      );
      expect(terminalAttentionOf(linha(), AGORA)).toBeNull();
    });

    it('pagamento cuja identidade o /v1/payments recusou: POST_BLOCKED com atencao SETTLE_BLOCKED, nunca o PAID mudo', () => {
      const naoConferida = linha({
        status: 'PAID',
        settleError: TERMINAL_PAYMENT_UNVERIFIED,
        terminalOrderStatus: 'processed',
        providerChargeId: '12345678',
      });
      expect(terminalPhaseOf(naoConferida, AGORA)).toBe('POST_BLOCKED');
      expect(terminalAttentionOf(naoConferida, AGORA)).toBe('SETTLE_BLOCKED');
      // O mesmo processed com o id e sem a marca e o PAID da liquidacao em
      // curso: e a marca que tira o tom de aprovado.
      const emCurso = linha({
        terminalOrderStatus: 'processed',
        providerChargeId: '12345678',
      });
      expect(terminalPhaseOf(emCurso, AGORA)).toBe('PAID');
      expect(terminalAttentionOf(emCurso, AGORA)).toBeNull();
    });

    it('[S62] conta trocada sem dinheiro visto: a linha continua PENDING na mesma fase, com atencao ACCOUNT_CHANGED e sem a dica do aparelho', () => {
      const trocada = (parcial: Partial<TerminalOrderRow>) =>
        linha({ settleError: 'TERMINAL_ACCOUNT_CHANGED', ...parcial });
      const naFila = trocada({
        terminalDispatchedAt: new Date(AGORA.getTime() - 60_000),
      });
      expect(terminalPhaseOf(naFila, AGORA)).toBe('QUEUED');
      expect(terminalAttentionOf(naFila, AGORA)).toBe('ACCOUNT_CHANGED');
      expect(terminalHintOf(naFila, AGORA)).toBeNull();
      // A mesma linha sem a marca recebe a dica: e a marca que a tira.
      expect(terminalHintOf({ ...naFila, settleError: null }, AGORA)).toBe(
        'DEVICE_STUCK',
      );
      const naTela = trocada({ terminalOrderStatus: 'at_terminal' });
      expect(terminalPhaseOf(naTela, AGORA)).toBe('ON_DEVICE');
      expect(terminalAttentionOf(naTela, AGORA)).toBe('ACCOUNT_CHANGED');
      const emConferencia = trocada({ terminalOrderStatus: 'action_required' });
      expect(terminalPhaseOf(emConferencia, AGORA)).toBe('REVIEW');
      expect(terminalAttentionOf(emConferencia, AGORA)).toBe('ACCOUNT_CHANGED');
      // Passado o prazo do provedor a fase vira PROVIDER_SILENT, e a atencao
      // continua dizendo o motivo verdadeiro.
      const calada = trocada({
        terminalProviderExpiresAt: new Date(
          AGORA.getTime() - TERMINAL_PROVIDER_SILENT_GRACE_MS - 1,
        ),
      });
      expect(terminalPhaseOf(calada, AGORA)).toBe('PROVIDER_SILENT');
      expect(terminalAttentionOf(calada, AGORA)).toBe('ACCOUNT_CHANGED');
      // O vencimento comum nunca chama o gerente.
      const vencida = (settleError: string) =>
        linha({ status: 'EXPIRED', settleError });
      expect(
        terminalAttentionOf(vencida('TERMINAL_EXPIRED:UNCONFIRMED'), AGORA),
      ).toBeNull();
      expect(
        terminalAttentionOf(vencida('TERMINAL_EXPIRED:PROVIDER'), AGORA),
      ).toBeNull();
    });

    it('[S62] o vinculo voltou para a conta da linha: o primeiro retrato tira a marca, e o desfecho com motivo proprio a sobrescreve', () => {
      const trocada = linha({ settleError: 'TERMINAL_ACCOUNT_CHANGED' });
      const igual = terminalTransition(trocada, retrato('created'));
      expect(igual).toEqual({
        kind: 'apply',
        update: { settleError: null },
        then: 'none',
      });
      const naTela = terminalTransition(trocada, retrato('at_terminal'));
      expect(naTela.kind === 'apply' && naTela.update.settleError).toBeNull();
      const paga = terminalTransition(trocada, retrato('processed'));
      expect(paga.kind === 'apply' && paga.then).toBe('settle');
      expect(paga.kind === 'apply' && paga.update.settleError).toBeNull();
      const recusada = terminalTransition(trocada, retrato('failed'));
      expect(recusada.kind === 'apply' && recusada.update.settleError).toBe(
        'TERMINAL_DECLINED:unknown',
      );
      // Sem a marca, o retrato igual continua sendo ruido.
      expect(terminalTransition(linha(), retrato('created'))).toEqual({
        kind: 'ignore',
        reason: 'SAME',
      });
    });
  });

  describe('cancelar decide pela fase (#19-#21)', () => {
    it('so as fases com a order viva vao ao provedor; a paga responde ja pago e a em conferencia espera a conferencia', () => {
      expect(terminalCancelGateOf('QUEUED')).toBe('PROVIDER');
      expect(terminalCancelGateOf('ON_DEVICE')).toBe('PROVIDER');
      expect(terminalCancelGateOf('CANCEL_REQUESTED')).toBe('PROVIDER');
      expect(terminalCancelGateOf('PROVIDER_SILENT')).toBe('PROVIDER');
      expect(terminalCancelGateOf('PAID')).toBe('ALREADY_PAID');
      expect(terminalCancelGateOf('AMOUNT_HELD')).toBe('ALREADY_PAID');
      expect(terminalCancelGateOf('REVIEW')).toBe('IN_REVIEW');
      expect(terminalCancelGateOf('REVIEW_SEARCHING')).toBe('IN_REVIEW');
      for (const fase of [
        'RESERVED',
        'DISPATCHING',
        'SETTLED',
        'CANCELLED',
      ] as const) {
        expect(terminalCancelGateOf(fase)).toBeNull();
      }
      // processed com o id gravado e liquidacao adiada: a fase e PAID.
      const paga = linha({
        terminalOrderStatus: 'processed',
        providerChargeId: '12345678',
      });
      expect(terminalCancelGateOf(terminalPhaseOf(paga, AGORA))).toBe(
        'ALREADY_PAID',
      );
    });

    it('linha com desfecho: CANCELED so onde nao houve dinheiro; contestada, estornada ou tardia responde ja pago; fase viva e UNKNOWN', () => {
      for (const fase of [
        'DECLINED',
        'CANCELLED',
        'NOT_SENT',
        'EXPIRED',
        'RELEASED',
      ] as const) {
        expect(terminalClosedVerdictOf(fase)).toBe('CANCELED');
      }
      for (const fase of [
        'PAID',
        'POST_BLOCKED',
        'AMOUNT_HELD',
        'SETTLED',
        'REFUNDED',
        'DISPUTED',
        'CHARGED_BACK',
        'LATE_PAYMENT',
      ] as const) {
        expect(terminalClosedVerdictOf(fase)).toBe('ALREADY_PAID');
      }
      for (const fase of [
        'RESERVED',
        'DISPATCHING',
        'QUEUED',
        'ON_DEVICE',
        'CANCEL_REQUESTED',
        'REVIEW',
        'REVIEW_SEARCHING',
        'PROVIDER_SILENT',
      ] as const) {
        expect(terminalClosedVerdictOf(fase)).toBe('UNKNOWN');
      }
      // Pela linha gravada, como o cancelamento le: a contestada e a
      // estornada pelo chargeback tem dinheiro.
      expect(
        terminalClosedVerdictOf(
          terminalPhaseOf(linha({ status: 'DISPUTED' }), AGORA),
        ),
      ).toBe('ALREADY_PAID');
      expect(
        terminalClosedVerdictOf(
          terminalPhaseOf(linha({ status: 'CHARGED_BACK' }), AGORA),
        ),
      ).toBe('ALREADY_PAID');
      expect(
        terminalClosedVerdictOf(
          terminalPhaseOf(
            linha({ status: 'EXPIRED', settleError: 'TERMINAL_LATE_PAYMENT' }),
            AGORA,
          ),
        ),
      ).toBe('ALREADY_PAID');
      expect(
        terminalClosedVerdictOf(
          terminalPhaseOf(
            linha({ status: 'FAILED', terminalOrderStatus: 'failed' }),
            AGORA,
          ),
        ),
      ).toBe('CANCELED');
    });
  });

  describe('dinheiro visto e as marcas POST_BLOCKED da liquidacao', () => {
    it('processed e refunded viram o dinheiro, e a regra concorda com a fase PAID da maquina', () => {
      // Todo status que o adapter aceita: um novo entra aqui sozinho.
      const viram = POINT_ORDER_STATUSES.filter((status) =>
        orderViuDinheiro({ terminalOrderStatus: status }),
      );
      expect(viram).toEqual(['processed', 'refunded']);
      expect(orderViuDinheiro({ terminalOrderStatus: null })).toBe(false);
      // A mesma fronteira da fase: PENDING com dinheiro visto mostra PAID, e
      // e esta linha que a liquidacao nao pode deixar muda.
      for (const status of viram) {
        expect(
          terminalPhaseOf(
            linha({
              terminalOrderStatus: status,
              providerChargeId: '12345678',
            }),
            AGORA,
          ),
        ).toBe('PAID');
      }
    });

    it('so as tres marcas da maquininha sao marcas POST_BLOCKED da liquidacao', () => {
      expect(isTerminalPostBlockedMark(TERMINAL_PAYMENT_UNVERIFIED)).toBe(true);
      expect(isTerminalPostBlockedMark('TERMINAL_ACCOUNT_CHANGED')).toBe(true);
      expect(isTerminalPostBlockedMark('TERMINAL_METHOD_UNMAPPED:qr')).toBe(
        true,
      );
      expect(isTerminalPostBlockedMark(null)).toBe(false);
      expect(isTerminalPostBlockedMark('TARGET_ALREADY_PAID')).toBe(false);
      expect(
        isTerminalPostBlockedMark('PAGSEGURO_AMOUNT_MISMATCH:4000!=5400'),
      ).toBe(false);
      expect(
        isTerminalPostBlockedMark(
          'CHARGEBACK_UNSETTLED:5400:REFUNDED:CHARGEBACK_JOURNAL_MISSING',
        ),
      ).toBe(false);
    });

    it('a marca nova nao apaga o que a tela usa: TARGET_ALREADY_PAID, falha de lancamento e marcador de valor sem conferir ficam', () => {
      // Substituiveis: nada, ou outra marca da maquininha.
      expect(terminalMarkMayReplace(null, false)).toBe(true);
      expect(terminalMarkMayReplace('TERMINAL_ACCOUNT_CHANGED', false)).toBe(
        true,
      );
      expect(
        terminalMarkMayReplace('TERMINAL_METHOD_UNMAPPED:voucher_card', false),
      ).toBe(true);
      // O marcador de valor so sai quando a mesma passagem conferiu o valor.
      const valor = 'PAGSEGURO_AMOUNT_MISMATCH:4000!=5400';
      expect(terminalMarkMayReplace(valor, false)).toBe(false);
      expect(terminalMarkMayReplace(valor, true)).toBe(true);
      expect(
        terminalMarkMayReplace('PAGSEGURO_AMOUNT_UNREADABLE:5400', false),
      ).toBe(false);
      // O resto diz ao gerente o que fazer, e fica mesmo com valor conferido.
      for (const estrangeiro of [
        'TARGET_ALREADY_PAID',
        'CASH_REGISTER_REQUIRED',
        'CHARGEBACK_UNSETTLED:5400:REFUNDED:PENDING',
      ]) {
        expect(terminalMarkMayReplace(estrangeiro, false)).toBe(false);
        expect(terminalMarkMayReplace(estrangeiro, true)).toBe(false);
      }
    });
  });
});
