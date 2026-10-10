import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  classifyRefundDeadLetter,
  type DispositionFacts,
} from './refund-dead-letter-disposition';
import {
  parseRefundDispositionArguments,
  readOwnerStatement,
} from './refund-dead-letter-disposition.cli';
import { RefundIntentService } from './refund-intent.service';
import {
  judgePaymentRefund,
  type PaymentVerificationFacts,
} from './refund-payment-verification';

/**
 * QUANDO O PSP NAO PODE SER LIDO, E QUANDO SO SE QUER CONFERIR (10/10/2026).
 *
 * Duas portas novas da CLI de disposicao, com as regras que as fecham:
 *   - `OWNER_ATTESTED_NO_CHARGE`: a declaracao do dono encerra um estorno
 *     morto SO quando o PSP e ilegivel na conta que recebeu E o nosso banco
 *     prova que nada foi capturado;
 *   - `--verify-payment`: le UM pagamento conhecido (GET) e diz se a
 *     devolucao foi registrada uma vez.
 * As provas contra PostgreSQL estao em
 * `refund-dead-letter-disposition.integration.spec.ts` e
 * `pix-charge-lifecycle.integration.spec.ts`.
 */

describe('quem pode ser encerrado pela declaracao do dono', () => {
  function facts(overrides: {
    provider?: DispositionFacts['provider'];
    charge?: Partial<NonNullable<DispositionFacts['charge']>>;
    ledger?: Partial<DispositionFacts['ledger']>;
    intent?: Partial<DispositionFacts['intent']>;
  }): DispositionFacts {
    return {
      intent: {
        id: 'i1',
        amountCents: 800,
        provider: 'mercadopago',
        providerChargeId: null,
        providerRefundedCents: null,
        ...overrides.intent,
      },
      charge: {
        id: 'c1',
        provider: 'mercadopago',
        amountCents: 800,
        status: 'EXPIRED',
        paid: false,
        settled: false,
        billId: null,
        providerChargeId: null,
        ...overrides.charge,
      },
      ledger: { paymentRecorded: false, reversedCents: 0, ...overrides.ledger },
      provider: overrides.provider ?? {
        kind: 'UNAVAILABLE',
        reason: 'ORIGINAL_CREDENTIAL_UNAVAILABLE',
      },
      observedAt: new Date('2026-10-10T12:00:00Z'),
    };
  }

  it.each([
    'ORIGINAL_CREDENTIAL_UNAVAILABLE',
    'ORIGINAL_RECEIVER_OR_ENVIRONMENT_UNAVAILABLE',
  ])('PSP ilegivel na conta (%s) e banco sem captura: atestavel', (reason) => {
    expect(
      classifyRefundDeadLetter(
        facts({ provider: { kind: 'UNAVAILABLE', reason } }),
      ),
    ).toMatchObject({
      classification: 'UNKNOWN',
      applicable: false,
      ownerAttestable: true,
      providerReadBlockedBy: reason,
    });
  });

  it.each([
    ['paidAt no banco', { charge: { paid: true } }],
    ['settledAt no banco', { charge: { settled: true } }],
    ['cobranca ainda PENDING', { charge: { status: 'PENDING' } }],
    ['cobranca paga', { charge: { status: 'SETTLED' } }],
    ['pagamento no razao', { ledger: { paymentRecorded: true } }],
    ['centavo devolvido no intent', { intent: { providerRefundedCents: 1 } }],
    ['intent e cobranca discordam', { intent: { amountCents: 799 } }],
  ] as const)('qualquer sinal local de dinheiro fecha a porta: %s', (_r, o) => {
    expect(
      classifyRefundDeadLetter(facts(o as Parameters<typeof facts>[0])),
    ).toMatchObject({ ownerAttestable: false });
  });

  it.each([
    [{ kind: 'UNAVAILABLE', reason: 'REFERENCE_SEARCH_UNSUPPORTED' }],
    [{ kind: 'UNAVAILABLE', reason: 'PROVIDER_NOT_SUPPORTED' }],
    [{ kind: 'UNAVAILABLE', reason: 'PROVIDER_READ_NOT_CONFIGURED' }],
    [{ kind: 'ERROR', code: 'MERCADOPAGO_CONSULT_FAILED' }],
    [{ kind: 'SEARCH', complete: false, observations: [] }],
  ] as const)(
    'PSP que responde (ou limite da ferramenta) nao abre a porta: %j',
    (provider) => {
      expect(
        classifyRefundDeadLetter(
          facts({ provider: provider as DispositionFacts['provider'] }),
        ),
      ).toMatchObject({ ownerAttestable: false });
    },
  );

  it('PSP legivel com dinheiro capturado continua NOT_REFUNDED, nunca atestavel', () => {
    expect(
      classifyRefundDeadLetter(
        facts({
          provider: {
            kind: 'PAYMENT',
            observation: {
              providerChargeId: 'P1',
              providerStatus: 'approved/accredited',
              paid: true,
              refundedChargeId: null,
              refundedCents: 0,
              providerRefundCount: 0,
              dispute: null,
            },
          },
        }),
      ),
    ).toMatchObject({ classification: 'NOT_REFUNDED', ownerAttestable: false });
  });
});

describe('o servico recusa declaracao invalida antes de abrir transacao', () => {
  const service = new RefundIntentService(
    {
      $transaction: () => {
        throw new Error('nao deveria abrir transacao');
      },
    } as never,
    { enabled: () => false } as never,
    {} as never,
  );
  const base = {
    tenantId: 't1',
    branchId: 'b1',
    refundIntentId: 'i1',
    operator: 'dono',
    reason: 'Declaracao assinada em 09/10',
  };

  it.each([
    [{ statementSha256: 'abc' }],
    [{ statementBytes: 0 }],
    [{ providerReadBlockedBy: 'PROVIDER_ERROR:X' }],
    [{ providerReadBlockedBy: 'REFERENCE_SEARCH_UNSUPPORTED' }],
  ])('%j', async (override) => {
    await expect(
      service.closeDeadLetterByOwnerAttestation({
        ...base,
        attestation: {
          statementSha256: 'a'.repeat(64),
          statementBytes: 10,
          providerReadBlockedBy: 'ORIGINAL_CREDENTIAL_UNAVAILABLE',
          ...override,
        } as never,
      }),
    ).rejects.toThrow('Declaracao do dono invalida');
  });

  it('sem motivo minimo', async () => {
    await expect(
      service.closeDeadLetterByOwnerAttestation({
        ...base,
        reason: 'curto',
        attestation: {
          statementSha256: 'a'.repeat(64),
          statementBytes: 10,
          providerReadBlockedBy: 'ORIGINAL_CREDENTIAL_UNAVAILABLE',
        },
      }),
    ).rejects.toThrow('Informe operador e motivo');
  });
});

describe('a declaracao e lida pelos bytes e identificada pelo SHA-256', () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'declaracao-'));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('hash dos bytes exatos do arquivo', () => {
    const path = join(dir, 'declaracao.txt');
    const text = 'Declaro que o estorno 11111111-aaaa nunca foi cobrado.\n';
    writeFileSync(path, text);
    expect(readOwnerStatement(path)).toEqual({
      sha256: createHash('sha256').update(text).digest('hex'),
      bytes: Buffer.byteLength(text),
      text,
    });
  });

  it('arquivo vazio, diretorio ou grande demais sao recusados', () => {
    const empty = join(dir, 'vazio.txt');
    writeFileSync(empty, '');
    expect(() => readOwnerStatement(empty)).toThrow('entre 1 e');
    expect(() => readOwnerStatement(dir)).toThrow('arquivo');
    const big = join(dir, 'grande.txt');
    writeFileSync(big, 'x'.repeat(64 * 1024 + 1));
    expect(() => readOwnerStatement(big)).toThrow('entre 1 e');
  });
});

describe('argumentos das portas novas', () => {
  const url = 'postgresql://u@db.internal:5432/railway';

  it('aceita a declaracao em leitura (previa) e em apply', () => {
    expect(
      parseRefundDispositionArguments(['--owner-statement-file=d.txt'], url),
    ).toMatchObject({ mode: 'dry-run', ownerStatementPath: 'd.txt' });
    expect(
      parseRefundDispositionArguments(
        [
          '--apply',
          '--intent=a',
          '--actor=dono',
          '--reason=motivo longo',
          '--confirm-db=railway',
          '--owner-statement-file=d.txt',
        ],
        url,
      ),
    ).toMatchObject({ mode: 'apply', ownerStatementPath: 'd.txt' });
  });

  it('a verificacao so le', () => {
    expect(
      parseRefundDispositionArguments(['--verify-payment=180817615060'], url),
    ).toMatchObject({ mode: 'dry-run', verifyPaymentId: '180817615060' });
  });

  it.each([
    [['--verify-payment=abc'], 'id numerico'],
    [['--verify-payment=0'], 'id numerico'],
    [['--verify-payment=1', '--intent=a'], 'so le'],
    [['--verify-payment=1', '--owner-statement-file=d.txt'], 'so le'],
    [
      [
        '--verify-payment=1',
        '--apply',
        '--intent=a',
        '--actor=dono',
        '--reason=motivo longo',
        '--confirm-db=railway',
      ],
      'so le',
    ],
  ])('recusa %j', (argv, mensagem) => {
    expect(() => parseRefundDispositionArguments(argv, url)).toThrow(mensagem);
  });
});

describe('veredito da verificacao de um pagamento devolvido', () => {
  const refunded = {
    kind: 'PAYMENT' as const,
    providerChargeId: '180817615060',
    providerStatus: 'refunded/refunded',
    paid: false,
    refundedChargeId: '180817615060',
    refundedCents: 100,
    providerRefundCount: 1,
  };

  function facts(
    overrides: Partial<PaymentVerificationFacts> = {},
  ): PaymentVerificationFacts {
    return {
      charge: { amountCents: 100, status: 'CANCELLED', billId: 'bill-1' },
      intent: {
        status: 'SUCCEEDED',
        outcome: 'REFUNDED',
        providerRefundedCents: 100,
      },
      ledger: {
        paymentRecorded: true,
        reversals: [{ amountCents: 100, kind: 'REFUND' }],
      },
      provider: refunded,
      ...overrides,
    };
  }

  it('PSP devolvido, intent SUCCEEDED/REFUNDED e uma compensacao: confirmado', () => {
    expect(judgePaymentRefund(facts())).toEqual({
      verdict: 'CONFIRMED_REFUNDED_ONCE',
      reason: 'INTENT_SUCCEEDED',
    });
  });

  it('pre-pago do link (sem conta): confirmado sem razao', () => {
    expect(
      judgePaymentRefund(
        facts({
          charge: { amountCents: 100, status: 'CANCELLED', billId: null },
          ledger: { paymentRecorded: false, reversals: [] },
        }),
      ).verdict,
    ).toBe('CONFIRMED_REFUNDED_ONCE');
  });

  it('devolvido no painel, sem intent: registrado como estorno forcado', () => {
    expect(
      judgePaymentRefund(
        facts({
          intent: null,
          charge: {
            amountCents: 100,
            status: 'CHARGED_BACK',
            billId: 'bill-1',
          },
        }),
      ),
    ).toEqual({
      verdict: 'PSP_REFUNDED_RECORDED_OUTSIDE_INTENT',
      reason: 'REFUNDED_IN_PROVIDER_PANEL',
    });
  });

  it.each([
    [
      'razao sem compensacao',
      { ledger: { paymentRecorded: true, reversals: [] } },
      'PSP_REFUNDED_LOCAL_INCOMPLETE',
    ],
    [
      'intent ainda morto',
      {
        intent: {
          status: 'DEAD_LETTER',
          outcome: null,
          providerRefundedCents: null,
        },
      },
      'PSP_REFUNDED_LOCAL_INCOMPLETE',
    ],
    [
      'duas compensacoes',
      {
        ledger: {
          paymentRecorded: true,
          reversals: [
            { amountCents: 100, kind: 'REFUND' },
            { amountCents: 100, kind: 'REFUND' },
          ],
        },
      },
      'LEDGER_MISMATCH',
    ],
    [
      'compensacao de outro valor',
      {
        ledger: {
          paymentRecorded: true,
          reversals: [{ amountCents: 99, kind: 'REFUND' }],
        },
      },
      'LEDGER_MISMATCH',
    ],
    [
      'PSP ainda aprovado',
      {
        provider: {
          ...refunded,
          providerStatus: 'approved/accredited',
          paid: true,
          refundedChargeId: null,
          refundedCents: 0,
          providerRefundCount: 0,
        },
      },
      'PSP_NOT_REFUNDED',
    ],
    [
      'PSP parcial',
      {
        provider: {
          ...refunded,
          providerStatus: 'approved/partially_refunded',
          refundedChargeId: null,
          refundedCents: 99,
        },
      },
      'UNVERIFIABLE',
    ],
    [
      'credencial ausente',
      {
        provider: {
          kind: 'UNAVAILABLE' as const,
          reason: 'ORIGINAL_CREDENTIAL_UNAVAILABLE',
        },
      },
      'UNVERIFIABLE',
    ],
    ['cobranca desconhecida', { charge: null }, 'UNVERIFIABLE'],
  ] as const)('%s -> %s', (_rotulo, override, verdict) => {
    expect(
      judgePaymentRefund(facts(override as Partial<PaymentVerificationFacts>))
        .verdict,
    ).toBe(verdict);
  });
});
