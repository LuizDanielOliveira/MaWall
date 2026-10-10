import type {
  HttpRequest,
  IntegrationHttpTransport,
} from '../integrations/contracts/integration-adapter';
import { devolucoesListadas, MercadoPagoPixClient } from './mercadopago.client';
import { MERCADOPAGO_PROVIDER } from './mercadopago-provider.registry';
import {
  classifyRefundDeadLetter,
  type DispositionFacts,
  type ProviderPaymentObservation,
} from './refund-dead-letter-disposition';
import {
  parseRefundDispositionArguments,
  readOnlyProviderTransport,
} from './refund-dead-letter-disposition.cli';
import { RefundIntentService } from './refund-intent.service';

/**
 * ESTORNO SEM SEGUNDA DEVOLUCAO (09/10/2026).
 *
 * As travas que impedem o worker de mandar dinheiro de volta duas vezes, a
 * leitura do Mercado Pago que as alimenta, e a classificacao dos estornos
 * mortos que decide o que pode ser conciliado sem mover dinheiro. As provas
 * contra PostgreSQL estao em `pix-charge-lifecycle.integration.spec.ts` e
 * `refund-dead-letter-disposition.integration.spec.ts`.
 */

type Consulta = {
  providerChargeId: string;
  paid: boolean;
  providerStatus: string;
  refundableChargeId: string | null;
  refundedChargeId: string | null;
  refundedCents: number | null;
  providerRefundCount?: number | null;
  authorizedChargeId: null;
  paidCents: number | null;
  feeCents: null;
  settlementDateIso: null;
};

function mercadoPagoWorker(consulta: Partial<Consulta>) {
  const provedor = {
    provider: MERCADOPAGO_PROVIDER,
    environment: 'production' as const,
    accountRef: '516844801',
    createPixCharge: jest.fn(),
    consultCharge: jest.fn((): Promise<Consulta> =>
      Promise.resolve({
        providerChargeId: 'MP-1',
        paid: true,
        providerStatus: 'approved/accredited',
        refundableChargeId: 'MP-1',
        refundedChargeId: null,
        refundedCents: 0,
        authorizedChargeId: null,
        paidCents: 5000,
        feeCents: null,
        settlementDateIso: null,
        ...consulta,
      }),
    ),
    refundPixCharge: jest.fn(() =>
      Promise.resolve({
        providerRefundId: 'REF-1',
        status: 'approved',
        refundedCents: 5000,
      }),
    ),
  };
  const service = new RefundIntentService(
    {} as never,
    { enabled: () => false } as never,
    {} as never,
    undefined,
    {
      for: () => Promise.resolve(provedor),
      availableFor: () => Promise.resolve(true),
    },
  );
  const resolver = (antesDeDevolver?: () => Promise<void>) =>
    (
      service as unknown as {
        resolveMercadoPagoRefund(
          intent: unknown,
          charge: unknown,
          id: string,
          guard?: () => Promise<void>,
        ): Promise<unknown>;
      }
    ).resolveMercadoPagoRefund(
      { id: 'i1', amountCents: 5000, provider: MERCADOPAGO_PROVIDER },
      {
        id: 'charge-1',
        tenantId: 't1',
        branchId: 'b1',
        accountRef: '516844801',
        environment: 'production',
        amountCents: 5000,
        providerChargeId: 'MP-1',
        paidAt: new Date(),
        status: 'SETTLED',
      },
      'MP-1',
      antesDeDevolver,
    );
  return { provedor, resolver };
}

describe('o worker nunca manda uma segunda devolucao ao Mercado Pago', () => {
  it.each([
    ['devolucao parcial feita no painel', { refundedCents: 2000 }],
    ['devolucao em andamento na lista', { providerRefundCount: 1 }],
    [
      'parcial com detalhe ainda creditado',
      { refundedCents: 1, providerRefundCount: 1 },
    ],
  ])('%s: nenhum POST', async (_rotulo, consulta) => {
    const { provedor, resolver } = mercadoPagoWorker(consulta);
    await expect(resolver()).rejects.toMatchObject({
      code: 'REFUND_PROVIDER_REFUND_ALREADY_STARTED',
    });
    expect(provedor.refundPixCharge).not.toHaveBeenCalled();
  });

  it('pergunta ao razao ANTES do POST, e a recusa do razao impede o POST', async () => {
    const { provedor, resolver } = mercadoPagoWorker({});
    const guard = jest.fn(() =>
      Promise.reject(
        Object.assign(new Error('x'), {
          code: 'REFUND_LEDGER_ALREADY_REVERSED',
        }),
      ),
    );
    await expect(resolver(guard)).rejects.toMatchObject({
      code: 'REFUND_LEDGER_ALREADY_REVERSED',
    });
    expect(guard).toHaveBeenCalledTimes(1);
    expect(provedor.refundPixCharge).not.toHaveBeenCalled();
  });

  it('caminho feliz continua: razao livre, um POST com a chave do intent', async () => {
    const { provedor, resolver } = mercadoPagoWorker({});
    const guard = jest.fn(() => Promise.resolve());
    await expect(resolver(guard)).resolves.toMatchObject({
      outcome: 'REFUNDED',
      providerRefundId: 'REF-1',
    });
    expect(guard).toHaveBeenCalledTimes(1);
    expect(provedor.refundPixCharge).toHaveBeenCalledWith(
      expect.objectContaining({ idempotencyKey: 'refund-intent:i1' }),
    );
  });

  it('PagBank: charge PAID com devolucao parcial no resumo nao recebe cancelamento', async () => {
    const pagseguro = {
      enabled: () => true,
      consultCharge: jest.fn(() =>
        Promise.resolve({
          paid: true,
          providerStatus: 'PAID',
          paidChargeId: 'CHAR_1',
          canceledChargeId: null,
          refundedCents: 1000,
        }),
      ),
      refundPixCharge: jest.fn(),
    };
    const service = new RefundIntentService(
      {
        paymentCharge: {
          findFirst: jest.fn(() =>
            Promise.resolve({
              id: 'charge-1',
              tenantId: 't1',
              branchId: 'b1',
              billId: null,
              publicOrderTicketId: 'ticket-1',
              provider: 'pagseguro',
              providerChargeId: 'ORDE_1',
              amountCents: 4200,
              status: 'PAID',
              paidAt: new Date(),
            }),
          ),
        },
      } as never,
      pagseguro as never,
      {} as never,
    );
    await expect(
      (
        service as unknown as { executeClaimed(c: unknown): Promise<void> }
      ).executeClaimed({
        id: 'refund-1',
        tenantId: 't1',
        branchId: 'b1',
        paymentChargeId: 'charge-1',
        deliveryOrderId: null,
        publicOrderTicketId: 'ticket-1',
        reason: 'pedido recusado',
        amountCents: 4200,
        provider: 'pagseguro',
        providerChargeId: 'ORDE_1',
        attempts: 1,
        lockedBy: 'worker-1',
      }),
    ).rejects.toMatchObject({ code: 'REFUND_PROVIDER_REFUND_ALREADY_STARTED' });
    expect(pagseguro.refundPixCharge).not.toHaveBeenCalled();
  });
});

describe('a leitura do Mercado Pago que alimenta as travas', () => {
  it.each([
    [{}, null],
    [{ refunds: null }, null],
    [{ refunds: [] }, 0],
    [{ refunds: [{ status: 'rejected' }, { status: 'cancelled' }] }, 0],
    [{ refunds: [{ status: 'approved' }] }, 1],
    [{ refunds: [{ status: 'in_process' }, { status: 'pending' }] }, 2],
    // Duvida trava: formato inesperado conta como devolucao.
    [{ refunds: { id: 1 } }, 1],
    [{ refunds: ['?'] }, 1],
  ])('refunds %j -> %s', (corpo, esperado) => {
    expect(devolucoesListadas(corpo)).toBe(esperado);
  });

  function client(body: unknown) {
    const calls: HttpRequest[] = [];
    const transport: IntegrationHttpTransport = {
      request: (request) => {
        calls.push(request);
        return Promise.resolve({ status: 200, body });
      },
    };
    return {
      calls,
      mp: new MercadoPagoPixClient(
        {
          accessToken: 'APP_USR-fixture',
          accountRef: '516844801',
          environment: 'production',
          notificationUrl: 'https://example.invalid',
        },
        transport,
      ),
    };
  }

  it('consultCharge expoe a contagem de devolucoes', async () => {
    const { mp } = client({
      id: 123,
      status: 'approved',
      status_detail: 'accredited',
      transaction_amount: 50,
      transaction_amount_refunded: 0,
      refunds: [{ id: 9, status: 'in_process' }],
    });
    await expect(mp.consultCharge('123')).resolves.toMatchObject({
      paid: true,
      refundedCents: 0,
      providerRefundCount: 1,
    });
  });

  it.each([
    [{ paging: { total: 0 }, results: [] }, true, []],
    [
      { paging: { total: 2 }, results: [{ id: 1 }, { id: 2 }] },
      true,
      ['1', '2'],
    ],
    [{ paging: { total: 3 }, results: [{ id: 1 }] }, false, ['1']],
    [{ results: [] }, false, []],
    [{ paging: { total: 1 }, results: [{ id: 'x' }] }, false, []],
  ])(
    'busca exaustiva %j -> complete=%s',
    async (body, complete, providerChargeIds) => {
      const { mp, calls } = client(body);
      await expect(mp.listChargesByReference('ref-1')).resolves.toEqual({
        complete,
        providerChargeIds,
      });
      expect(calls.map((call) => call.method)).toEqual(['GET']);
      expect(calls[0].headers?.['X-Idempotency-Key']).toBeUndefined();
    },
  );
});

describe('a CLI so le o provedor e so escreve com alvo nomeado', () => {
  it('o transporte recusa qualquer metodo que nao seja GET antes da rede', async () => {
    const inner = {
      request: jest.fn(() => Promise.resolve({ status: 200, body: {} })),
    };
    const guarded = readOnlyProviderTransport(inner);
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'] as const) {
      await expect(
        guarded.request({ method, url: 'https://api.mercadopago.com/x' }),
      ).rejects.toThrow('READ_ONLY_PROVIDER_TRANSPORT');
    }
    expect(inner.request).not.toHaveBeenCalled();
    await guarded.request({
      method: 'GET',
      url: 'https://api.mercadopago.com/x',
    });
    expect(inner.request).toHaveBeenCalledTimes(1);
  });

  const url = 'postgresql://u@db.internal:5432/railway';

  it('sem flags e leitura', () => {
    expect(parseRefundDispositionArguments([], url)).toMatchObject({
      mode: 'dry-run',
      intentIds: null,
      outputPath: null,
    });
    expect(
      parseRefundDispositionArguments(['--output=disposicao.json'], url),
    ).toMatchObject({ mode: 'dry-run', outputPath: 'disposicao.json' });
  });

  it.each([
    [['--apply'], '--intent'],
    [['--apply', '--intent=a'], '--actor'],
    [['--apply', '--intent=a', '--actor=dono'], '--reason'],
    [
      ['--apply', '--intent=a', '--actor=dono', '--reason=motivo longo'],
      '--confirm-db=railway',
    ],
    [
      [
        '--apply',
        '--intent=a',
        '--actor=dono',
        '--reason=motivo longo',
        '--confirm-db=outro',
      ],
      '--confirm-db=railway',
    ],
    [['--apply', '--dry-run'], 'nunca os dois'],
    [['--all'], 'Opcao desconhecida'],
    [['--intent=a', '--intent=b'], 'duplicado'],
  ])('recusa %j', (argv, mensagem) => {
    expect(() => parseRefundDispositionArguments(argv, url)).toThrow(mensagem);
  });

  it('aceita apply completo e normaliza a lista', () => {
    expect(
      parseRefundDispositionArguments(
        [
          '--apply',
          '--intent=A, b,a',
          '--actor=dono',
          '--reason=motivo longo',
          '--confirm-db=railway',
        ],
        url,
      ),
    ).toMatchObject({ mode: 'apply', intentIds: ['a', 'b'], operator: 'dono' });
  });
});

describe('classificacao dos estornos mortos', () => {
  const observedAt = new Date('2026-10-09T12:00:00Z');

  function obs(
    overrides: Partial<ProviderPaymentObservation> = {},
  ): ProviderPaymentObservation {
    return {
      providerChargeId: 'P1',
      providerStatus: 'cancelled/expired',
      paid: false,
      refundedChargeId: null,
      refundedCents: 0,
      providerRefundCount: 0,
      dispute: null,
      ...overrides,
    };
  }

  function facts(overrides: {
    provider: DispositionFacts['provider'];
    charge?: Partial<NonNullable<DispositionFacts['charge']>>;
    ledger?: Partial<DispositionFacts['ledger']>;
    intent?: Partial<DispositionFacts['intent']>;
  }): DispositionFacts {
    return {
      intent: {
        id: 'i1',
        amountCents: 100,
        provider: 'mercadopago',
        providerChargeId: null,
        providerRefundedCents: null,
        ...overrides.intent,
      },
      charge: {
        id: 'c1',
        provider: 'mercadopago',
        amountCents: 100,
        status: 'EXPIRED',
        paid: false,
        settled: false,
        billId: null,
        providerChargeId: null,
        ...overrides.charge,
      },
      ledger: { paymentRecorded: false, reversedCents: 0, ...overrides.ledger },
      provider: overrides.provider,
      observedAt,
    };
  }

  it('Pix cancelado/expirado no PSP e EXPIRED aqui: NEVER_CHARGED aplicavel', () => {
    const verdict = classifyRefundDeadLetter(
      facts({ provider: { kind: 'PAYMENT', observation: obs() } }),
    );
    expect(verdict).toMatchObject({
      classification: 'NEVER_CHARGED',
      reason: 'PROVIDER_TERMINAL_WITHOUT_CAPTURE',
      applicable: true,
      evidence: {
        evidenceKind: 'PAYMENT_GET',
        providerChargeId: 'P1',
        providerRefundId: null,
        refundedCents: 0,
      },
    });
  });

  it('busca exata completa e vazia: NEVER_CHARGED pela busca', () => {
    expect(
      classifyRefundDeadLetter(
        facts({
          provider: { kind: 'SEARCH', complete: true, observations: [] },
        }),
      ),
    ).toMatchObject({
      classification: 'NEVER_CHARGED',
      reason: 'PROVIDER_NO_PAYMENT_FOR_REFERENCE',
      evidence: {
        evidenceKind: 'REFERENCE_SEARCH',
        providerStatus: 'search:empty',
      },
    });
  });

  it.each([
    [
      { kind: 'UNAVAILABLE', reason: 'ORIGINAL_CREDENTIAL_UNAVAILABLE' },
      'ORIGINAL_CREDENTIAL_UNAVAILABLE',
    ],
    [
      { kind: 'ERROR', code: 'MERCADOPAGO_CONSULT_FAILED' },
      'PROVIDER_ERROR:MERCADOPAGO_CONSULT_FAILED',
    ],
    [
      { kind: 'SEARCH', complete: false, observations: [] },
      'PROVIDER_SEARCH_INCOMPLETE',
    ],
  ] as const)('sem leitura conclusiva -> UNKNOWN (%j)', (provider, reason) => {
    expect(
      classifyRefundDeadLetter(
        facts({ provider: provider as DispositionFacts['provider'] }),
      ),
    ).toMatchObject({ classification: 'UNKNOWN', reason, applicable: false });
  });

  it.each([
    ['pendente', obs({ providerStatus: 'pending/pending_waiting_transfer' })],
    [
      'em mediacao',
      obs({ providerStatus: 'in_mediation', dispute: 'MEDIATION' }),
    ],
    [
      'chargeback',
      obs({
        providerStatus: 'charged_back',
        dispute: 'CHARGEBACK',
        refundedChargeId: 'P1',
        refundedCents: 100,
      }),
    ],
    [
      'parcial',
      obs({
        providerStatus: 'approved/partially_refunded',
        paid: false,
        refundedCents: 40,
      }),
    ],
    [
      'devolvido com outro valor',
      obs({
        providerStatus: 'refunded/refunded',
        refundedChargeId: 'P1',
        refundedCents: 99,
        dispute: 'REFUNDED',
      }),
    ],
    [
      'pago com devolucao em andamento',
      obs({
        providerStatus: 'approved/accredited',
        paid: true,
        providerRefundCount: 1,
      }),
    ],
  ])('estado ambiguo no PSP (%s) -> UNKNOWN', (_rotulo, observation) => {
    expect(
      classifyRefundDeadLetter(
        facts({ provider: { kind: 'PAYMENT', observation } }),
      ),
    ).toMatchObject({ classification: 'UNKNOWN', applicable: false });
  });

  it('capturado e nao devolvido -> NOT_REFUNDED, nunca aplicavel', () => {
    expect(
      classifyRefundDeadLetter(
        facts({
          provider: {
            kind: 'SEARCH',
            complete: true,
            observations: [
              obs({
                providerChargeId: 'P0',
                providerStatus: 'rejected/cc_rejected_other_reason',
              }),
              obs({
                providerChargeId: 'P1',
                providerStatus: 'approved/accredited',
                paid: true,
              }),
            ],
          },
        }),
      ),
    ).toMatchObject({
      classification: 'NOT_REFUNDED',
      applicable: false,
      blockedReason: 'HUMAN_DECISION_REQUIRED',
      evidence: null,
    });
  });

  it('devolvido por inteiro no PSP -> ALREADY_REFUNDED_AT_PSP com o comprovante', () => {
    expect(
      classifyRefundDeadLetter(
        facts({
          provider: {
            kind: 'PAYMENT',
            observation: obs({
              providerStatus: 'refunded/refunded',
              refundedChargeId: 'P1',
              refundedCents: 100,
              dispute: 'REFUNDED',
            }),
          },
        }),
      ),
    ).toMatchObject({
      classification: 'ALREADY_REFUNDED_AT_PSP',
      applicable: true,
      evidence: {
        providerChargeId: 'P1',
        providerRefundId: 'P1',
        refundedCents: 100,
      },
    });
  });

  it('devolvido no PSP, mas o razao ja tem estorno: classe certa, aplicacao travada', () => {
    expect(
      classifyRefundDeadLetter(
        facts({
          charge: {
            billId: 'bill-1',
            status: 'SETTLED',
            paid: true,
            settled: true,
          },
          ledger: { paymentRecorded: true, reversedCents: 100 },
          provider: {
            kind: 'PAYMENT',
            observation: obs({
              providerStatus: 'refunded/refunded',
              refundedChargeId: 'P1',
              refundedCents: 100,
              dispute: 'REFUNDED',
            }),
          },
        }),
      ),
    ).toMatchObject({
      classification: 'ALREADY_REFUNDED_AT_PSP',
      applicable: false,
      blockedReason: 'LEDGER_ALREADY_REVERSED',
    });
  });

  it.each([
    ['pago aqui', { paid: true }],
    ['liquidado aqui', { settled: true }],
    ['status pago', { status: 'SETTLED' }],
  ])('PSP diz "nada capturado" mas %s -> UNKNOWN', (_rotulo, charge) => {
    expect(
      classifyRefundDeadLetter(
        facts({ charge, provider: { kind: 'PAYMENT', observation: obs() } }),
      ),
    ).toMatchObject({
      classification: 'UNKNOWN',
      reason: 'LOCAL_CAPTURE_CONTRADICTS_PROVIDER',
    });
  });

  it('pagamento no razao contradiz "nada capturado"', () => {
    expect(
      classifyRefundDeadLetter(
        facts({
          ledger: { paymentRecorded: true },
          provider: { kind: 'PAYMENT', observation: obs() },
        }),
      ),
    ).toMatchObject({ classification: 'UNKNOWN' });
  });

  it('cobranca local ainda PENDING: NEVER_CHARGED, mas nao aplicavel', () => {
    expect(
      classifyRefundDeadLetter(
        facts({
          charge: { status: 'PENDING' },
          provider: { kind: 'PAYMENT', observation: obs() },
        }),
      ),
    ).toMatchObject({
      classification: 'NEVER_CHARGED',
      applicable: false,
      blockedReason: 'LOCAL_CHARGE_NOT_TERMINAL',
    });
  });

  it('dois pagamentos devolvidos para a mesma referencia -> UNKNOWN', () => {
    const refunded = (id: string) =>
      obs({
        providerChargeId: id,
        providerStatus: 'refunded/refunded',
        refundedChargeId: id,
        refundedCents: 100,
        dispute: 'REFUNDED',
      });
    expect(
      classifyRefundDeadLetter(
        facts({
          provider: {
            kind: 'SEARCH',
            complete: true,
            observations: [refunded('P1'), refunded('P2')],
          },
        }),
      ),
    ).toMatchObject({
      classification: 'UNKNOWN',
      reason: 'PROVIDER_MULTIPLE_REFUNDED_PAYMENTS',
    });
  });

  it('intent e cobranca discordando de valor ou provedor -> UNKNOWN', () => {
    expect(
      classifyRefundDeadLetter(
        facts({
          intent: { amountCents: 99 },
          provider: { kind: 'PAYMENT', observation: obs() },
        }),
      ),
    ).toMatchObject({
      classification: 'UNKNOWN',
      reason: 'LOCAL_INTENT_CONTRADICTS_CHARGE',
    });
  });
});
