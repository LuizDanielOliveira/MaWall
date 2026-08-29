import {
  BadRequestException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  FakePagSeguroTransport,
  pagseguroGoldenReplies,
  pagseguroWebhookPaidBody,
  type FakePagSeguroScript,
} from '../../test/provider-harness';
import { IntegrationAdapterError } from '../integrations/contracts/integration-adapter';
import {
  PAGSEGURO_AUTHENTICITY_HEADER,
  pagseguroAuthenticityToken,
  PagSeguroWebhookAuthenticityPolicy,
  verifyPagSeguroWebhookAuthenticity,
} from './pagseguro-webhook-authenticity';
import { PagSeguroWebhookController } from './pagseguro-webhook.controller';
import { PagSeguroClient } from './pagseguro.client';

/**
 * PAY-PIX-PILOT-001 — provas de EXTERNAL_ADAPTER do trilho Pix online, na
 * fronteira do ADAPTER (PagSeguroClient sobre IntegrationHttpTransport) e do
 * callback (PagSeguroWebhookController + autenticidade):
 *
 * - CONTRACT: criar cobranca -> {txid, qrcode, expiresAt}; consultar ->
 *   {paid, paidCents, paidChargeId}; estornar -> comprovante com valor;
 *   erro tipado por status; autenticidade = sha256(`${token}-${corpo cru}`).
 * - FAKE_ADAPTER: o FakePagSeguroTransport e o unico caminho de I/O do
 *   client (registra chamadas, recusa rota sem roteiro, nada de rede).
 * - FAULT_INJECTION: timeout/5xx/corpo ilegivel no adapter -> erro tipado e
 *   retryable correto; webhook sem assinatura -> 401; malformado -> 400 — e
 *   em nenhum caso o servico de cobrancas e chamado.
 * - REPLAY_IDEMPOTENCY: a mesma criacao com a mesma chave manda a MESMA
 *   `x-idempotency-key` ao provedor; verificar a assinatura e puro.
 *
 * O que precisa do banco (cobranca nao fica PAID em timeout, estado nao
 * regride em 5xx, PAID com valor divergente, 5 webhooks = 1 lancamento,
 * concorrencia com cancelamento) vive em pix-online-webhook.integration.spec.ts.
 */

const FAKE_TOKEN = 'token-fake-local-nunca-rede';
const ORDER_ID = 'ORDE_FAKE0001-0000-4000-8000-000000000001';
const PAID_CHARGE_ID = 'CHAR_FAKE0001-0000-4000-8000-000000000001';
const FAKE_PAYER = {
  PAGSEGURO_PAYER_EMAIL: 'financeiro@exemplo.test',
  PAGSEGURO_PAYER_TAX_ID: '12345678000199',
};

function buildClient(
  script: FakePagSeguroScript,
  env: Record<string, string> = {},
) {
  const transport = new FakePagSeguroTransport(script);
  const client = new PagSeguroClient(
    new ConfigService({ PAGSEGURO_TOKEN: FAKE_TOKEN, ...FAKE_PAYER, ...env }),
    transport,
  );
  return { client, transport };
}

function pixInput(
  overrides: Partial<Parameters<PagSeguroClient['createPixCharge']>[0]> = {},
) {
  return {
    referenceId: 'charge-local-1',
    amountCents: 5_000,
    expiresAtIso: '2026-08-06T12:30:00.000-03:00',
    idempotencyKey: 'charge-local-1',
    ...overrides,
  };
}

async function captureError(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('esperava rejeicao e a promessa resolveu');
}

function webhookHarness(env: Record<string, unknown> = {}) {
  const charges = {
    webhookEnabled: jest.fn().mockReturnValue(true),
    settleFromWebhook: jest.fn().mockResolvedValue(undefined),
  };
  const policy = new PagSeguroWebhookAuthenticityPolicy(
    new ConfigService({ PAGSEGURO_TOKEN: FAKE_TOKEN, ...env }),
  );
  const controller = new PagSeguroWebhookController(charges as never, policy);
  const signed = (body: unknown) => {
    const rawBody = Buffer.from(JSON.stringify(body), 'utf8');
    return {
      request: { body, rawBody },
      header: pagseguroAuthenticityToken(FAKE_TOKEN, rawBody),
    };
  };
  return { charges, policy, controller, signed };
}

describe('PAY-PIX-PILOT-001 — adapter Pix online (PagSeguro) sobre o fake', () => {
  describe('CONTRACT', () => {
    it('CONTRACT: criar cobranca devolve {txid, qrcode, expiresAt} e manda valor, referencia e chave de idempotencia ao provedor', async () => {
      const { client, transport } = buildClient({
        createOrder: [pagseguroGoldenReplies.orderCreated()],
      });
      const created = await client.createPixCharge(pixInput());

      expect(created).toMatchObject({
        providerChargeId: ORDER_ID,
        status: expect.any(String),
      });
      expect(created.qrText).toContain('br.gov.bcb.pix');
      expect(created.qrImageUrl).toMatch(/^https:\/\//);
      expect(created.expiresAtIso).toEqual(expect.any(String));
      expect(Number.isNaN(Date.parse(created.expiresAtIso!))).toBe(false);

      const call = transport.createOrderCalls()[0];
      expect(call.method).toBe('POST');
      expect(call.url).toMatch(/\/orders$/);
      expect(call.headers?.['x-idempotency-key']).toBe('charge-local-1');
      expect(call.headers?.Authorization).toBe(`Bearer ${FAKE_TOKEN}`);
      const body = JSON.parse(String(call.body)) as Record<string, unknown>;
      expect(body.reference_id).toBe('charge-local-1');
      expect(body.qr_codes).toEqual([
        expect.objectContaining({
          amount: { value: 5_000 },
          expiration_date: '2026-08-06T12:30:00.000-03:00',
        }),
      ]);
    });

    it('CONTRACT: consultar devolve paid + paidCents + paidChargeId da charge PAID, e nao-pago sem charge', async () => {
      const { client } = buildClient({
        consultOrder: [
          pagseguroGoldenReplies.orderPaid(),
          pagseguroGoldenReplies.orderPending(),
        ],
      });
      const paid = await client.consultCharge(ORDER_ID);
      expect(paid).toMatchObject({
        providerChargeId: ORDER_ID,
        paid: true,
        providerStatus: 'PAID',
        paidChargeId: PAID_CHARGE_ID,
        paidCents: 5_000,
        refundedCents: 0,
        card: null,
      });

      const pending = await client.consultCharge(ORDER_ID);
      expect(pending).toMatchObject({
        paid: false,
        paidChargeId: null,
        paidCents: null,
      });
    });

    it('CONTRACT: consultar le o valor pago de amount.value quando summary.paid nao vem', async () => {
      const golden = pagseguroGoldenReplies.orderPaid();
      const body = golden.body as {
        charges: Array<{ amount: { value: number; summary?: unknown } }>;
      };
      delete body.charges[0].amount.summary;
      body.charges[0].amount.value = 4_990;
      const { client } = buildClient({ consultOrder: [golden] });
      const consulted = await client.consultCharge(ORDER_ID);
      expect(consulted.paid).toBe(true);
      expect(consulted.paidCents).toBe(4_990);
    });

    it('CONTRACT: estornar devolve comprovante {providerRefundId, refundedCents} validado contra o valor pedido', async () => {
      const { client, transport } = buildClient({
        refundCharge: [pagseguroGoldenReplies.refundAccepted()],
      });
      const refund = await client.refundPixCharge({
        providerPaidChargeId: PAID_CHARGE_ID,
        amountCents: 5_000,
        idempotencyKey: 'refund-charge-local-1',
      });
      expect(refund).toMatchObject({
        providerRefundId: expect.any(String),
        status: 'CANCELED',
        refundedCents: 5_000,
      });
      const call = transport.refundCalls()[0];
      expect(call.url).toContain(
        `/charges/${encodeURIComponent(PAID_CHARGE_ID)}/cancel`,
      );
      expect(call.headers?.['x-idempotency-key']).toBe('refund-charge-local-1');
    });

    it.each([
      [400, 'PAGSEGURO_CHARGE_FAILED', false],
      [401, 'PAGSEGURO_CHARGE_FAILED', false],
      [422, 'PAGSEGURO_CHARGE_FAILED', false],
      [429, 'PAGSEGURO_CHARGE_FAILED', true],
      [500, 'PAGSEGURO_CHARGE_FAILED', true],
      [503, 'PAGSEGURO_CHARGE_FAILED', true],
    ])(
      'CONTRACT: HTTP %s na criacao vira erro tipado %s (retryable=%s)',
      async (status, code, retryable) => {
        const { client } = buildClient({ createOrder: [{ status }] });
        const error = await captureError(client.createPixCharge(pixInput()));
        expect(error).toBeInstanceOf(IntegrationAdapterError);
        expect(error).toMatchObject({ code, retryable });
      },
    );

    it.each([
      [401, 'PAGSEGURO_CONSULT_FAILED', false],
      [404, 'PAGSEGURO_CONSULT_FAILED', false],
      [429, 'PAGSEGURO_CONSULT_FAILED', true],
      [502, 'PAGSEGURO_CONSULT_FAILED', true],
    ])(
      'CONTRACT: HTTP %s na consulta vira erro tipado %s (retryable=%s)',
      async (status, code, retryable) => {
        const { client } = buildClient({ consultOrder: [{ status }] });
        const error = await captureError(client.consultCharge(ORDER_ID));
        expect(error).toMatchObject({ code, retryable });
      },
    );

    it('CONTRACT: sem PAGSEGURO_TOKEN o adapter esta desligado com erro nomeado e nenhuma chamada sai', async () => {
      const { client, transport } = buildClient(
        { createOrder: [pagseguroGoldenReplies.orderCreated()] },
        { PAGSEGURO_TOKEN: '' },
      );
      expect(client.enabled()).toBe(false);
      const error = await captureError(client.createPixCharge(pixInput()));
      expect(error).toMatchObject({ code: 'PAGSEGURO_DISABLED' });
      expect(transport.calls).toHaveLength(0);
    });

    it('CONTRACT: autenticidade do webhook = sha256(`${token}-${corpo cru}`) em hex, comparada em tempo constante', () => {
      const rawBody = Buffer.from(
        '{"reference_id":"charge-1","status":"PAID"}',
      );
      const expected = pagseguroAuthenticityToken(FAKE_TOKEN, rawBody);
      expect(expected).toMatch(/^[0-9a-f]{64}$/);
      expect(PAGSEGURO_AUTHENTICITY_HEADER).toBe('x-authenticity-token');

      expect(
        verifyPagSeguroWebhookAuthenticity({
          token: FAKE_TOKEN,
          rawBody,
          header: expected,
        }),
      ).toEqual({ ok: true, enforced: true });
      // Header em maiusculas (alguns proxies normalizam) tambem confere.
      expect(
        verifyPagSeguroWebhookAuthenticity({
          token: FAKE_TOKEN,
          rawBody,
          header: expected.toUpperCase(),
        }),
      ).toEqual({ ok: true, enforced: true });
      // Array (header repetido): o primeiro valor e o que conta.
      expect(
        verifyPagSeguroWebhookAuthenticity({
          token: FAKE_TOKEN,
          rawBody,
          header: [expected, 'lixo'],
        }),
      ).toEqual({ ok: true, enforced: true });

      // O hash e sobre o corpo CRU: um byte diferente (espaco) ja nao bate.
      expect(
        verifyPagSeguroWebhookAuthenticity({
          token: FAKE_TOKEN,
          rawBody: Buffer.from('{"reference_id": "charge-1","status":"PAID"}'),
          header: expected,
        }),
      ).toEqual({ ok: false, reason: 'MISMATCH' });
      expect(
        verifyPagSeguroWebhookAuthenticity({
          token: 'outro-token',
          rawBody,
          header: expected,
        }),
      ).toEqual({ ok: false, reason: 'MISMATCH' });
      expect(
        verifyPagSeguroWebhookAuthenticity({
          token: FAKE_TOKEN,
          rawBody,
          header: undefined,
        }),
      ).toEqual({ ok: false, reason: 'MISSING_HEADER' });
      expect(
        verifyPagSeguroWebhookAuthenticity({
          token: '',
          rawBody,
          header: expected,
        }),
      ).toEqual({ ok: false, reason: 'MISSING_SECRET' });
      expect(
        verifyPagSeguroWebhookAuthenticity({
          token: FAKE_TOKEN,
          rawBody: Buffer.alloc(0),
          header: expected,
        }),
      ).toEqual({ ok: false, reason: 'EMPTY_BODY' });
    });

    it('CONTRACT: a politica e fail-closed — required por padrao, off so em sandbox, producao ignora off e segredo ausente recusa', () => {
      const rawBody = Buffer.from('{"reference_id":"charge-1"}');
      const header = pagseguroAuthenticityToken(FAKE_TOKEN, rawBody);
      const required = new PagSeguroWebhookAuthenticityPolicy(
        new ConfigService({ PAGSEGURO_TOKEN: FAKE_TOKEN }),
      );
      expect(required.enforced()).toBe(true);
      expect(required.verify(rawBody, header)).toEqual({
        ok: true,
        enforced: true,
      });
      expect(required.verify(rawBody, undefined)).toEqual({
        ok: false,
        reason: 'MISSING_HEADER',
      });

      const sandboxOff = new PagSeguroWebhookAuthenticityPolicy(
        new ConfigService({
          PAGSEGURO_TOKEN: FAKE_TOKEN,
          PAGSEGURO_WEBHOOK_AUTHENTICITY: 'off',
        }),
      );
      expect(sandboxOff.enforced()).toBe(false);
      expect(sandboxOff.verify(rawBody, undefined)).toEqual({
        ok: true,
        enforced: false,
      });

      const productionOff = new PagSeguroWebhookAuthenticityPolicy(
        new ConfigService({
          PAGSEGURO_TOKEN: FAKE_TOKEN,
          PAGSEGURO_ENV: 'production',
          PAGSEGURO_WEBHOOK_AUTHENTICITY: 'off',
        }),
      );
      expect(productionOff.enforced()).toBe(true);
      expect(productionOff.verify(rawBody, undefined)).toEqual({
        ok: false,
        reason: 'MISSING_HEADER',
      });

      // Segredo ausente em producao: recusa, mesmo com header "valido" para
      // um token vazio — nunca degrada para aceitar.
      const productionNoSecret = new PagSeguroWebhookAuthenticityPolicy(
        new ConfigService({ PAGSEGURO_ENV: 'production' }),
      );
      expect(
        productionNoSecret.verify(
          rawBody,
          pagseguroAuthenticityToken('', rawBody),
        ),
      ).toEqual({ ok: false, reason: 'MISSING_SECRET' });
    });
  });

  describe('FAKE_ADAPTER', () => {
    it('FAKE_ADAPTER: o client so fala pelo IntegrationHttpTransport — o fake registra cada chamada e nada sai pela rede', async () => {
      const { client, transport } = buildClient({
        createOrder: [pagseguroGoldenReplies.orderCreated()],
        consultOrder: [pagseguroGoldenReplies.orderPaid()],
        refundCharge: [pagseguroGoldenReplies.refundAccepted()],
      });
      await client.createPixCharge(pixInput());
      await client.consultCharge(ORDER_ID);
      await client.refundPixCharge({
        providerPaidChargeId: PAID_CHARGE_ID,
        amountCents: 5_000,
        idempotencyKey: 'refund-1',
      });
      expect(transport.calls.map((call) => call.method)).toEqual([
        'POST',
        'GET',
        'POST',
      ]);
      // Toda URL e do sandbox do provedor e passou pelo fake: nenhuma chamada
      // real e possivel porque o transporte real nunca foi construido.
      for (const call of transport.calls) {
        expect(call.url).toMatch(/^https:\/\/sandbox\.api\.pagseguro\.com\//);
      }
    });

    it('FAKE_ADAPTER: rota sem roteiro e recusada com erro explicito — o fake nunca responde por acidente', async () => {
      const { client, transport } = buildClient({});
      await expect(client.consultCharge(ORDER_ID)).rejects.toThrow(
        'ScriptedTransport: sem roteiro',
      );
      expect(transport.consultOrderCalls()).toHaveLength(1);
    });

    it('FAKE_ADAPTER: o fake se comporta como o contrato — a fila por rota anda e a ultima resposta repete', async () => {
      const { client } = buildClient({
        consultOrder: [
          pagseguroGoldenReplies.orderPending(),
          pagseguroGoldenReplies.orderPaid(),
        ],
      });
      expect((await client.consultCharge(ORDER_ID)).paid).toBe(false);
      expect((await client.consultCharge(ORDER_ID)).paid).toBe(true);
      expect((await client.consultCharge(ORDER_ID)).paid).toBe(true);
    });
  });

  describe('FAULT_INJECTION', () => {
    it('FAULT_INJECTION: timeout na criacao -> INTEGRATION_HTTP_DEADLINE_EXCEEDED retryable, e o pedido CHEGOU ao fio (retentativa reusa a chave)', async () => {
      const { client, transport } = buildClient({
        createOrder: [
          { kind: 'timeout' },
          pagseguroGoldenReplies.orderCreated(),
        ],
      });
      const error = await captureError(client.createPixCharge(pixInput()));
      expect(error).toMatchObject({
        code: 'INTEGRATION_HTTP_DEADLINE_EXCEEDED',
        retryable: true,
      });
      const retried = await client.createPixCharge(pixInput());
      expect(retried.providerChargeId).toBe(ORDER_ID);
      const keys = transport
        .createOrderCalls()
        .map((call) => call.headers?.['x-idempotency-key']);
      expect(keys).toEqual(['charge-local-1', 'charge-local-1']);
    });

    it('FAULT_INJECTION: conexao cortada apos o envio -> erro cru (desfecho desconhecido), nunca um "nao criado" inventado', async () => {
      const { client } = buildClient({
        createOrder: [{ kind: 'connection-drop' }],
      });
      const error = await captureError(client.createPixCharge(pixInput()));
      expect(error).toBeInstanceOf(Error);
      expect(error).not.toBeInstanceOf(IntegrationAdapterError);
      expect(String((error as Error).message)).toContain('conexao cortada');
    });

    it('FAULT_INJECTION: 5xx na consulta -> PAGSEGURO_CONSULT_FAILED retryable; poison/drift 200 -> PAGSEGURO_CONSULT_INVALID, nunca "nao pago"', async () => {
      const { client } = buildClient({
        consultOrder: [
          { status: 500 },
          pagseguroGoldenReplies.orderPoison(),
          pagseguroGoldenReplies.orderDrift(),
          { status: 200, body: { id: ORDER_ID, charges: 'nao-e-lista' } },
        ],
      });
      expect(await captureError(client.consultCharge(ORDER_ID))).toMatchObject({
        code: 'PAGSEGURO_CONSULT_FAILED',
        retryable: true,
      });
      for (let i = 0; i < 3; i += 1) {
        expect(
          await captureError(client.consultCharge(ORDER_ID)),
        ).toMatchObject({
          code: 'PAGSEGURO_CONSULT_INVALID',
          retryable: true,
        });
      }
    });

    it('FAULT_INJECTION: 2xx de criacao sem id -> PAGSEGURO_CHARGE_INVALID (nenhuma cobranca inventada)', async () => {
      const { client } = buildClient({
        createOrder: [{ status: 201, body: { status: 'PENDING' } }],
      });
      expect(
        await captureError(client.createPixCharge(pixInput())),
      ).toMatchObject({
        code: 'PAGSEGURO_CHARGE_INVALID',
      });
    });

    it('FAULT_INJECTION: estorno com comprovante divergente/ilegivel/recusado -> MISMATCH/INVALID/REFUSED tipados, nunca comprovante', async () => {
      const mismatch = pagseguroGoldenReplies.refundAccepted();
      (
        mismatch.body as { amount: { summary: { refunded: number } } }
      ).amount.summary.refunded = 4_000;
      const { client } = buildClient({
        refundCharge: [
          mismatch,
          { status: 200, body: 'lixo' },
          { status: 200, body: { id: 'CHAR_X', status: 'DECLINED' } },
          { status: 503 },
        ],
      });
      const refund = () =>
        client.refundPixCharge({
          providerPaidChargeId: PAID_CHARGE_ID,
          amountCents: 5_000,
          idempotencyKey: 'refund-1',
        });
      expect(await captureError(refund())).toMatchObject({
        code: 'PAGSEGURO_REFUND_MISMATCH',
        retryable: false,
      });
      expect(await captureError(refund())).toMatchObject({
        code: 'PAGSEGURO_REFUND_INVALID',
        retryable: true,
      });
      expect(await captureError(refund())).toMatchObject({
        code: 'PAGSEGURO_REFUND_REFUSED',
      });
      expect(await captureError(refund())).toMatchObject({
        code: 'PAGSEGURO_REFUND_FAILED',
        retryable: true,
      });
    });

    it('FAULT_INJECTION: webhook com assinatura invalida ou ausente -> 401 e o servico de cobrancas NAO e chamado', async () => {
      const { charges, controller, signed } = webhookHarness();
      const body = pagseguroWebhookPaidBody('charge-1');
      const { request, header } = signed(body);

      await expect(
        controller.receive(request, undefined),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      await expect(controller.receive(request, '')).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      await expect(
        controller.receive(request, 'a'.repeat(64)),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      // Assinatura valida de OUTRO corpo (replay de outro evento) nao serve.
      const other = signed(pagseguroWebhookPaidBody('charge-2'));
      await expect(
        controller.receive(request, other.header),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      // Corpo cru adulterado depois de assinado tambem nao.
      await expect(
        controller.receive(
          { body, rawBody: Buffer.concat([request.rawBody, Buffer.from(' ')]) },
          header,
        ),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(charges.settleFromWebhook).not.toHaveBeenCalled();

      // A assinatura certa do corpo certo passa — uma unica vez chamada.
      await expect(controller.receive(request, header)).resolves.toEqual({
        ok: true,
      });
      expect(charges.settleFromWebhook).toHaveBeenCalledTimes(1);
      expect(charges.settleFromWebhook).toHaveBeenCalledWith(
        'charge-1',
        'pagseguro',
      );
    });

    it('FAULT_INJECTION: webhook malformado (assinado) -> 400 e nada muda; sem credencial -> 404 antes de tudo', async () => {
      const { charges, controller } = webhookHarness();
      for (const raw of ['"so-texto"', '[]', 'null', '42']) {
        const rawBody = Buffer.from(raw, 'utf8');
        await expect(
          controller.receive(
            { body: JSON.parse(raw), rawBody },
            pagseguroAuthenticityToken(FAKE_TOKEN, rawBody),
          ),
        ).rejects.toBeInstanceOf(BadRequestException);
      }
      expect(charges.settleFromWebhook).not.toHaveBeenCalled();

      const off = webhookHarness();
      off.charges.webhookEnabled.mockReturnValue(false);
      const { request, header } = off.signed(
        pagseguroWebhookPaidBody('charge-1'),
      );
      await expect(
        off.controller.receive(request, header),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(off.charges.settleFromWebhook).not.toHaveBeenCalled();
    });

    it('FAULT_INJECTION: o servico de cobrancas falhando dentro do webhook nao vaza para o provedor (settleFromWebhook engole)', async () => {
      // O controller nao tem try/catch proprio: e `settleFromWebhook` quem
      // absorve a falha da reconsulta. Aqui o contrato e do controller —
      // rejeicao do servico sobe (o provedor re-entrega), nunca 200 falso.
      const { charges, controller, signed } = webhookHarness();
      charges.settleFromWebhook.mockRejectedValueOnce(new Error('banco fora'));
      const { request, header } = signed(pagseguroWebhookPaidBody('charge-1'));
      await expect(controller.receive(request, header)).rejects.toThrow(
        'banco fora',
      );
    });
  });

  describe('REPLAY_IDEMPOTENCY', () => {
    it('REPLAY_IDEMPOTENCY: a mesma criacao com a mesma chave manda a MESMA x-idempotency-key 3x — o provedor dedupe, o adapter nao inventa chave nova', async () => {
      const { client, transport } = buildClient({
        createOrder: [pagseguroGoldenReplies.orderCreated()],
      });
      const results = await Promise.all([
        client.createPixCharge(pixInput()),
        client.createPixCharge(pixInput()),
        client.createPixCharge(pixInput()),
      ]);
      expect(new Set(results.map((r) => r.providerChargeId))).toEqual(
        new Set([ORDER_ID]),
      );
      const keys = transport
        .createOrderCalls()
        .map((call) => call.headers?.['x-idempotency-key']);
      expect(keys).toEqual([
        'charge-local-1',
        'charge-local-1',
        'charge-local-1',
      ]);
    });

    it('REPLAY_IDEMPOTENCY: verificar a assinatura do webhook e puro — 5x o mesmo corpo, 5 vezes o mesmo veredito, zero estado', () => {
      const { policy } = webhookHarness();
      const rawBody = Buffer.from(
        JSON.stringify(pagseguroWebhookPaidBody('charge-1')),
      );
      const header = pagseguroAuthenticityToken(FAKE_TOKEN, rawBody);
      const verdicts = Array.from({ length: 5 }, () =>
        policy.verify(rawBody, header),
      );
      expect(verdicts).toEqual(Array(5).fill({ ok: true, enforced: true }));
      expect(pagseguroAuthenticityToken(FAKE_TOKEN, rawBody)).toBe(header);
    });

    it('REPLAY_IDEMPOTENCY: o mesmo webhook entregue 5x chega ao servico 5x com a MESMA referencia — quem colapsa em 1 efeito e o servico (prova no banco)', async () => {
      const { charges, controller, signed } = webhookHarness();
      const { request, header } = signed(pagseguroWebhookPaidBody('charge-1'));
      for (let i = 0; i < 5; i += 1) {
        await expect(controller.receive(request, header)).resolves.toEqual({
          ok: true,
        });
      }
      expect(charges.settleFromWebhook).toHaveBeenCalledTimes(5);
      expect(
        charges.settleFromWebhook.mock.calls.every(
          ([ref]) => ref === 'charge-1',
        ),
      ).toBe(true);
    });
  });
});
