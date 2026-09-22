import { TenantContextService } from '../database/tenant-context.service';
import { PAYMENT_CHARGE_DISPUTED } from '../operational-alerts/alert.constants';
import {
  AMOUNT_MISMATCH_PREFIX,
  CHARGEBACK_UNSETTLED_PREFIX,
  PAYMENT_CHARGE_STUCK,
  PaymentChargesService,
} from './payment-charges.service';

/**
 * =====================================================================
 * CHARGEBACK E DISPUTA DEIXAM DE NAO EXISTIR (02/09/2026)
 * =====================================================================
 *
 * O QUE ACONTECIA. A reconsulta ao Mercado Pago devolvia `in_mediation`,
 * `charged_back` ou `refunded` como `paid: false`, e `settleIfPaid` — que
 * devolve cedo toda cobranca SETTLED — nem chegava a perguntar. O webhook do
 * provedor avisava, o controller respondia 200, e a cobranca continuava
 * SETTLED com o dinheiro ja fora da conta. Nenhum estado, nenhum alerta,
 * nenhuma linha no razao.
 *
 * O QUE ESTAS PROVAS EXIGEM, na ordem em que o dinheiro se move:
 *
 *  - o CORPO do webhook nunca decide: quem decide e a reconsulta autenticada
 *    ao provedor. Um aviso forjado com o provedor dizendo `approved` nao muda
 *    nada;
 *  - `in_mediation` vira DISPUTED e NAO toca no razao — o dinheiro pode
 *    voltar;
 *  - `charged_back` (e `refunded` sem estorno nosso) vira CHARGED_BACK e o
 *    razao recebe o estorno forcado, UMA vez, com chave derivada da cobranca;
 *  - toda mudanca acende um alerta CRITICAL para o dono;
 *  - nada libera pedido novo;
 *  - o poll da UI numa cobranca SETTLED continua sem consultar o provedor.
 */

const USER = {
  sub: 'u1',
  tenantId: 't1',
  branchId: 'b1',
  email: 'a@b.c',
  authVersion: 1,
} as never;

const CONTA_DA_FILIAL = '516844801';

type Consulta = Record<string, unknown>;
type Linha = Record<string, unknown>;

type EstornoPedido = {
  kind: string;
  amountCents: number;
  reason: string;
  providerReference?: string;
};

type AlertaEmitido = {
  type: string;
  severity: string;
  title: string;
  message: string;
  entity: string;
  entityId: string;
  metadata: Record<string, unknown>;
};

const APROVADO: Consulta = {
  paid: true,
  paidCents: 5000,
  feeCents: 200,
  settlementDateIso: null,
  providerStatus: 'approved',
  providerStatusDetail: 'accredited',
  refundedCents: 0,
  dispute: null,
};
const EM_MEDIACAO: Consulta = {
  paid: false,
  paidCents: null,
  feeCents: null,
  settlementDateIso: null,
  providerStatus: 'in_mediation',
  providerStatusDetail: 'pending_review_manual',
  refundedCents: 0,
  dispute: 'MEDIATION',
};
const CHARGEBACK: Consulta = {
  paid: false,
  paidCents: null,
  feeCents: null,
  settlementDateIso: null,
  providerStatus: 'charged_back',
  providerStatusDetail: 'reimbursed',
  refundedCents: 5000,
  dispute: 'CHARGEBACK',
};
const DEVOLVIDO_LA: Consulta = {
  paid: false,
  paidCents: null,
  feeCents: null,
  settlementDateIso: null,
  providerStatus: 'refunded',
  providerStatusDetail: 'refunded',
  refundedCents: 5000,
  dispute: 'REFUNDED',
};

/** O escopo visto por uma consulta, na hora em que ela rodou. */
type EscopoVisto = {
  kind: string | null;
  tenantId: string | null;
  branchId: string | null;
};

function monta(
  over: {
    charge?: Linha;
    consultas?: Consulta[];
    refundIntents?: number;
    /**
     * O RefundIntent contado acima MORREU na fila (`deadLetteredAt`
     * preenchido). O duble honra o filtro `deadLetteredAt: null`: com ele na
     * consulta, a contagem e zero.
     */
    refundIntentMorta?: boolean;
    reversePaymentRejectsOnce?: Error;
    findChargeback?: unknown;
    /** O journal da liquidacao nao existe: a cobranca nunca entrou no razao. */
    semJournal?: boolean;
    /**
     * A releitura da linha logo depois do CAS estoura UMA vez (soluco de
     * banco, ou o processo caindo ali): e o segundo `findUnique` da chamada.
     */
    relerRejeitaUmaVez?: Error;
    /** O ticket do link para o qual a cobranca aponta, se houver. */
    ticket?: { status: string } | null;
  } = {},
) {
  /*
   * O MESMO `TenantContextService` do servico, para as consultas dubladas
   * poderem registrar EM QUE ESCOPO rodaram. O prisma dublado nao tem guard —
   * e por isso o defeito de escopo do topico de chargebacks passou por aqui
   * (02/09/2026) —, entao o que este arquivo consegue afirmar e o escopo em
   * vigor na hora da consulta, que e o que o guard real le.
   */
  const tenantContext = new TenantContextService();
  const escoposVistos: Record<'registry' | 'findMany', EscopoVisto[]> = {
    registry: [],
    findMany: [],
  };
  const escopoAtual = (): EscopoVisto => {
    const atual = tenantContext.current();
    return {
      kind: atual?.scope?.kind ?? null,
      tenantId: atual?.tenantId ?? null,
      branchId: atual?.branchId ?? null,
    };
  };
  const chargeRow: Linha = {
    id: 'ch-1',
    tenantId: 't1',
    branchId: 'b1',
    billId: 'bill-1',
    billSplitId: null,
    publicOrderTicketId: null,
    provider: 'mercadopago',
    providerChargeId: 'MP_1',
    environment: 'sandbox',
    accountRef: CONTA_DA_FILIAL,
    rail: 'CARD',
    amountCents: 5000,
    status: 'SETTLED',
    settleError: null,
    paidAt: new Date('2026-09-01T12:00:00.000Z'),
    settledAt: new Date('2026-09-01T12:00:01.000Z'),
    expiresAt: new Date('2026-09-01T12:30:00.000Z'),
    disputedAt: null,
    chargedBackAt: null,
    disputeDetail: null,
    ...over.charge,
  };

  type Cas = {
    where: { status?: { in?: string[]; not?: string } | string };
    data: Linha;
  };
  let leiturasDaLinha = 0;
  const prisma = {
    paymentCharge: {
      findUnique: jest.fn(() => {
        leiturasDaLinha += 1;
        if (over.relerRejeitaUmaVez && leiturasDaLinha === 2) {
          return Promise.reject(over.relerRejeitaUmaVez);
        }
        return Promise.resolve({ ...chargeRow });
      }),
      findFirst: jest.fn(() => Promise.resolve({ ...chargeRow })),
      findMany: jest.fn(
        (args: { where: { providerChargeId?: { in?: string[] } } }) => {
          escoposVistos.findMany.push(escopoAtual());
          return Promise.resolve(
            args.where.providerChargeId?.in?.includes(
              String(chargeRow.providerChargeId),
            )
              ? [{ ...chargeRow }]
              : [],
          );
        },
      ),
      // O CAS de verdade: so escreve se o status atual esta no filtro.
      updateMany: jest.fn((args: Cas) => {
        const filtro = args.where.status;
        const atual = String(chargeRow.status);
        const casa =
          filtro === undefined ||
          (typeof filtro === 'string'
            ? filtro === atual
            : filtro.in
              ? filtro.in.includes(atual)
              : filtro.not !== atual);
        if (!casa) return Promise.resolve({ count: 0 });
        Object.assign(chargeRow, args.data);
        return Promise.resolve({ count: 1 });
      }),
      update: jest.fn((args: { data: Linha }) => {
        Object.assign(chargeRow, args.data);
        return Promise.resolve({ ...chargeRow });
      }),
    },
    refundIntent: {
      count: jest.fn((args: { where: { deadLetteredAt?: null } }) =>
        Promise.resolve(
          over.refundIntentMorta && args.where.deadLetteredAt === null
            ? 0
            : (over.refundIntents ?? 0),
        ),
      ),
    },
    idempotencyKey: {
      findFirst: jest.fn(() =>
        Promise.resolve(over.semJournal ? null : { id: 'idem-1' }),
      ),
    },
    externalPaymentRecord: {
      findFirst: jest.fn(() => Promise.resolve({ id: 'pay-1' })),
    },
    paymentProviderAccount: {
      findFirst: jest.fn((args: { where: { externalAccountRef?: string } }) =>
        Promise.resolve(
          args.where.externalAccountRef === CONTA_DA_FILIAL
            ? { tenantId: 't1', branchId: 'b1' }
            : null,
        ),
      ),
    },
    publicOrderTicket: {
      findFirst: jest.fn(() => Promise.resolve(over.ticket ?? null)),
    },
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation(
    (callback: (client: typeof prisma) => Promise<unknown>) => callback(prisma),
  );

  const consultas = [...(over.consultas ?? [APROVADO])];
  const consultCharge = jest.fn(() =>
    Promise.resolve(consultas.length > 1 ? consultas.shift() : consultas[0]),
  );
  const provedor = {
    provider: 'mercadopago',
    environment: 'sandbox' as const,
    accountRef: CONTA_DA_FILIAL,
    publicKey: 'TEST-chave',
    consultCharge,
    findChargeback:
      over.findChargeback === undefined
        ? jest.fn(() =>
            Promise.resolve({ chargebackId: 'cb-1', paymentIds: ['MP_1'] }),
          )
        : over.findChargeback,
  };
  const pixRegistry = {
    for: jest.fn(() => {
      escoposVistos.registry.push(escopoAtual());
      return Promise.resolve(provedor);
    }),
    availableFor: jest.fn().mockResolvedValue(true),
  };
  const cardRegistry = {
    for: jest.fn().mockResolvedValue(provedor),
    publicKeyFor: jest.fn().mockResolvedValue('TEST-chave'),
  };
  const pagseguro = {
    enabled: jest.fn().mockReturnValue(false),
    environment: jest.fn().mockReturnValue('sandbox'),
    consultCharge: jest.fn(),
  };
  // Tipados, e nao lidos com `as` depois: as afirmacoes que importam aqui sao
  // sobre os ARGUMENTOS (valor, chave, motivo), e um cast apagaria o lugar
  // onde o compilador ainda podia discordar.
  const reversePayment = jest.fn<
    Promise<unknown>,
    [Record<string, unknown>, string, string, EstornoPedido, string]
  >(() => Promise.resolve({ id: 'bill-1' }));
  if (over.reversePaymentRejectsOnce) {
    reversePayment.mockRejectedValueOnce(over.reversePaymentRejectsOnce);
  }
  const bills = { registerPayment: jest.fn(), reversePayment };
  const alerts = {
    createOrUpdate: jest.fn<Promise<{ id: string }>, [AlertaEmitido]>(() =>
      Promise.resolve({ id: 'a-1' }),
    ),
    resolveByReference: jest.fn().mockResolvedValue(1),
  };
  const release = { releaseAfterPayment: jest.fn().mockResolvedValue(true) };
  const refunds = {
    createForPublicOrderWithin: jest.fn<
      Promise<unknown[]>,
      [
        unknown,
        {
          tenantId: string;
          branchId: string;
          publicOrderTicketId: string;
          reason: string;
          createdBy: string;
        },
      ]
    >(() => Promise.resolve([{ id: 'ri-1' }])),
  };

  const service = new PaymentChargesService(
    prisma as never,
    pagseguro as never,
    bills as never,
    tenantContext,
    refunds as never,
    pixRegistry,
    cardRegistry,
    undefined,
    release as never,
    alerts as never,
  );
  return {
    service,
    prisma,
    bills,
    alerts,
    release,
    refunds,
    provedor,
    chargeRow,
    consultCharge,
    escoposVistos,
  };
}

function alertaEmitido(
  alerts: {
    createOrUpdate: jest.Mock<Promise<{ id: string }>, [AlertaEmitido]>;
  },
  indice = 0,
): AlertaEmitido {
  return alerts.createOrUpdate.mock.calls[indice][0];
}

describe('chargeback consumado no provedor', () => {
  it('SETTLED + charged_back -> CHARGED_BACK, estorno forcado no razao e alerta', async () => {
    const { service, bills, alerts, chargeRow } = monta({
      consultas: [CHARGEBACK],
    });

    await expect(
      service.settleFromWebhook('MP_1', 'mercadopago'),
    ).resolves.toBe('OK');

    expect(chargeRow.status).toBe('CHARGED_BACK');
    expect(chargeRow.chargedBackAt).toBeInstanceOf(Date);
    expect(chargeRow.disputedAt).toBeInstanceOf(Date);
    expect(chargeRow.disputeDetail).toBe('charged_back/reimbursed');

    // O LANCAMENTO DE ESTORNO FORCADO: uma vez, pela chave derivada da
    // cobranca, com o comprovante do provedor e o valor que ele afirma ter
    // tirado da conta.
    expect(bills.reversePayment).toHaveBeenCalledTimes(1);
    const [ator, billId, paymentId, dto, chave] =
      bills.reversePayment.mock.calls[0];
    expect(ator).toMatchObject({ tenantId: 't1', branchId: 'b1' });
    expect(billId).toBe('bill-1');
    expect(paymentId).toBe('pay-1');
    expect(dto).toMatchObject({
      kind: 'REFUND',
      amountCents: 5000,
      providerReference: 'MP_1',
    });
    expect(dto.reason).toMatch(/chargeback/i);
    expect(chave).toBe('payment-charge-chargeback:ch-1');

    // A CAMPAINHA, com o contexto acionavel.
    expect(alerts.createOrUpdate).toHaveBeenCalledTimes(1);
    expect(alertaEmitido(alerts)).toMatchObject({
      type: PAYMENT_CHARGE_DISPUTED,
      severity: 'CRITICAL',
      entity: 'PaymentCharge',
      entityId: 'ch-1',
      metadata: {
        attention: 'DISPUTE',
        dispute: 'CHARGEBACK',
        providerChargeId: 'MP_1',
        amountCents: 5000,
        billId: 'bill-1',
        ledgerReversed: true,
      },
    });
    expect(alertaEmitido(alerts).title.length).toBeGreaterThan(0);
    expect(alertaEmitido(alerts).message).toMatch(/chargeback/i);
  });

  it('a reentrega do mesmo webhook nao estorna duas vezes nem reabre estado', async () => {
    const { service, bills, chargeRow, consultCharge } = monta({
      consultas: [CHARGEBACK],
    });

    await service.settleFromWebhook('MP_1', 'mercadopago');
    await expect(
      service.settleFromWebhook('MP_1', 'mercadopago'),
    ).resolves.toBe('OK');

    expect(chargeRow.status).toBe('CHARGED_BACK');
    expect(bills.reversePayment).toHaveBeenCalledTimes(1);
    // CHARGED_BACK e terminal e ja esta no razao: a reentrega nem consulta.
    expect(consultCharge).toHaveBeenCalledTimes(1);
  });

  it('o valor estornado no razao e o que o provedor afirma ter tirado; ilegivel -> o valor inteiro', async () => {
    const parcial = monta({
      consultas: [{ ...CHARGEBACK, refundedCents: 3000 }],
    });
    await parcial.service.settleFromWebhook('MP_1', 'mercadopago');
    expect(parcial.bills.reversePayment.mock.calls[0][3]).toMatchObject({
      amountCents: 3000,
    });

    const ilegivel = monta({
      consultas: [{ ...CHARGEBACK, refundedCents: null }],
    });
    await ilegivel.service.settleFromWebhook('MP_1', 'mercadopago');
    expect(ilegivel.bills.reversePayment.mock.calls[0][3]).toMatchObject({
      amountCents: 5000,
    });
  });

  it('razao recusa o estorno forcado: CHARGED_BACK fica, marcador acende, webhook pede reentrega — e a reentrega conclui', async () => {
    const { service, bills, alerts, chargeRow } = monta({
      consultas: [CHARGEBACK],
      reversePaymentRejectsOnce: new Error('CASH_REGISTER_REQUIRED'),
    });

    // O status muda ANTES do razao: o dinheiro ja saiu, e esconder isso
    // porque o lancamento falhou seria a mentira mais cara.
    await expect(
      service.settleFromWebhook('MP_1', 'mercadopago'),
    ).resolves.toBe('RETRY');
    expect(chargeRow.status).toBe('CHARGED_BACK');
    expect(String(chargeRow.settleError)).toMatch(
      new RegExp(`^${CHARGEBACK_UNSETTLED_PREFIX}`),
    );
    expect(alertaEmitido(alerts).metadata).toMatchObject({
      ledgerReversed: false,
    });

    // A reentrega (ou o "Reconsultar" da tela) retenta pela MESMA chave.
    await expect(
      service.settleFromWebhook('MP_1', 'mercadopago'),
    ).resolves.toBe('OK');
    expect(bills.reversePayment).toHaveBeenCalledTimes(2);
    expect(bills.reversePayment.mock.calls[1][4]).toBe(
      'payment-charge-chargeback:ch-1',
    );
    expect(chargeRow.settleError).toBeNull();
    expect(chargeRow.status).toBe('CHARGED_BACK');
  });

  it('pre-pagamento do link (PAID sobre o ticket) com chargeback: CHARGED_BACK, sem razao, sem liberar pedido', async () => {
    const { service, bills, release, alerts, chargeRow } = monta({
      charge: {
        billId: null,
        publicOrderTicketId: 'ticket-1',
        status: 'PAID',
        settledAt: null,
      },
      consultas: [CHARGEBACK],
    });

    await service.settleFromWebhook('MP_1', 'mercadopago');

    expect(chargeRow.status).toBe('CHARGED_BACK');
    // Nao ha conta: nao ha o que estornar no razao — e por isso o marcador
    // de "razao pendente" NAO e escrito. E NADA acende a fila.
    expect(chargeRow.settleError).toBeNull();
    expect(bills.reversePayment).not.toHaveBeenCalled();
    expect(bills.registerPayment).not.toHaveBeenCalled();
    expect(release.releaseAfterPayment).not.toHaveBeenCalled();
    expect(alertaEmitido(alerts).metadata).toMatchObject({
      dispute: 'CHARGEBACK',
      billId: null,
    });
  });
});

describe('disputa aberta (mediacao)', () => {
  it('SETTLED + in_mediation -> DISPUTED, razao intocado, alerta', async () => {
    const { service, bills, alerts, chargeRow } = monta({
      consultas: [EM_MEDIACAO],
    });

    await expect(
      service.settleFromWebhook('MP_1', 'mercadopago'),
    ).resolves.toBe('OK');

    expect(chargeRow.status).toBe('DISPUTED');
    expect(chargeRow.disputedAt).toBeInstanceOf(Date);
    expect(chargeRow.chargedBackAt).toBeNull();
    expect(bills.reversePayment).not.toHaveBeenCalled();
    expect(alertaEmitido(alerts).metadata).toMatchObject({
      attention: 'DISPUTE',
      dispute: 'MEDIATION',
      ledgerReversed: false,
    });
  });

  it('disputa resolvida a favor da casa: approved de novo -> volta a SETTLED e o alerta se resolve', async () => {
    const { service, alerts, chargeRow } = monta({
      consultas: [EM_MEDIACAO, APROVADO],
    });

    await service.settleFromWebhook('MP_1', 'mercadopago');
    expect(chargeRow.status).toBe('DISPUTED');

    await expect(
      service.settleFromWebhook('MP_1', 'mercadopago'),
    ).resolves.toBe('OK');
    expect(chargeRow.status).toBe('SETTLED');
    // O historico fica: a cobranca JA foi contestada uma vez.
    expect(chargeRow.disputedAt).toBeInstanceOf(Date);
    expect(alerts.resolveByReference).toHaveBeenCalledWith(
      't1',
      'b1',
      [PAYMENT_CHARGE_DISPUTED],
      'PaymentCharge',
      'ch-1',
    );
  });

  it('disputa que vira chargeback: DISPUTED + charged_back -> CHARGED_BACK com estorno', async () => {
    const { service, bills, chargeRow } = monta({
      consultas: [EM_MEDIACAO, CHARGEBACK],
    });

    await service.settleFromWebhook('MP_1', 'mercadopago');
    await service.settleFromWebhook('MP_1', 'mercadopago');

    expect(chargeRow.status).toBe('CHARGED_BACK');
    expect(bills.reversePayment).toHaveBeenCalledTimes(1);
  });
});

describe('o corpo do webhook nunca decide', () => {
  it('aviso "de chargeback" com o provedor confirmando approved: nada muda', async () => {
    const { service, bills, alerts, chargeRow, prisma } = monta({
      consultas: [APROVADO],
    });

    await expect(
      service.settleFromWebhook('MP_1', 'mercadopago'),
    ).resolves.toBe('OK');

    expect(chargeRow.status).toBe('SETTLED');
    expect(bills.reversePayment).not.toHaveBeenCalled();
    // SETTLED continua sendo SETTLED: nem se re-liquida, nem se reescreve.
    expect(bills.registerPayment).not.toHaveBeenCalled();
    expect(prisma.paymentCharge.update).not.toHaveBeenCalled();
    expect(alerts.createOrUpdate).not.toHaveBeenCalled();
  });

  it('o poll da UI numa cobranca SETTLED continua sem consultar o provedor', async () => {
    const { service, consultCharge } = monta({ consultas: [CHARGEBACK] });

    await service.refreshAndSettle(USER, 'ch-1');

    // Reconsultar toda cobranca liquidada a cada poll seria uma chamada de
    // rede por tela aberta; o webhook e a porta da disputa.
    expect(consultCharge).not.toHaveBeenCalled();
  });
});

describe('estorno feito no provedor, fora do sistema', () => {
  it('refunded sem RefundIntent nosso -> CHARGED_BACK com estorno forcado que nomeia a devolucao', async () => {
    const { service, bills, alerts, chargeRow } = monta({
      charge: { rail: 'PIX' },
      consultas: [DEVOLVIDO_LA],
    });

    await service.settleFromWebhook('MP_1', 'mercadopago');

    expect(chargeRow.status).toBe('CHARGED_BACK');
    expect(bills.reversePayment).toHaveBeenCalledTimes(1);
    expect(bills.reversePayment.mock.calls[0][3].reason).toMatch(/devolu/i);
    expect(alertaEmitido(alerts).metadata).toMatchObject({
      dispute: 'REFUNDED',
    });
  });

  it('refunded COM RefundIntent nosso: e a nossa devolucao chegando — intocado', async () => {
    const { service, bills, alerts, chargeRow } = monta({
      consultas: [DEVOLVIDO_LA],
      refundIntents: 1,
    });

    await expect(
      service.settleFromWebhook('MP_1', 'mercadopago'),
    ).resolves.toBe('OK');

    // O saga de estorno e dono desta cobranca: ele escreve o razao pela chave
    // dele, e um segundo lancamento aqui devolveria o dinheiro duas vezes.
    expect(chargeRow.status).toBe('SETTLED');
    expect(bills.reversePayment).not.toHaveBeenCalled();
    expect(alerts.createOrUpdate).not.toHaveBeenCalled();
  });

  it('chargeback COM RefundIntent nosso: o estado muda e avisa, mas o razao fica com o saga', async () => {
    const { service, bills, alerts, chargeRow } = monta({
      consultas: [CHARGEBACK],
      refundIntents: 1,
    });

    await service.settleFromWebhook('MP_1', 'mercadopago');

    expect(chargeRow.status).toBe('CHARGED_BACK');
    expect(bills.reversePayment).not.toHaveBeenCalled();
    // O razao e do saga: nenhum marcador de "razao pendente" e escrito aqui.
    expect(chargeRow.settleError).toBeNull();
    expect(alertaEmitido(alerts).metadata).toMatchObject({
      ledgerReversed: false,
    });
  });

  /*
   * SAGA MORTO NAO E SAGA. Ate 02/09/2026 a contagem era de QUALQUER
   * RefundIntent, e uma devolucao que morreu na fila (DEAD_LETTER) contava
   * como "quem atualiza o razao e ela": a cobranca virava CHARGED_BACK sem
   * reversao e o alerta prometia um lancamento que nunca viria. Morta, a
   * saga nunca escreveu o razao e nao vai escrever; o estorno forcado daqui
   * e o unico caminho pelo qual ele volta a bater.
   */
  it('chargeback com RefundIntent MORTA na fila: o razao recebe o estorno forcado, como se nao houvesse saga', async () => {
    const { service, bills, alerts, chargeRow } = monta({
      consultas: [CHARGEBACK],
      refundIntents: 1,
      refundIntentMorta: true,
    });

    await expect(
      service.settleFromWebhook('MP_1', 'mercadopago'),
    ).resolves.toBe('OK');

    expect(chargeRow.status).toBe('CHARGED_BACK');
    expect(bills.reversePayment).toHaveBeenCalledTimes(1);
    expect(bills.reversePayment.mock.calls[0][4]).toBe(
      'payment-charge-chargeback:ch-1',
    );
    expect(alertaEmitido(alerts).metadata).toMatchObject({
      ledgerReversed: true,
    });
  });

  it('refunded com RefundIntent MORTA: e a devolucao que o operador fez no painel, e o razao a recebe', async () => {
    const { service, bills, chargeRow } = monta({
      consultas: [DEVOLVIDO_LA],
      refundIntents: 1,
      refundIntentMorta: true,
    });

    await service.settleFromWebhook('MP_1', 'mercadopago');

    expect(chargeRow.status).toBe('CHARGED_BACK');
    expect(bills.reversePayment).toHaveBeenCalledTimes(1);
    expect(bills.reversePayment.mock.calls[0][3].reason).toMatch(/devolu/i);
  });
});

describe('marcador com erro permanente nao pede reentrega', () => {
  /*
   * A cobranca que NUNCA entrou no razao (PAID + SETTLE_BLOCKED, por exemplo)
   * nao tem pagamento a reverter, e nenhuma reentrega do provedor cria um: o
   * status ja e CHARGED_BACK e a liquidacao que registraria o pagamento nao
   * roda mais. Ate 02/09/2026 o webhook respondia RETRY para esse marcador,
   * e o Mercado Pago retentava `reversePayment` a cada reentrega, por horas,
   * contra um journal que nao existe. O fato fica gravado e visivel (o
   * marcador em "Dinheiro preso"); a resposta ao provedor e OK.
   */
  it('journal da liquidacao ausente: CHARGED_BACK com o marcador, alerta sem razao, e o webhook responde OK', async () => {
    const { service, bills, alerts, chargeRow } = monta({
      consultas: [CHARGEBACK],
      semJournal: true,
    });

    await expect(
      service.settleFromWebhook('MP_1', 'mercadopago'),
    ).resolves.toBe('OK');

    expect(chargeRow.status).toBe('CHARGED_BACK');
    expect(String(chargeRow.settleError)).toMatch(
      /^CHARGEBACK_UNSETTLED:5000:CHARGEBACK:CHARGEBACK_JOURNAL_MISSING$/,
    );
    expect(bills.reversePayment).not.toHaveBeenCalled();
    expect(alertaEmitido(alerts).metadata).toMatchObject({
      ledgerReversed: false,
    });
    // A nota NAO manda "registrar o estorno manualmente na conta": nao ha
    // pagamento no razao, e quem seguisse essa instrucao o corromperia.
    expect(alertaEmitido(alerts).message).toMatch(
      /não foi localizado no razão/,
    );
    expect(alertaEmitido(alerts).message).not.toMatch(/registre o estorno/);

    // O topico de chargebacks tambem: a mesma linha, a mesma resposta.
    await expect(
      service.settleFromChargebackNotice(
        'cb-1',
        'mercadopago',
        CONTA_DA_FILIAL,
      ),
    ).resolves.toBe('OK');
    expect(bills.reversePayment).not.toHaveBeenCalled();
  });

  it('erro transitorio (caixa fechado) continua pedindo reentrega', async () => {
    const { service } = monta({
      consultas: [CHARGEBACK],
      reversePaymentRejectsOnce: new Error('CASH_REGISTER_REQUIRED'),
    });

    await expect(
      service.settleFromWebhook('MP_1', 'mercadopago'),
    ).resolves.toBe('RETRY');
  });
});

describe('o topico de chargebacks do provedor', () => {
  /*
   * O aviso de chargeback traz o id do CHARGEBACK, nao do pagamento. Quem
   * traduz um no outro e a consulta autenticada com a credencial da conta
   * que o corpo APONTA (`user_id`) — o corpo escolhe a quem perguntar, nunca
   * o que responder. A cobranca so muda pela reconsulta do PAGAMENTO, o mesmo
   * caminho do topico `payment`.
   */
  it('conta conhecida: consulta o chargeback, acha o pagamento e converge a cobranca', async () => {
    const { service, provedor, consultCharge, chargeRow, bills } = monta({
      consultas: [CHARGEBACK],
    });

    await expect(
      service.settleFromChargebackNotice(
        'cb-1',
        'mercadopago',
        CONTA_DA_FILIAL,
      ),
    ).resolves.toBe('OK');

    expect(provedor.findChargeback).toHaveBeenCalledWith('cb-1');
    expect(consultCharge).toHaveBeenCalledWith('MP_1', {
      referenceId: 'ch-1',
      amountCents: 5000,
      hasCapturedPayment: true,
    });
    expect(chargeRow.status).toBe('CHARGED_BACK');
    expect(bills.reversePayment).toHaveBeenCalledTimes(1);
  });

  it('conta desconhecida ou ausente: nada e consultado e nada muda', async () => {
    const { service, provedor, consultCharge, chargeRow } = monta({
      consultas: [CHARGEBACK],
    });

    await expect(
      service.settleFromChargebackNotice('cb-1', 'mercadopago', '999'),
    ).resolves.toBe('OK');
    await expect(
      service.settleFromChargebackNotice('cb-1', 'mercadopago', null),
    ).resolves.toBe('OK');

    expect(provedor.findChargeback).not.toHaveBeenCalled();
    expect(consultCharge).not.toHaveBeenCalled();
    expect(chargeRow.status).toBe('SETTLED');
  });

  it('chargeback que o provedor nao conhece: no-op com 200, sem reentrega perpetua', async () => {
    const { service, consultCharge, chargeRow } = monta({
      consultas: [CHARGEBACK],
      findChargeback: jest.fn().mockResolvedValue(null),
    });

    await expect(
      service.settleFromChargebackNotice(
        'cb-1',
        'mercadopago',
        CONTA_DA_FILIAL,
      ),
    ).resolves.toBe('OK');

    expect(consultCharge).not.toHaveBeenCalled();
    expect(chargeRow.status).toBe('SETTLED');
  });

  it('pagamento apontado que nao e desta conta: fica onde esta', async () => {
    const { service, consultCharge, chargeRow } = monta({
      consultas: [CHARGEBACK],
      findChargeback: jest.fn().mockResolvedValue({
        chargebackId: 'cb-1',
        paymentIds: ['MP_DE_OUTRO'],
      }),
    });

    await expect(
      service.settleFromChargebackNotice(
        'cb-1',
        'mercadopago',
        CONTA_DA_FILIAL,
      ),
    ).resolves.toBe('OK');

    expect(consultCharge).not.toHaveBeenCalled();
    expect(chargeRow.status).toBe('SETTLED');
  });

  it('falha de transporte na consulta do chargeback pede reentrega', async () => {
    const { service } = monta({
      findChargeback: jest.fn().mockRejectedValue(new Error('socket hang up')),
    });

    await expect(
      service.settleFromChargebackNotice(
        'cb-1',
        'mercadopago',
        CONTA_DA_FILIAL,
      ),
    ).resolves.toBe('RETRY');
  });

  /*
   * O ESCOPO EM QUE O TOPICO CONSULTA — o que o prisma dublado nao pega.
   *
   * O escopo de sistema do topico termina no lookup da conta; dali em diante
   * registry (`paymentProviderAccount`) e `paymentCharge.findMany` sao
   * consultas a modelos tenant-scoped, e o guard real recusa qualquer uma
   * delas fora de um TenantScope (`TenantScopeRequiredError`, em todo modo
   * que nao seja `off`). Ate 02/09/2026 as duas rodavam SEM escopo: contra
   * Postgres o topico respondia RETRY para sempre, e este arquivo ficava
   * verde porque o duble nao recusa nada. A prova contra o banco esta em
   * `mercadopago-chargeback-notice.integration.spec.ts`; aqui fica a
   * afirmacao barata sobre o escopo em vigor em cada consulta.
   */
  it('registry e busca da cobranca rodam no TenantScope da filial dona da conta, com origem de webhook', async () => {
    const { service, escoposVistos } = monta({ consultas: [CHARGEBACK] });

    await expect(
      service.settleFromChargebackNotice(
        'cb-1',
        'mercadopago',
        CONTA_DA_FILIAL,
      ),
    ).resolves.toBe('OK');

    const daFilial: EscopoVisto = {
      kind: 'tenant',
      tenantId: 't1',
      branchId: 'b1',
    };
    expect(escoposVistos.registry).toEqual([daFilial]);
    expect(escoposVistos.findMany).toEqual([daFilial]);
  });
});

describe('a janela entre o CAS e o razao (02/09/2026)', () => {
  /*
   * ATE AQUI o marcador `CHARGEBACK_UNSETTLED:` so era escrito no catch do
   * lancamento. Se o processo caisse (deploy, OOM) ou a releitura estourasse
   * entre o CAS para CHARGED_BACK e a chamada ao razao, a linha ficava
   * CHARGED_BACK com `settleError` nulo: sem PaymentReversal, sem alerta, e
   * a reentrega do webhook, o "Reconsultar" e a varredura respondiam OK sem
   * fazer nada — "CHARGED_BACK sem marcador" e a forma de "razao ja bate".
   * O provedor tinha tirado o dinheiro e o razao seguia contando-o.
   */
  it('processo cai logo depois do CAS: a linha ja carrega o marcador, e a reentrega lanca o estorno e avisa', async () => {
    const { service, bills, alerts, chargeRow } = monta({
      consultas: [CHARGEBACK],
      relerRejeitaUmaVez: new Error('connection reset'),
    });

    await expect(
      service.settleFromWebhook('MP_1', 'mercadopago'),
    ).resolves.toBe('RETRY');
    expect(chargeRow.status).toBe('CHARGED_BACK');
    expect(bills.reversePayment).not.toHaveBeenCalled();
    expect(alerts.createOrUpdate).not.toHaveBeenCalled();
    // O ESTADO E AUTO-DESCRITIVO: CHARGED_BACK + marcador == razao pendente,
    // com valor e forma dentro dele, ANTES de qualquer tentativa.
    expect(chargeRow.settleError).toBe(
      `${CHARGEBACK_UNSETTLED_PREFIX}5000:CHARGEBACK:PENDING`,
    );

    // A reentrega conclui o que faltava: lancamento pela mesma chave,
    // marcador limpo, e a campainha perdida na queda toca agora.
    await expect(
      service.settleFromWebhook('MP_1', 'mercadopago'),
    ).resolves.toBe('OK');
    expect(bills.reversePayment).toHaveBeenCalledTimes(1);
    expect(bills.reversePayment.mock.calls[0][3]).toMatchObject({
      kind: 'REFUND',
      amountCents: 5000,
    });
    expect(bills.reversePayment.mock.calls[0][4]).toBe(
      'payment-charge-chargeback:ch-1',
    );
    expect(chargeRow.settleError).toBeNull();
    expect(alerts.createOrUpdate).toHaveBeenCalledTimes(1);
    expect(alertaEmitido(alerts).metadata).toMatchObject({
      dispute: 'CHARGEBACK',
      ledgerReversed: true,
    });
  });

  it('o valor no marcador e o que o provedor afirma ter tirado: a retomada lanca esse valor, nao o inteiro', async () => {
    const { service, bills, chargeRow } = monta({
      consultas: [{ ...CHARGEBACK, refundedCents: 3000 }],
      relerRejeitaUmaVez: new Error('connection reset'),
    });

    await service.settleFromWebhook('MP_1', 'mercadopago');
    expect(chargeRow.settleError).toBe(
      `${CHARGEBACK_UNSETTLED_PREFIX}3000:CHARGEBACK:PENDING`,
    );

    await service.settleFromWebhook('MP_1', 'mercadopago');
    expect(bills.reversePayment.mock.calls[0][3]).toMatchObject({
      amountCents: 3000,
    });
  });
});

describe('a varredura retenta o estorno forcado', () => {
  /*
   * Ate 02/09/2026 a varredura nao olhava CHARGED_BACK: a retentativa do
   * estorno forcado dependia de o provedor reentregar (janela finita) ou de
   * um humano clicar em "Reconsultar". Agora CHARGED_BACK com marcador entra
   * na mesma varredura das cobrancas presas, pela mesma chave.
   */
  const PRESA_COM_MARCADOR: Linha = {
    status: 'CHARGED_BACK',
    disputedAt: new Date('2026-09-01T13:00:00.000Z'),
    chargedBackAt: new Date('2026-09-01T13:00:00.000Z'),
    disputeDetail: 'charged_back/reimbursed',
    settleError: `${CHARGEBACK_UNSETTLED_PREFIX}5000:CHARGEBACK:CASH_REGISTER_REQUIRED`,
  };
  const DA_FILIAL = { scope: { tenantId: 't1', branchId: 'b1' }, graceMs: 0 };
  const LOCALIZADOR = { id: 'ch-1', tenantId: 't1', branchId: 'b1' };

  it('CHARGED_BACK com marcador entra na varredura, que lanca pela mesma chave e limpa o marcador', async () => {
    const { service, prisma, bills, alerts, chargeRow } = monta({
      charge: PRESA_COM_MARCADOR,
    });
    prisma.paymentCharge.findMany.mockResolvedValueOnce([LOCALIZADOR]);

    const resumo = await service.reconcileStuckCharges(DA_FILIAL);

    const consulta = prisma.paymentCharge.findMany.mock
      .calls[0][0] as unknown as { where: { OR: unknown[] } };
    expect(consulta.where.OR).toContainEqual({
      providerChargeId: { not: null },
      status: 'CHARGED_BACK',
      settleError: { startsWith: CHARGEBACK_UNSETTLED_PREFIX },
    });
    expect(bills.reversePayment).toHaveBeenCalledTimes(1);
    expect(bills.reversePayment.mock.calls[0][4]).toBe(
      'payment-charge-chargeback:ch-1',
    );
    expect(chargeRow.settleError).toBeNull();
    expect(resumo).toMatchObject({
      scanned: 1,
      settled: 1,
      requiresManual: 0,
      failed: 0,
    });
    expect(alertaEmitido(alerts).metadata).toMatchObject({
      ledgerReversed: true,
    });
  });

  it('razao recusa de novo: o marcador fica e a linha conta como exigindo humano', async () => {
    const { service, prisma, bills, chargeRow } = monta({
      charge: PRESA_COM_MARCADOR,
      reversePaymentRejectsOnce: new Error('CASH_REGISTER_REQUIRED'),
    });
    prisma.paymentCharge.findMany.mockResolvedValueOnce([LOCALIZADOR]);

    const resumo = await service.reconcileStuckCharges(DA_FILIAL);

    expect(bills.reversePayment).toHaveBeenCalledTimes(1);
    expect(String(chargeRow.settleError)).toMatch(
      new RegExp(`^${CHARGEBACK_UNSETTLED_PREFIX}5000:CHARGEBACK:`),
    );
    expect(resumo).toMatchObject({ scanned: 1, settled: 0, requiresManual: 1 });
  });
});

describe('a casa ganha a disputa depois de o ticket ter sido decidido (02/09/2026)', () => {
  /*
   * Um pre-pagamento DISPUTED e invisivel para a recusa, a expiracao e o
   * cancelamento pelo cliente (eles so trancam PENDING/PAID/SETTLED — certo,
   * porque devolver e depois perder a disputa seria devolver duas vezes).
   * Ate aqui, quando a casa ganhava, a cobranca voltava a PAID sobre um
   * ticket ja decidido: dinheiro retido do cliente, sem devolucao, sem
   * alerta, e o rastreio publico dizendo "pago" ao lado de "recusado".
   */
  const PRE_PAGAMENTO_DISPUTADO: Linha = {
    billId: null,
    publicOrderTicketId: 'ticket-1',
    status: 'DISPUTED',
    settledAt: null,
    disputedAt: new Date('2026-09-01T13:00:00.000Z'),
    disputeDetail: 'in_mediation/pending_review_manual',
  };

  it.each(['REJECTED', 'EXPIRED', 'CANCELLED_BY_CUSTOMER'])(
    'ticket %s: a cobranca volta a PAID e a devolucao ao cliente nasce na mesma transacao',
    async (status) => {
      const { service, refunds, alerts, prisma, chargeRow } = monta({
        charge: PRE_PAGAMENTO_DISPUTADO,
        ticket: { status },
        consultas: [APROVADO],
      });

      await expect(
        service.settleFromWebhook('MP_1', 'mercadopago'),
      ).resolves.toBe('OK');

      expect(chargeRow.status).toBe('PAID');
      expect(chargeRow.settleError).toBeNull();
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(refunds.createForPublicOrderWithin).toHaveBeenCalledTimes(1);
      expect(refunds.createForPublicOrderWithin.mock.calls[0][1]).toMatchObject(
        {
          tenantId: 't1',
          branchId: 'b1',
          publicOrderTicketId: 'ticket-1',
        },
      );
      expect(alerts.resolveByReference).toHaveBeenCalledWith(
        't1',
        'b1',
        [PAYMENT_CHARGE_DISPUTED],
        'PaymentCharge',
        'ch-1',
      );
      // Nao e dinheiro preso: a devolucao tem dono (o executor de intents).
      expect(alerts.createOrUpdate).not.toHaveBeenCalled();
    },
  );

  it('ticket ACCEPTED (aceite anterior a trava do inbox): PAID com marcador descritivo e campainha de dinheiro preso', async () => {
    const { service, refunds, alerts, chargeRow } = monta({
      charge: PRE_PAGAMENTO_DISPUTADO,
      ticket: { status: 'ACCEPTED' },
      consultas: [APROVADO],
    });

    await service.settleFromWebhook('MP_1', 'mercadopago');

    expect(chargeRow.status).toBe('PAID');
    expect(chargeRow.settleError).toBe('DISPUTE_WON_TICKET_ACCEPTED');
    expect(refunds.createForPublicOrderWithin).not.toHaveBeenCalled();
    expect(alerts.createOrUpdate).toHaveBeenCalledTimes(1);
    expect(alertaEmitido(alerts)).toMatchObject({
      type: PAYMENT_CHARGE_STUCK,
      entity: 'PaymentCharge',
      entityId: 'ch-1',
      metadata: { failureType: 'DISPUTE_WON_TICKET_ACCEPTED' },
    });
  });

  it('ticket ainda PENDING_REVIEW: volta a PAID e espera o aceite, sem devolucao e sem alarme', async () => {
    const { service, refunds, alerts, chargeRow } = monta({
      charge: PRE_PAGAMENTO_DISPUTADO,
      ticket: { status: 'PENDING_REVIEW' },
      consultas: [APROVADO],
    });

    await service.settleFromWebhook('MP_1', 'mercadopago');

    expect(chargeRow.status).toBe('PAID');
    expect(chargeRow.settleError).toBeNull();
    expect(refunds.createForPublicOrderWithin).not.toHaveBeenCalled();
    expect(alerts.createOrUpdate).not.toHaveBeenCalled();
  });
});

/**
 * =====================================================================
 * PENDING COM MARCADOR DE VALOR TAMBEM TEM DINHEIRO (02/09/2026)
 * =====================================================================
 *
 * A COSTURA QUE ABRIU O BURACO. O trilho do cartao criou um estado que nao
 * existia quando `convergirDisputa` foi escrita: o provedor CAPTUROU, o valor
 * nao confere (ou veio ilegivel), e a linha fica PENDING com
 * `PAGSEGURO_AMOUNT_*` — dinheiro na conta do provedor, status PENDING. O Pix
 * chega ao mesmo estado quando a reconsulta traz `paid: true` com outro valor.
 *
 * O QUE ACONTECIA. `comDinheiro` decidia por STATUS (PAID/SETTLED/DISPUTED),
 * escrito antes de existir PENDING-com-dinheiro. O cliente contesta, o
 * provedor devolve `charged_back` com `paid: false`, o desvio da disputa nao
 * casa, e a linha cai no ramo de expiracao: `expiresAt` no passado + PENDING
 * -> EXPIRED. Dali em diante a cobranca SOME de tudo — AMOUNT_UNVERIFIED
 * exige PENDING, DISPUTE exige DISPUTED/CHARGED_BACK, nenhum ramo da varredura
 * casa EXPIRED —, sem PaymentReversal, sem CHARGED_BACK e sem alerta de
 * disputa: um chargeback silencioso sobre dinheiro que o dono nunca conferiu.
 */
describe('PENDING com marcador de valor tem dinheiro do outro lado', () => {
  /** Capturada pelo provedor com valor divergente, e ja vencida. */
  const PRESA_COM_VALOR_DIVERGENTE: Linha = {
    status: 'PENDING',
    settleError: `${AMOUNT_MISMATCH_PREFIX}10!=5000`,
    paidAt: null,
    settledAt: null,
    expiresAt: new Date(Date.now() - 60_000),
  };

  const AINDA_NAO_PAGO: Consulta = {
    paid: false,
    paidCents: null,
    feeCents: null,
    settlementDateIso: null,
    providerStatus: 'pending',
    providerStatusDetail: 'pending_waiting_transfer',
    refundedCents: 0,
    dispute: null,
  };

  it('charged_back NAO vira EXPIRED: a linha converge para CHARGED_BACK, com marcador e campainha', async () => {
    // `semJournal` e o caso REAL desta linha: ela nunca foi PAID, entao a
    // liquidacao nunca registrou pagamento nenhum no razao. O estorno forcado
    // nao tem o que reverter e diz isso — o que e diferente de nao existir.
    const { service, bills, alerts, chargeRow } = monta({
      charge: PRESA_COM_VALOR_DIVERGENTE,
      consultas: [CHARGEBACK],
      semJournal: true,
    });

    await expect(
      service.settleFromWebhook('MP_1', 'mercadopago'),
    ).resolves.toBe('OK');

    expect(chargeRow.status).not.toBe('EXPIRED');
    expect(chargeRow.status).toBe('CHARGED_BACK');
    expect(chargeRow.chargedBackAt).toBeInstanceOf(Date);
    expect(String(chargeRow.settleError)).toMatch(
      /^CHARGEBACK_UNSETTLED:5000:CHARGEBACK:CHARGEBACK_JOURNAL_MISSING$/,
    );
    expect(bills.reversePayment).not.toHaveBeenCalled();
    expect(alerts.createOrUpdate).toHaveBeenCalledTimes(1);
    expect(alertaEmitido(alerts)).toMatchObject({
      type: PAYMENT_CHARGE_DISPUTED,
      severity: 'CRITICAL',
      entityId: 'ch-1',
      metadata: { attention: 'DISPUTE', dispute: 'CHARGEBACK' },
    });
  });

  it('pre-pagamento do ticket (sem conta) com valor divergente: CHARGED_BACK sem tocar no razao', async () => {
    const { service, bills, alerts, chargeRow } = monta({
      charge: {
        ...PRESA_COM_VALOR_DIVERGENTE,
        billId: null,
        publicOrderTicketId: 'ticket-1',
      },
      consultas: [CHARGEBACK],
    });

    await expect(
      service.settleFromWebhook('MP_1', 'mercadopago'),
    ).resolves.toBe('OK');

    expect(chargeRow.status).toBe('CHARGED_BACK');
    expect(bills.reversePayment).not.toHaveBeenCalled();
    expect(alertaEmitido(alerts).metadata).toMatchObject({
      dispute: 'CHARGEBACK',
      billId: null,
    });
  });

  it('in_mediation NAO vira EXPIRED: a linha vira DISPUTED e o razao fica intocado', async () => {
    const { service, bills, alerts, chargeRow } = monta({
      charge: PRESA_COM_VALOR_DIVERGENTE,
      consultas: [EM_MEDIACAO],
    });

    await expect(
      service.settleFromWebhook('MP_1', 'mercadopago'),
    ).resolves.toBe('OK');

    expect(chargeRow.status).toBe('DISPUTED');
    expect(chargeRow.disputedAt).toBeInstanceOf(Date);
    expect(bills.reversePayment).not.toHaveBeenCalled();
    expect(alertaEmitido(alerts).metadata).toMatchObject({
      attention: 'DISPUTE',
      dispute: 'MEDIATION',
    });
  });

  it('sem disputa e sem pagamento legivel, o marcador segura a expiracao: a linha continua PENDING e visivel', async () => {
    // Expirar aqui seria declarar "o cliente nao pagou" sobre a unica classe
    // de linha que existe justamente porque ele PAGOU e ninguem confere quanto.
    const { service, chargeRow, prisma } = monta({
      charge: PRESA_COM_VALOR_DIVERGENTE,
      consultas: [AINDA_NAO_PAGO],
    });

    await service.settleFromWebhook('MP_1', 'mercadopago');

    expect(chargeRow.status).toBe('PENDING');
    expect(chargeRow.settleError).toBe(`${AMOUNT_MISMATCH_PREFIX}10!=5000`);
    expect(prisma.paymentCharge.update).not.toHaveBeenCalled();
  });

  it('a casa ganha a disputa: a linha volta a PENDING com o marcador, e nao a PAID', async () => {
    // PAID e o estado que LIBERA (o aceite do link exige cobranca paga). O
    // valor desta captura continua tao nao conferido quanto antes da
    // contestacao, entao ela volta exatamente para onde estava.
    const { service, alerts, chargeRow } = monta({
      charge: {
        ...PRESA_COM_VALOR_DIVERGENTE,
        status: 'DISPUTED',
        disputedAt: new Date('2026-09-01T13:00:00.000Z'),
      },
      consultas: [APROVADO],
    });

    await service.settleFromWebhook('MP_1', 'mercadopago');

    expect(chargeRow.status).toBe('PENDING');
    expect(chargeRow.settleError).toBe(`${AMOUNT_MISMATCH_PREFIX}10!=5000`);
    expect(alerts.resolveByReference).toHaveBeenCalledWith(
      't1',
      'b1',
      [PAYMENT_CHARGE_DISPUTED],
      'PaymentCharge',
      'ch-1',
    );
  });

  it('PENDING SEM marcador continua expirando: a reserva que o cliente abandonou fecha como antes', async () => {
    const { service, chargeRow } = monta({
      charge: {
        status: 'PENDING',
        settleError: null,
        paidAt: null,
        settledAt: null,
        expiresAt: new Date(Date.now() - 60_000),
      },
      consultas: [AINDA_NAO_PAGO],
    });

    await service.settleFromWebhook('MP_1', 'mercadopago');

    expect(chargeRow.status).toBe('EXPIRED');
  });
});
