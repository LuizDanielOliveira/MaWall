import {
  disputeAcceptReasonsOf,
  disputeAlternativesOf,
  disputeProposalViolation,
  disputeTimeoutActionOf,
  partnerMoneyToCents,
  SUPPORTED_DISPUTE_ALTERNATIVE_TYPES,
} from './channel-dispute-alternatives';

/**
 * A-02 (auditoria Order, 22/08/2026): os botoes da disputa vem das
 * ALTERNATIVAS do HANDSHAKE_DISPUTE, com os limites que o parceiro publicou —
 * nunca de uma tabela fixa por cenario.
 */
describe('disputeAlternativesOf', () => {
  const payload = {
    orderId: 'ext-1',
    at: '2026-08-22T12:00:00.000Z',
    metadata: {
      scenario: 'AFTER_DELIVERY_PARTIALLY',
      alternatives: [
        {
          id: 'alt-refund',
          type: 'REFUND',
          metadata: {
            maxAmount: { value: '25.50', currency: 'BRL' },
            allowedsRefundAmount: [
              { value: '10.00', currency: 'BRL' },
              { value: '25.50', currency: 'BRL' },
            ],
          },
        },
        {
          id: 'alt-time',
          type: 'additional_time',
          metadata: { allowedsAdditionalTime: ['5', '10', 15] },
        },
        { id: 'alt-benefit', type: 'BENEFIT', metadata: {} },
        // Sem id: nao ha para onde POSTar, entao nao vira botao.
        { type: 'REFUND' },
        'lixo',
      ],
    },
  };

  it('le id, tipo (em caixa alta) e os limites de cada alternativa', () => {
    expect(disputeAlternativesOf(payload)).toEqual([
      {
        id: 'alt-refund',
        type: 'REFUND',
        maxAmountCents: 2550,
        allowedAmountsCents: [1000, 2550],
        allowedMinutes: null,
      },
      {
        id: 'alt-time',
        type: 'ADDITIONAL_TIME',
        maxAmountCents: null,
        allowedAmountsCents: null,
        allowedMinutes: [5, 10, 15],
      },
      {
        id: 'alt-benefit',
        type: 'BENEFIT',
        maxAmountCents: null,
        allowedAmountsCents: null,
        allowedMinutes: null,
      },
    ]);
  });

  it('shape inesperado degrada para lista vazia (ACCEPT/REJECT continuam existindo)', () => {
    expect(disputeAlternativesOf(null)).toEqual([]);
    expect(disputeAlternativesOf('x')).toEqual([]);
    expect(
      disputeAlternativesOf({ metadata: { alternatives: 'nao' } }),
    ).toEqual([]);
    expect(disputeAlternativesOf({ metadata: {} })).toEqual([]);
  });

  it('o backend so traduz REFUND e ADDITIONAL_TIME — o resto e informacao, nao botao', () => {
    expect([...SUPPORTED_DISPUTE_ALTERNATIVE_TYPES].sort()).toEqual([
      'ADDITIONAL_TIME',
      'REFUND',
    ]);
  });
});

describe('partnerMoneyToCents', () => {
  it('converte por aritmetica de string, nunca por float', () => {
    expect(partnerMoneyToCents('10.10')).toBe(1010);
    expect(partnerMoneyToCents({ value: '0.05' })).toBe(5);
    expect(partnerMoneyToCents('7')).toBe(700);
    expect(partnerMoneyToCents('7,5')).toBe(750);
    expect(partnerMoneyToCents(12.34)).toBe(1234);
  });

  it('ausente, negativo ou ilegivel e null — nunca zero', () => {
    expect(partnerMoneyToCents(undefined)).toBeNull();
    expect(partnerMoneyToCents(-1)).toBeNull();
    expect(partnerMoneyToCents('abc')).toBeNull();
    expect(partnerMoneyToCents('1.234')).toBeNull();
  });
});

describe('disputeProposalViolation', () => {
  const refund = {
    id: 'a',
    type: 'REFUND',
    maxAmountCents: 2000,
    allowedAmountsCents: null,
    allowedMinutes: null,
  };

  it('reembolso acima do maximo do parceiro e recusado ANTES do POST', () => {
    expect(disputeProposalViolation(refund, { amountCents: 2001 })).toBe(
      'CHANNEL_DISPUTE_REFUND_ABOVE_MAX',
    );
    expect(disputeProposalViolation(refund, { amountCents: 2000 })).toBeNull();
  });

  it('lista de valores permitidos vale literalmente', () => {
    const listed = { ...refund, allowedAmountsCents: [500, 1000] };
    expect(disputeProposalViolation(listed, { amountCents: 700 })).toBe(
      'CHANNEL_DISPUTE_REFUND_NOT_ALLOWED',
    );
    expect(disputeProposalViolation(listed, { amountCents: 1000 })).toBeNull();
  });

  it('minutos fora da lista permitida sao recusados; sem lista, qualquer inteiro passa', () => {
    const time = {
      id: 'b',
      type: 'ADDITIONAL_TIME',
      maxAmountCents: null,
      allowedAmountsCents: null,
      allowedMinutes: [5, 10],
    };
    expect(disputeProposalViolation(time, { minutes: 7 })).toBe(
      'CHANNEL_DISPUTE_MINUTES_NOT_ALLOWED',
    );
    expect(disputeProposalViolation(time, { minutes: 10 })).toBeNull();
    expect(
      disputeProposalViolation(
        { ...time, allowedMinutes: null },
        { minutes: 7 },
      ),
    ).toBeNull();
  });
});

/**
 * O ACEITE DA DISPUTA TAMBEM TEM MOTIVO — 03/09/2026.
 *
 * A doc do accept e explicita: "o payload so precisa ser enviado no corpo da
 * requisicao quando o evento recebe o metadata `acceptCancellationReasons`",
 * e o motivo tem de ser UM DOS que aquele evento listou. A lista e do
 * parceiro e muda por disputa — hardcode reprova homologacao, exatamente
 * como nos motivos de cancelamento.
 */
describe('disputeAcceptReasonsOf', () => {
  it('le a lista do metadata, normaliza e remove repetidos', () => {
    expect(
      disputeAcceptReasonsOf({
        metadata: {
          acceptCancellationReasons: [
            'HIGH_STORE_DEMAND',
            '  store_system_issues ',
            'HIGH_STORE_DEMAND',
            '',
            42,
          ],
        },
      }),
    ).toEqual(['HIGH_STORE_DEMAND', 'STORE_SYSTEM_ISSUES']);
  });

  it('degrada para lista vazia em shape inesperado (o aceite segue sem corpo)', () => {
    expect(disputeAcceptReasonsOf(null)).toEqual([]);
    expect(disputeAcceptReasonsOf({ metadata: {} })).toEqual([]);
    expect(
      disputeAcceptReasonsOf({ metadata: { acceptCancellationReasons: {} } }),
    ).toEqual([]);
  });
});

/**
 * O QUE O SILENCIO DECIDE. `timeoutAction` diz o que o iFood faz sozinho se
 * ninguem responder ate o `expiresAt` — aceitar o cancelamento (reembolsar) ou
 * rejeita-lo. Sao desfechos financeiros OPOSTOS, e sem isso na tela o
 * operador escolhe entre "responder agora" e "deixar passar" sem a unica
 * informacao que torna a escolha racional.
 */
describe('disputeTimeoutActionOf', () => {
  it('le o codigo do parceiro como veio, so aparado e em caixa alta', () => {
    expect(
      disputeTimeoutActionOf({
        metadata: { timeoutAction: ' reject_cancellation ' },
      }),
    ).toBe('REJECT_CANCELLATION');
  });

  it('ausente ou de shape inesperado e null — a tela nao inventa desfecho', () => {
    expect(disputeTimeoutActionOf({ metadata: {} })).toBeNull();
    expect(
      disputeTimeoutActionOf({ metadata: { timeoutAction: 7 } }),
    ).toBeNull();
    expect(disputeTimeoutActionOf(undefined)).toBeNull();
  });
});
