import { BadRequestException } from '@nestjs/common';
import {
  BillingChargeError,
  BillingChargeInvalidRequestError,
  BillingChargeNotFoundError,
  BillingChargeProtocolError,
  BillingChargeProviderDisabledError,
  BillingChargeTimeoutError,
  BillingChargeUnavailableError,
  DisabledBillingChargeProvider,
  selectBillingChargeProvider,
  type BillingChargeLookup,
  type BillingChargeOutcome,
  type BillingChargeProviderPort,
  type BillingChargeRequest,
  type BillingRefundOutcome,
  type BillingRefundRequest,
} from './billing-charge.port';
import { ManualSandboxBillingProvider } from './billing-provider';
import { FakeBillingChargeProvider } from './fake-billing-charge.provider';
import {
  chargeErrorDisposition,
  chargeErrorLabel,
  chargeIdempotencyKey,
  cycleInvoiceExternalId,
} from './subscription-lifecycle.service';

/**
 * BILL-SAAS-001 — prova de adapter da PORTA DE COBRANCA SaaS.
 *
 * A porta tem tres verbos (criar cobranca, consultar desfecho, estornar) e o
 * servico so fala com a interface: nenhum teste aqui toca rede, todos usam a
 * implementacao fake com roteiro. Dinheiro trafega SEMPRE em centavos
 * inteiros. As invariantes provadas:
 *
 *  - erro tipado por classe de falha, sem vazar payload nem identidade;
 *  - falha de transporte NUNCA vira desfecho de dinheiro;
 *  - consulta nao cobra e nao regride desfecho ja gravado;
 *  - a mesma idempotencyKey executa exatamente uma cobranca, sempre.
 */

const T0 = new Date('2026-08-01T12:00:00.000Z');
const INVOICE_ID = cycleInvoiceExternalId('subscription-1', T0);
// Identidade com cara de PII: se qualquer erro da porta ecoar o pedido, o
// teste de vazamento pega na hora.
const TENANT_ID = 'tenant-dono+conta@exemplo-restaurante';

function chargeRequest(
  overrides: Partial<BillingChargeRequest> = {},
): BillingChargeRequest {
  return {
    tenantId: TENANT_ID,
    subscriptionId: 'subscription-1',
    externalInvoiceId: INVOICE_ID,
    amountCents: 9_900,
    currency: 'BRL',
    attempt: 1,
    idempotencyKey: chargeIdempotencyKey(INVOICE_ID, 1),
    ...overrides,
  };
}

function refundRequest(
  overrides: Partial<BillingRefundRequest> = {},
): BillingRefundRequest {
  return {
    tenantId: TENANT_ID,
    externalPaymentId: `fake-pay:${chargeIdempotencyKey(INVOICE_ID, 1)}`,
    amountCents: 9_900,
    reason: 'downgrade retroativo',
    idempotencyKey: `refund:${INVOICE_ID}#r1`,
    ...overrides,
  };
}

/** Segundo adapter em memoria: prova que o chamador so depende da interface. */
class AlwaysDeclinedChargeProvider implements BillingChargeProviderPort {
  readonly provider = 'always-declined';
  readonly enabled = true;
  readonly seen: BillingChargeRequest[] = [];

  charge(request: BillingChargeRequest): Promise<BillingChargeOutcome> {
    this.seen.push(request);
    return Promise.resolve({ status: 'FAILED', failureCode: 'card_declined' });
  }

  getCharge(): Promise<BillingChargeLookup> {
    return Promise.resolve({ status: 'FAILED', failureCode: 'card_declined' });
  }

  refund(): Promise<BillingRefundOutcome> {
    return Promise.resolve({
      status: 'REJECTED',
      failureCode: 'nothing_to_refund',
    });
  }
}

/** Chamador generico: conhece a PORTA, nunca a implementacao. */
async function chargeThroughPort(port: BillingChargeProviderPort) {
  const outcome = await port.charge(chargeRequest());
  return outcome.status;
}

describe('BILL-SAAS-001 billing charge port', () => {
  let fake: FakeBillingChargeProvider;

  beforeEach(() => {
    fake = new FakeBillingChargeProvider();
  });

  it('CONTRACT: os tres verbos da porta devolvem desfecho tipado em centavos inteiros', async () => {
    const created = await fake.charge(chargeRequest());
    expect(created).toEqual({
      status: 'SUCCEEDED',
      externalPaymentId: `fake-pay:${chargeIdempotencyKey(INVOICE_ID, 1)}`,
    });

    const looked = await fake.getCharge({
      tenantId: TENANT_ID,
      externalInvoiceId: INVOICE_ID,
      idempotencyKey: chargeIdempotencyKey(INVOICE_ID, 1),
    });
    expect(looked).toEqual(created);

    const refunded = await fake.refund(refundRequest());
    expect(refunded).toMatchObject({
      status: 'REFUNDED',
      amountCents: 9_900,
    });
    if (refunded.status !== 'REFUNDED') throw new Error('estorno esperado');
    expect(Number.isSafeInteger(refunded.amountCents)).toBe(true);
    expect(typeof refunded.externalRefundId).toBe('string');
    expect(fake.charges).toHaveLength(1);
    expect(fake.refunds).toHaveLength(1);
  });

  it('CONTRACT: cada classe de falha tem codigo proprio e DECIDE o caminho do lifecycle', () => {
    const errors = [
      new BillingChargeTimeoutError(),
      new BillingChargeUnavailableError(),
      new BillingChargeProtocolError(),
      new BillingChargeNotFoundError(),
      new BillingChargeInvalidRequestError('pedido invalido'),
      new BillingChargeProviderDisabledError(),
    ];
    for (const error of errors) {
      expect(error).toBeInstanceOf(BillingChargeError);
      expect(error).toBeInstanceOf(Error);
    }
    expect(errors.map((error) => error.code)).toEqual([
      'BILLING_CHARGE_TIMEOUT',
      'BILLING_CHARGE_UNAVAILABLE',
      'BILLING_CHARGE_MALFORMED_RESPONSE',
      'BILLING_CHARGE_NOT_FOUND',
      'BILLING_CHARGE_INVALID_REQUEST',
      'BILLING_CHARGE_PROVIDER_DISABLED',
    ]);
    expect(errors.map((error) => error.failureClass)).toEqual([
      'TIMEOUT',
      'UNAVAILABLE',
      'MALFORMED',
      'NOT_FOUND',
      'MALFORMED',
      'DISABLED',
    ]);
    // A declaracao so vale se alguem DECIDIR com ela: esta e a funcao que o
    // lifecycle usa no catch da cobranca. Desfecho DESCONHECIDO retenta com a
    // mesma chave; falha AMBIGUA quanto ao efeito (corpo ilegivel) consulta a
    // chave antes de queimar; so a falha que PROVA ausencia de efeito
    // (recusa legivel) queima a tentativa direto — porque queimar cunha a
    // chave seguinte e cobra de novo. Provider desligado nao e inadimplencia
    // do assinante.
    expect(errors.map((error) => chargeErrorDisposition(error))).toEqual([
      'RETRY_SAME_KEY',
      'RETRY_SAME_KEY',
      'RECONCILE_BEFORE_BURN',
      'BURN_ATTEMPT',
      'RECONCILE_BEFORE_BURN',
      'HALT',
    ]);
    // Erro NAO tipado (bug do adapter) e desfecho desconhecido: nunca vira
    // inadimplencia do assinante por engano.
    expect(chargeErrorDisposition(new Error('socket hang up'))).toBe(
      'RETRY_SAME_KEY',
    );
    // O rotulo que o audit/dunning copiam e a constante da porta, nunca a
    // mensagem que um adapter real pode ter montado com o payload.
    expect(
      chargeErrorLabel(new BillingChargeInvalidRequestError(TENANT_ID)),
    ).toBe('BILLING_CHARGE_INVALID_REQUEST');
  });

  it('CONTRACT: nenhum erro da porta vaza identidade, valor ou chave da cobranca', async () => {
    fake.failNextChargeWith('subscription-1', 'TIMEOUT');
    const captured: unknown[] = [];
    captured.push(
      await fake.charge(chargeRequest()).catch((error: unknown) => error),
    );
    fake.failNextLookupWith('UNAVAILABLE');
    captured.push(
      await fake
        .getCharge({
          tenantId: TENANT_ID,
          externalInvoiceId: INVOICE_ID,
          idempotencyKey: chargeIdempotencyKey(INVOICE_ID, 1),
        })
        .catch((error: unknown) => error),
    );
    captured.push(
      await fake.refund(refundRequest()).catch((error: unknown) => error),
    );
    // A UNICA classe da porta que recebe texto do chamador: se um adapter
    // montar a mensagem com o pedido, e aqui que vaza.
    captured.push(
      await fake
        .charge(chargeRequest({ amountCents: 0 }))
        .catch((error: unknown) => error),
    );
    captured.push(
      await new DisabledBillingChargeProvider()
        .charge()
        .catch((error: unknown) => error),
    );

    expect(captured).toHaveLength(5);
    expect(
      captured.filter(
        (error) => error instanceof BillingChargeInvalidRequestError,
      ),
    ).toHaveLength(1);
    for (const error of captured) {
      expect(error).toBeInstanceOf(BillingChargeError);
      const text = `${(error as Error).message} ${(error as Error).stack ?? ''}`;
      expect(text).not.toContain(TENANT_ID);
      expect(text).not.toContain('subscription-1');
      expect(text).not.toContain(chargeIdempotencyKey(INVOICE_ID, 1));
      expect(text).not.toContain('9900');
      // Serializar o erro em log/audit tambem nao pode revelar o pedido.
      expect(JSON.stringify(error)).not.toContain(TENANT_ID);
    }
  });

  it('CONTRACT: default-off — provider desabilitado rejeita os tres verbos como Promise', async () => {
    const disabled = new DisabledBillingChargeProvider();
    expect(selectBillingChargeProvider(undefined, fake, disabled)).toBe(
      disabled,
    );
    expect(selectBillingChargeProvider('stripe', fake, disabled)).toBe(
      disabled,
    );
    expect(selectBillingChargeProvider('fake', fake, disabled)).toBe(fake);
    expect(disabled.enabled).toBe(false);

    await expect(disabled.charge()).rejects.toBeInstanceOf(
      BillingChargeProviderDisabledError,
    );
    await expect(disabled.getCharge()).rejects.toBeInstanceOf(
      BillingChargeProviderDisabledError,
    );
    await expect(disabled.refund()).rejects.toBeInstanceOf(
      BillingChargeProviderDisabledError,
    );
  });

  it('CONTRACT: dinheiro so entra em centavos inteiros positivos', async () => {
    for (const amountCents of [0, -1, 99.5, Number.NaN]) {
      await expect(
        fake.charge(chargeRequest({ amountCents })),
      ).rejects.toBeInstanceOf(BillingChargeInvalidRequestError);
    }
    expect(fake.charges).toHaveLength(0);

    await fake.charge(chargeRequest());
    await expect(
      fake.refund(refundRequest({ amountCents: 0 })),
    ).rejects.toBeInstanceOf(BillingChargeInvalidRequestError);
    // Estornar mais do que entrou e recusa declarada, nunca dinheiro criado.
    await expect(
      fake.refund(refundRequest({ amountCents: 10_000 })),
    ).resolves.toEqual({
      status: 'REJECTED',
      failureCode: 'refund_exceeds_charge',
    });
    expect(fake.refunds).toHaveLength(0);
  });

  it('FAKE_ADAPTER: o fake registra cada chamada e o roteiro decide o desfecho', async () => {
    fake.failNextFor('subscription-1', 'card_declined');
    const declined = await fake.charge(chargeRequest());
    expect(declined).toEqual({
      status: 'FAILED',
      failureCode: 'card_declined',
    });

    const approved = await fake.charge(
      chargeRequest({
        attempt: 2,
        idempotencyKey: chargeIdempotencyKey(INVOICE_ID, 2),
      }),
    );
    expect(approved.status).toBe('SUCCEEDED');
    expect(fake.charges).toHaveLength(2);
    expect(fake.charges.map((entry) => entry.request.attempt)).toEqual([1, 2]);
    expect(fake.charges.map((entry) => entry.request.amountCents)).toEqual([
      9_900, 9_900,
    ]);
    expect(fake.calls).toBe(2);
  });

  it('FAKE_ADAPTER: o chamador so depende da interface, nunca da implementacao', async () => {
    const declining = new AlwaysDeclinedChargeProvider();
    await expect(chargeThroughPort(fake)).resolves.toBe('SUCCEEDED');
    await expect(chargeThroughPort(declining)).resolves.toBe('FAILED');
    expect(declining.seen).toHaveLength(1);
    expect(declining.seen[0].idempotencyKey).toBe(
      chargeIdempotencyKey(INVOICE_ID, 1),
    );
  });

  it('FAKE_ADAPTER: consultar desfecho nunca cria cobranca', async () => {
    const query = {
      tenantId: TENANT_ID,
      externalInvoiceId: INVOICE_ID,
      idempotencyKey: chargeIdempotencyKey(INVOICE_ID, 1),
    };
    await expect(fake.getCharge(query)).resolves.toEqual({
      status: 'UNKNOWN',
    });
    expect(fake.charges).toHaveLength(0);
    expect(fake.calls).toBe(0);
    expect(fake.lookups).toBe(1);

    await fake.charge(chargeRequest());
    await expect(fake.getCharge(query)).resolves.toMatchObject({
      status: 'SUCCEEDED',
    });
    expect(fake.charges).toHaveLength(1);
  });

  it('FAULT_INJECTION: timeout ao criar cobranca sobe erro tipado e nao registra cobranca', async () => {
    fake.failNextChargeWith('subscription-1', 'TIMEOUT');

    await expect(fake.charge(chargeRequest())).rejects.toMatchObject({
      code: 'BILLING_CHARGE_TIMEOUT',
      failureClass: 'TIMEOUT',
      retryable: true,
    });
    // Nada foi cobrado: a assinatura nao tem como virar "paga" por este tick.
    expect(fake.charges).toHaveLength(0);
    await expect(
      fake.getCharge({
        tenantId: TENANT_ID,
        externalInvoiceId: INVOICE_ID,
        idempotencyKey: chargeIdempotencyKey(INVOICE_ID, 1),
      }),
    ).resolves.toEqual({ status: 'UNKNOWN' });
  });

  it('FAULT_INJECTION: queda depois do efeito no provider nao cobra de novo na retentativa', async () => {
    // Pior caso do dinheiro: o provider executou e a resposta se perdeu.
    fake.failNextChargeWith('subscription-1', 'TIMEOUT', true);
    await expect(fake.charge(chargeRequest())).rejects.toBeInstanceOf(
      BillingChargeTimeoutError,
    );
    expect(fake.charges).toHaveLength(1);

    const retry = await fake.charge(chargeRequest());
    expect(retry.status).toBe('SUCCEEDED');
    expect(fake.charges).toHaveLength(1);
    expect(fake.calls).toBe(2);
  });

  it('FAULT_INJECTION: 5xx na consulta nao regride o desfecho ja gravado', async () => {
    const query = {
      tenantId: TENANT_ID,
      externalInvoiceId: INVOICE_ID,
      idempotencyKey: chargeIdempotencyKey(INVOICE_ID, 1),
    };
    const created = await fake.charge(chargeRequest());
    fake.failNextLookupWith('UNAVAILABLE');

    await expect(fake.getCharge(query)).rejects.toMatchObject({
      code: 'BILLING_CHARGE_UNAVAILABLE',
      retryable: true,
    });
    // Estado anterior preservado: a consulta que falhou nao apagou nada.
    await expect(fake.getCharge(query)).resolves.toEqual(created);
    // E o registro de idempotencia tambem sobreviveu — a prova que atravessa
    // outro verbo: recobrar a mesma chave continua sendo replay, nao execucao.
    await expect(fake.charge(chargeRequest())).resolves.toEqual(created);
    expect(fake.charges).toHaveLength(1);
  });

  it('FAULT_INJECTION: 5xx no estorno sobe erro tipado e nao devolve dinheiro', async () => {
    await fake.charge(chargeRequest());
    fake.failNextRefundWith('UNAVAILABLE');

    await expect(fake.refund(refundRequest())).rejects.toMatchObject({
      code: 'BILLING_CHARGE_UNAVAILABLE',
      retryable: true,
    });
    expect(fake.refunds).toHaveLength(0);
    // A retentativa depois do 5xx estorna UMA vez, nao duas.
    await expect(fake.refund(refundRequest())).resolves.toMatchObject({
      status: 'REFUNDED',
    });
    expect(fake.refunds).toHaveLength(1);
  });

  it('FAULT_INJECTION: resposta malformada do provider vira erro tipado, nunca desfecho', async () => {
    fake.failNextChargeWith('subscription-1', 'MALFORMED');
    await expect(fake.charge(chargeRequest())).rejects.toMatchObject({
      code: 'BILLING_CHARGE_MALFORMED_RESPONSE',
      failureClass: 'MALFORMED',
      retryable: false,
    });
    expect(fake.charges).toHaveLength(0);
  });

  it('FAULT_INJECTION: callback de billing malformado e rejeitado sem efeito', () => {
    const provider = new ManualSandboxBillingProvider();
    const malformed: unknown[] = [
      null,
      'payment.succeeded',
      [],
      { type: 'payment.exploded', tenantId: 't', subscriptionId: 's' },
      {
        type: 'payment.succeeded',
        tenantId: 'tenant-1',
        subscriptionId: 'sub-1',
        invoiceId: 'inv-1',
        amountCents: 9_900,
      },
      {
        type: 'payment.succeeded',
        tenantId: 'tenant-1',
        subscriptionId: 'sub-1',
        invoiceId: 'inv-1',
        paymentId: 'pay-1',
        amountCents: -1,
      },
      {
        type: 'payment.succeeded',
        tenantId: 'tenant-1',
        subscriptionId: 'sub-1',
        invoiceId: 'inv-1',
        paymentId: 'pay-1',
        amountCents: 9_900,
        currency: 'REAIS',
      },
    ];
    for (const body of malformed) {
      expect(() => provider.normalize(body)).toThrow(BadRequestException);
    }
    // O corpo bom continua passando: a rejeicao acima e do payload, nao do
    // caminho inteiro.
    expect(
      provider.normalize({
        type: 'payment.succeeded',
        tenantId: 'tenant-1',
        subscriptionId: 'sub-1',
        invoiceId: 'inv-1',
        paymentId: 'pay-1',
        amountCents: 9_900,
      }),
    ).toMatchObject({ type: 'payment.succeeded', amountCents: 9_900 });
  });

  it('FAULT_INJECTION: estornar cobranca inexistente e NOT_FOUND, nunca estorno silencioso', async () => {
    await expect(
      fake.refund(refundRequest({ externalPaymentId: 'fake-pay:inexistente' })),
    ).rejects.toBeInstanceOf(BillingChargeNotFoundError);
    expect(fake.refunds).toHaveLength(0);
  });

  it('REPLAY_IDEMPOTENCY: cinco execucoes da mesma chave cobram exatamente uma vez', async () => {
    const outcomes: BillingChargeOutcome[] = [];
    for (let attempt = 0; attempt < 5; attempt += 1) {
      outcomes.push(await fake.charge(chargeRequest()));
    }
    expect(
      new Set(outcomes.map((outcome) => JSON.stringify(outcome))).size,
    ).toBe(1);
    expect(fake.charges).toHaveLength(1);
    expect(fake.calls).toBe(5);
  });

  it('REPLAY_IDEMPOTENCY: janela vencida cobra de novo — so a consulta evita o dinheiro em dobro', async () => {
    const idempotencyKey = chargeIdempotencyKey(INVOICE_ID, 1);
    const first = await fake.charge(chargeRequest());
    // Provider real expira a chave (Stripe: 24h). O desfecho continua
    // consultavel; a PROTECAO do POST e que acaba.
    fake.expireIdempotencyKey(idempotencyKey);
    await expect(
      fake.getCharge({
        tenantId: TENANT_ID,
        externalInvoiceId: INVOICE_ID,
        idempotencyKey,
      }),
    ).resolves.toEqual(first);

    await fake.charge(chargeRequest());
    // Retentar as cegas depois do prazo executa OUTRA cobranca: e por isso
    // que o lifecycle consulta antes de recobrar uma chave em voo.
    expect(fake.charges).toHaveLength(2);
  });

  it('REPLAY_IDEMPOTENCY: captura com corpo ilegivel — cunhar a chave seguinte cobra DE NOVO, por isso MALFORMED reconcilia antes de queimar', async () => {
    // Pior caso do dinheiro sem timeout: o provider CAPTUROU e respondeu fora
    // do contrato. `retryable = false` responde "adianta retentar?", nunca
    // "houve efeito?" — aqui houve.
    fake.failNextChargeWith('subscription-1', 'MALFORMED', true);
    await expect(fake.charge(chargeRequest())).rejects.toBeInstanceOf(
      BillingChargeProtocolError,
    );
    expect(fake.charges).toHaveLength(1);

    const key = chargeIdempotencyKey(INVOICE_ID, 1);
    // O dinheiro esta la e SO a consulta pela mesma chave enxerga.
    await expect(
      fake.getCharge({
        tenantId: TENANT_ID,
        externalInvoiceId: INVOICE_ID,
        idempotencyKey: key,
      }),
    ).resolves.toEqual({
      status: 'SUCCEEDED',
      externalPaymentId: `fake-pay:${key}`,
    });
    // A decisao de PRODUCAO que impede a segunda cobranca: desfecho ambiguo
    // reconcilia a chave em voo em vez de queimar a tentativa.
    expect(chargeErrorDisposition(new BillingChargeProtocolError())).toBe(
      'RECONCILE_BEFORE_BURN',
    );

    // O que o BURN_ATTEMPT faria: a tentativa seguinte cunha OUTRA chave, e
    // outra chave e uma cobranca NOVA — nenhuma idempotencia protege.
    const minted = await fake.charge(
      chargeRequest({
        attempt: 2,
        idempotencyKey: chargeIdempotencyKey(INVOICE_ID, 2),
      }),
    );
    expect(minted.status).toBe('SUCCEEDED');
    expect(fake.charges.map((entry) => entry.request.idempotencyKey)).toEqual([
      key,
      chargeIdempotencyKey(INVOICE_ID, 2),
    ]);
    // Duas capturas para UMA fatura: e este o dinheiro em dobro que a
    // reconciliacao evita.
    expect(fake.charges).toHaveLength(2);
  });

  it('REPLAY_IDEMPOTENCY: a chave da retentativa e deterministica por fatura e tentativa', async () => {
    // A chave nasce SO do estado persistido (fatura + numero da tentativa).
    // Se ela variar entre dois ticks, a retentativa depois de um timeout vira
    // cobranca nova — dinheiro em dobro no cartao do dono.
    expect(chargeIdempotencyKey(INVOICE_ID, 1)).toBe(`${INVOICE_ID}#a1`);
    expect(chargeIdempotencyKey(INVOICE_ID, 1)).toBe(
      chargeIdempotencyKey(INVOICE_ID, 1),
    );
    expect(chargeIdempotencyKey(INVOICE_ID, 2)).not.toBe(
      chargeIdempotencyKey(INVOICE_ID, 1),
    );

    fake.failNextChargeWith('subscription-1', 'TIMEOUT', true);
    await expect(
      fake.charge(
        chargeRequest({ idempotencyKey: chargeIdempotencyKey(INVOICE_ID, 1) }),
      ),
    ).rejects.toBeInstanceOf(BillingChargeTimeoutError);

    const retry = await fake.charge(
      chargeRequest({ idempotencyKey: chargeIdempotencyKey(INVOICE_ID, 1) }),
    );
    expect(retry.status).toBe('SUCCEEDED');
    expect(fake.charges).toHaveLength(1);
  });

  it('REPLAY_IDEMPOTENCY: estorno repetido com a mesma chave devolve o mesmo estorno', async () => {
    await fake.charge(chargeRequest());
    const first = await fake.refund(refundRequest());
    const replay = await fake.refund(refundRequest());

    expect(replay).toEqual(first);
    expect(fake.refunds).toHaveLength(1);
    expect(fake.refundCalls).toBe(2);
  });

  it('REPLAY_IDEMPOTENCY: estornar pagamento ja estornado e no-op em estado terminal', async () => {
    await fake.charge(chargeRequest());
    const first = await fake.refund(refundRequest());

    const other = await fake.refund(
      refundRequest({ idempotencyKey: `refund:${INVOICE_ID}#r2` }),
    );
    expect(other).toEqual(first);
    expect(fake.refunds).toHaveLength(1);
  });
});
