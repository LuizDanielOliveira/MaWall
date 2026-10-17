import { ConfigService } from '@nestjs/config';
import { pixRegistryDouble } from './testing/pix-registry-double';
import {
  FakePagSeguroTransport,
  pagseguroGoldenReplies,
  pagseguroWebhookPaidBody,
  type FakePagSeguroScript,
} from '../../test/provider-harness';
import { IntegrationAdapterError } from '../integrations/contracts/integration-adapter';
import { isControlledError } from '../../test/provider-harness/provider-contract-suite';
import { PagSeguroClient } from './pagseguro.client';
import { PaymentChargesService } from './payment-charges.service';

/**
 * PAY-PIX-PILOT-001 — matriz de contrato/falha do trilho Pix (PagSeguro)
 * sobre o FakePagSeguroTransport do harness (QA-PROVIDER-001), com goldens
 * versionados em test/fixtures/providers/pagseguro.
 *
 * Camada 1: o CLIENT contra a matriz de transporte (timeout, 401, 429, 5xx,
 * poison, drift) — todo erro tem de sair CLASSIFICADO, nunca um "nao pago"
 * inventado a partir de corpo ilegivel.
 *
 * Camada 2: o SERVICO de cobrancas contra os cenarios de entrega (webhook
 * duplicado, reordenado, timeout pos-criacao) — a prova de que nenhum
 * cenario duplica dinheiro nem inventa QR novo.
 *
 * Fixture nao e homologacao: verde aqui prova o contrato LOCAL; o merchant
 * piloto real segue bloqueado por BLK-PIX-001.
 */

const FAKE_TOKEN = 'token-fake-local-nunca-rede';
const ORDER_ID = 'ORDE_FAKE0001-0000-4000-8000-000000000001';
const PAID_CHARGE_ID = 'CHAR_FAKE0001-0000-4000-8000-000000000001';

/*
 * A identidade do pagador que o provedor exige. Medida contra o sandbox REAL em
 * 18/08/2026: sem `customer.email` e `customer.tax_id` a criacao responde 400
 * `40001 must not be null`. E dado do ESTABELECIMENTO, nao do cliente — nao ha
 * CPF nem e-mail de cliente em lugar nenhum do sistema, e inventar um gravaria
 * identidade falsa no extrato do dono.
 */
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
    new ConfigService({
      PAGSEGURO_TOKEN: FAKE_TOKEN,
      ...FAKE_PAYER,
      ...env,
    }),
    transport,
  );
  return { client, transport };
}

/** O corpo que o provedor de fato recebeu, ja desserializado. */
function orderBody(transport: FakePagSeguroTransport): Record<string, unknown> {
  const raw = transport.createOrderCalls()[0]?.body;
  return JSON.parse(typeof raw === 'string' ? raw : '{}') as Record<
    string,
    unknown
  >;
}

async function captureError(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('esperava rejeicao e a promessa resolveu');
}

describe('contrato de provider — pagseguro (client sobre o harness)', () => {
  describe('HAPPY_PATH', () => {
    it('cria pedido Pix e extrai QR do golden', async () => {
      const { client, transport } = buildClient({
        createOrder: [pagseguroGoldenReplies.orderCreated()],
      });
      const created = await client.createPixCharge({
        referenceId: 'charge-local-1',
        amountCents: 5000,
        expiresAtIso: '2026-08-06T12:30:00.000-03:00',
        idempotencyKey: 'charge-local-1',
      });
      expect(created.providerChargeId).toBe(ORDER_ID);
      expect(created.qrText).toContain('br.gov.bcb.pix');
      expect(created.qrImageUrl).toContain('/png');
      expect(transport.createOrderCalls()[0]?.headers).toMatchObject({
        'x-idempotency-key': 'charge-local-1',
      });
    });

    /*
     * PARA ONDE O PROVEDOR AVISA — declarado no pedido, nao no painel.
     *
     * O painel de sandbox do PagBank nao tem cadastro de webhook. Sem
     * `notification_urls` no corpo, o callback nunca sai: o pagamento so e
     * descoberto pela varredura do reconciliador, e o caminho do webhook fica
     * sem exercicio nenhum ate producao.
     *
     * Os dois casos sao afirmados porque so o par prova a regra. Configurada,
     * a URL viaja no pedido; ausente, a CHAVE NAO EXISTE no corpo — um
     * `notification_urls: [""]`, ou uma URL adivinhada a partir de
     * `FRONTEND_URL`, mandaria o provedor bater numa porta errada para sempre,
     * e o sintoma seria identico ao de nao ter configurado nada.
     */
    it('declara o callback no pedido quando ha URL configurada', async () => {
      const { client, transport } = buildClient(
        { createOrder: [pagseguroGoldenReplies.orderCreated()] },
        {
          PAGSEGURO_WEBHOOK_URL:
            'https://api.exemplo.test/api/payments/webhooks/pagseguro',
        },
      );
      await client.createPixCharge({
        referenceId: 'charge-local-1',
        amountCents: 5000,
        expiresAtIso: '2026-08-06T12:30:00.000-03:00',
        idempotencyKey: 'charge-local-1',
      });
      expect(orderBody(transport).notification_urls).toEqual([
        'https://api.exemplo.test/api/payments/webhooks/pagseguro',
      ]);
    });

    /*
     * ESTES TRES NASCERAM DE UMA FALHA EM PRODUCAO, NAO DE UM GOLDEN.
     *
     * Em 18/08/2026 a primeira cobranca real de sandbox devolveu 400
     * `40001 must not be null` em `customer`. Todos os goldens passavam: o
     * transporte falso aceitava o corpo sem `customer` porque nenhum teste
     * afirmava que ele deveria existir. O provedor exige os TRES campos —
     * medido variante por variante: so `name` reclama de email e tax_id; com
     * email reclama de tax_id; com tax_id reclama de email; os tres dao 201.
     */
    it('manda a identidade do pagador que o provedor exige', async () => {
      const { client, transport } = buildClient({
        createOrder: [pagseguroGoldenReplies.orderCreated()],
      });
      await client.createPixCharge({
        referenceId: 'charge-local-1',
        amountCents: 5000,
        expiresAtIso: '2026-08-06T12:30:00.000-03:00',
        idempotencyKey: 'charge-local-1',
        payerName: 'Maria de Souza',
      });
      expect(orderBody(transport).customer).toEqual({
        name: 'Maria de Souza',
        email: 'financeiro@exemplo.test',
        tax_id: '12345678000199',
      });
    });

    it('usa nome generico quando a conta e anonima — mesa nao tem cliente identificado', async () => {
      const { client, transport } = buildClient({
        createOrder: [pagseguroGoldenReplies.orderCreated()],
      });
      await client.createPixCharge({
        referenceId: 'charge-local-1',
        amountCents: 5000,
        expiresAtIso: '2026-08-06T12:30:00.000-03:00',
        idempotencyKey: 'charge-local-1',
      });
      const customer = orderBody(transport).customer as Record<string, unknown>;
      expect(customer.name).toBe('Cliente');
      expect(customer.tax_id).toBe('12345678000199');
    });

    it('sem identidade configurada FALHA NOMEADA e nao toca a rede', async () => {
      const { client, transport } = buildClient(
        { createOrder: [pagseguroGoldenReplies.orderCreated()] },
        { PAGSEGURO_PAYER_EMAIL: '', PAGSEGURO_PAYER_TAX_ID: '' },
      );
      await expect(
        client.createPixCharge({
          referenceId: 'charge-local-1',
          amountCents: 5000,
          expiresAtIso: '2026-08-06T12:30:00.000-03:00',
          idempotencyKey: 'charge-local-1',
        }),
      ).rejects.toMatchObject({ code: 'PAGSEGURO_PAYER_IDENTITY_MISSING' });
      // Falta de CONFIGURACAO nao pode virar chamada externa: o operador veria
      // "erro ao gerar QR" sem saber que o conserto e preencher uma variavel.
      expect(transport.calls.length).toBe(0);
    });

    it('omite a chave do callback quando nao ha URL — nunca adivinha uma', async () => {
      const { client, transport } = buildClient({
        createOrder: [pagseguroGoldenReplies.orderCreated()],
      });
      await client.createPixCharge({
        referenceId: 'charge-local-1',
        amountCents: 5000,
        expiresAtIso: '2026-08-06T12:30:00.000-03:00',
        idempotencyKey: 'charge-local-1',
      });
      expect(orderBody(transport)).not.toHaveProperty('notification_urls');
    });

    /*
     * TAXA AUSENTE NAO E TAXA ZERO.
     *
     * Zero afirma "o gateway nao reteve nada" — que e exatamente o que
     * `PIX_EXTERNAL` significa, e o que esta cobranca nunca e. O golden real
     * de pedido pago traz `amount.summary` com total/pago/estornado e NENHUM
     * campo de taxa, entao o caso NULO e o caminho de hoje, nao a excecao: e
     * ele que a primeira assercao trava.
     */
    it('sem campo de taxa na resposta, taxa e liquidacao ficam NULOS — nunca zero', async () => {
      const { client } = buildClient({
        createOrder: [pagseguroGoldenReplies.orderCreated()],
        consultOrder: [pagseguroGoldenReplies.orderPaid()],
      });
      const status = await client.consultCharge(ORDER_ID);
      expect(status.paid).toBe(true);
      expect(status.feeCents).toBeNull();
      expect(status.feeCents).not.toBe(0);
      expect(status.settlementDateIso).toBeNull();
    });

    it('taxa e data de deposito informadas pelo provedor sao lidas', async () => {
      const golden = pagseguroGoldenReplies.orderPaid();
      const corpo = golden.body as Record<string, unknown>;
      const charges = corpo.charges as Array<Record<string, unknown>>;
      const amount = charges[0].amount as Record<string, unknown>;
      // Forma candidata: confirmada so na homologacao (BLK-PIX-001), pelo
      // mesmo motivo que `refundPixCharge` aceita duas semanticas de cancel.
      charges[0] = {
        ...charges[0],
        amount: { ...amount, fees: { total: 99 } },
        settlement_date: '2026-08-07T00:00:00.000-03:00',
      };
      const { client } = buildClient({ consultOrder: [golden] });
      const status = await client.consultCharge(ORDER_ID);
      expect(status.feeCents).toBe(99);
      expect(status.settlementDateIso).toBe('2026-08-07T00:00:00.000-03:00');
    });

    it('taxa zero INFORMADA e um fato e sobrevive — nao vira ausencia', async () => {
      const golden = pagseguroGoldenReplies.orderPaid();
      const corpo = golden.body as Record<string, unknown>;
      const charges = corpo.charges as Array<Record<string, unknown>>;
      const amount = charges[0].amount as Record<string, unknown>;
      charges[0] = {
        ...charges[0],
        amount: { ...amount, fees: { total: 0 } },
      };
      const { client } = buildClient({ consultOrder: [golden] });
      expect((await client.consultCharge(ORDER_ID)).feeCents).toBe(0);
    });

    it('URL de callback em texto claro e ignorada, nao enviada', async () => {
      const { client, transport } = buildClient(
        { createOrder: [pagseguroGoldenReplies.orderCreated()] },
        { PAGSEGURO_WEBHOOK_URL: 'http://api.exemplo.test/webhook' },
      );
      await client.createPixCharge({
        referenceId: 'charge-local-1',
        amountCents: 5000,
        expiresAtIso: '2026-08-06T12:30:00.000-03:00',
        idempotencyKey: 'charge-local-1',
      });
      expect(orderBody(transport)).not.toHaveProperty('notification_urls');
    });

    it('consulta paga expoe o id da CHARGE para o estorno', async () => {
      const { client } = buildClient({
        consultOrder: [pagseguroGoldenReplies.orderPaid()],
      });
      const status = await client.consultCharge(ORDER_ID);
      expect(status.paid).toBe(true);
      expect(status.paidChargeId).toBe(PAID_CHARGE_ID);
    });

    it('consulta sem charge alguma e um nao-pago legitimo', async () => {
      const { client } = buildClient({
        consultOrder: [pagseguroGoldenReplies.orderPending()],
      });
      const status = await client.consultCharge(ORDER_ID);
      expect(status.paid).toBe(false);
      expect(status.paidChargeId).toBeNull();
    });

    it('charge DECLINED nunca conta como pagamento', async () => {
      const { client } = buildClient({
        consultOrder: [pagseguroGoldenReplies.orderDeclined()],
      });
      const status = await client.consultCharge(ORDER_ID);
      expect(status.paid).toBe(false);
      expect(status.providerStatus).toBe('DECLINED');
    });

    it('estorno aceito devolve o comprovante CANCELED', async () => {
      const { client, transport } = buildClient({
        refundCharge: [pagseguroGoldenReplies.refundAccepted()],
      });
      const refund = await client.refundPixCharge({
        providerPaidChargeId: PAID_CHARGE_ID,
        amountCents: 5000,
        idempotencyKey: 'refund:charge-local-1',
      });
      expect(refund.providerRefundId).toBe(PAID_CHARGE_ID);
      expect(refund.status).toBe('CANCELED');
      expect(transport.refundCalls()[0]?.headers).toMatchObject({
        'x-idempotency-key': 'refund:charge-local-1',
      });
    });
  });

  describe('TIMEOUT', () => {
    it('prazo estourado na consulta permanece retryable e classificado', async () => {
      const { client } = buildClient({ consultOrder: [{ kind: 'timeout' }] });
      const error = await captureError(client.consultCharge(ORDER_ID));
      expect(error).toBeInstanceOf(IntegrationAdapterError);
      expect((error as IntegrationAdapterError).retryable).toBe(true);
    });
  });

  describe('HTTP_401', () => {
    it('401 na criacao e recusa classificada nao-retryable', async () => {
      const { client } = buildClient({ createOrder: [{ status: 401 }] });
      const error = await captureError(
        client.createPixCharge({
          referenceId: 'r1',
          amountCents: 100,
          expiresAtIso: '2026-08-06T12:30:00.000-03:00',
          idempotencyKey: 'r1',
        }),
      );
      expect(error).toBeInstanceOf(IntegrationAdapterError);
      expect((error as IntegrationAdapterError).code).toBe(
        'PAGSEGURO_CHARGE_FAILED',
      );
      expect((error as IntegrationAdapterError).retryable).toBe(false);
    });

    it('401 na consulta nao pode virar loop de polling', async () => {
      const { client } = buildClient({ consultOrder: [{ status: 401 }] });
      const error = await captureError(client.consultCharge(ORDER_ID));
      expect(error).toBeInstanceOf(IntegrationAdapterError);
      expect((error as IntegrationAdapterError).retryable).toBe(false);
    });

    it('401 no estorno e recusa nao-retryable', async () => {
      const { client } = buildClient({ refundCharge: [{ status: 401 }] });
      const error = await captureError(
        client.refundPixCharge({
          providerPaidChargeId: PAID_CHARGE_ID,
          amountCents: 100,
          idempotencyKey: 'k',
        }),
      );
      expect(error).toBeInstanceOf(IntegrationAdapterError);
      expect((error as IntegrationAdapterError).retryable).toBe(false);
    });
  });

  describe('HTTP_429', () => {
    it('429 na consulta e pressao temporaria: retryable', async () => {
      const { client } = buildClient({ consultOrder: [{ status: 429 }] });
      const error = await captureError(client.consultCharge(ORDER_ID));
      expect(error).toBeInstanceOf(IntegrationAdapterError);
      expect((error as IntegrationAdapterError).retryable).toBe(true);
    });

    it('429 no estorno e retryable — o provedor nao processou', async () => {
      const { client } = buildClient({ refundCharge: [{ status: 429 }] });
      const error = await captureError(
        client.refundPixCharge({
          providerPaidChargeId: PAID_CHARGE_ID,
          amountCents: 100,
          idempotencyKey: 'k',
        }),
      );
      expect((error as IntegrationAdapterError).retryable).toBe(true);
    });
  });

  describe('HTTP_5XX', () => {
    it('500 na consulta e indisponibilidade retryable', async () => {
      const { client } = buildClient({ consultOrder: [{ status: 500 }] });
      const error = await captureError(client.consultCharge(ORDER_ID));
      expect(error).toBeInstanceOf(IntegrationAdapterError);
      expect((error as IntegrationAdapterError).retryable).toBe(true);
    });

    it('503 no estorno e retryable', async () => {
      const { client } = buildClient({ refundCharge: [{ status: 503 }] });
      const error = await captureError(
        client.refundPixCharge({
          providerPaidChargeId: PAID_CHARGE_ID,
          amountCents: 100,
          idempotencyKey: 'k',
        }),
      );
      expect((error as IntegrationAdapterError).retryable).toBe(true);
    });
  });

  describe('POISON_PAYLOAD', () => {
    it('consulta 200 com HTML no corpo falha FECHADO, nunca "nao pago"', async () => {
      const { client } = buildClient({
        consultOrder: [pagseguroGoldenReplies.orderPoison()],
      });
      const error = await captureError(client.consultCharge(ORDER_ID));
      expect(isControlledError(error)).toBe(true);
    });

    it('estorno 2xx com corpo ilegivel e desfecho desconhecido, nao sucesso', async () => {
      const { client } = buildClient({
        refundCharge: [pagseguroGoldenReplies.orderPoison()],
      });
      const error = await captureError(
        client.refundPixCharge({
          providerPaidChargeId: PAID_CHARGE_ID,
          amountCents: 100,
          idempotencyKey: 'k',
        }),
      );
      expect(error).toBeInstanceOf(IntegrationAdapterError);
      expect((error as IntegrationAdapterError).code).toBe(
        'PAGSEGURO_REFUND_INVALID',
      );
    });
  });

  describe('REFUND_AMOUNT', () => {
    it('comprovante com valor divergente do pedido e MISMATCH, nunca comprovante', async () => {
      // A resposta cacheada pela x-idempotency-key volta com o valor da 1a
      // tentativa (refunded=5000). Um pedido de 2000 contra ela NAO pode ser
      // aceito: o razao copiaria um valor que o provedor nao confirmou.
      const { client } = buildClient({
        refundCharge: [pagseguroGoldenReplies.refundAccepted()],
      });
      const error = await captureError(
        client.refundPixCharge({
          providerPaidChargeId: PAID_CHARGE_ID,
          amountCents: 2000,
          idempotencyKey: 'k',
        }),
      );
      expect(error).toBeInstanceOf(IntegrationAdapterError);
      expect((error as IntegrationAdapterError).code).toBe(
        'PAGSEGURO_REFUND_MISMATCH',
      );
      expect((error as IntegrationAdapterError).retryable).toBe(false);
    });

    it('cancel parcial que MANTEM a charge PAID vale como comprovante quando o valor bate', async () => {
      // Semantica alternativa plausivel do PagBank (a confirmar em
      // homologacao, BLK-PIX-001): cancel parcial nao muda o status, so
      // incrementa summary.refunded. Recusar isso depois de o dinheiro sair
      // seria mover dinheiro sem registro local.
      const { client } = buildClient({
        refundCharge: [pagseguroGoldenReplies.refundPartialPaid()],
      });
      const refund = await client.refundPixCharge({
        providerPaidChargeId: PAID_CHARGE_ID,
        amountCents: 2000,
        idempotencyKey: 'k',
      });
      expect(refund.providerRefundId).toBe(PAID_CHARGE_ID);
      expect(refund.refundedCents).toBe(2000);
    });

    it('charge PAID sem nada estornado nao vira comprovante', async () => {
      const untouched = pagseguroGoldenReplies.refundPartialPaid();
      if ('body' in untouched && untouched.body) {
        const amount = (untouched.body as Record<string, unknown>)
          .amount as Record<string, unknown>;
        (amount.summary as Record<string, unknown>).refunded = 0;
      }
      const { client } = buildClient({ refundCharge: [untouched] });
      const error = await captureError(
        client.refundPixCharge({
          providerPaidChargeId: PAID_CHARGE_ID,
          amountCents: 2000,
          idempotencyKey: 'k',
        }),
      );
      expect(error).toBeInstanceOf(IntegrationAdapterError);
      expect((error as IntegrationAdapterError).code).toBe(
        'PAGSEGURO_REFUND_REFUSED',
      );
    });

    it('comprovante sem summary.refunded legivel e desfecho nao validavel (retryable)', async () => {
      const blind = pagseguroGoldenReplies.refundAccepted();
      if ('body' in blind && blind.body) {
        const amount = (blind.body as Record<string, unknown>).amount as Record<
          string,
          unknown
        >;
        delete amount.summary;
      }
      const { client } = buildClient({ refundCharge: [blind] });
      const error = await captureError(
        client.refundPixCharge({
          providerPaidChargeId: PAID_CHARGE_ID,
          amountCents: 5000,
          idempotencyKey: 'k',
        }),
      );
      expect(error).toBeInstanceOf(IntegrationAdapterError);
      expect((error as IntegrationAdapterError).code).toBe(
        'PAGSEGURO_REFUND_INVALID',
      );
      expect((error as IntegrationAdapterError).retryable).toBe(true);
    });

    it('consulta de pedido ja estornado expoe a charge CANCELED e o total estornado', async () => {
      const { client } = buildClient({
        consultOrder: [pagseguroGoldenReplies.orderRefunded()],
      });
      const status = await client.consultCharge(ORDER_ID);
      expect(status.paid).toBe(false);
      expect(status.canceledChargeId).toBe(PAID_CHARGE_ID);
      expect(status.refundedCents).toBe(5000);
    });
  });

  describe('SCHEMA_DRIFT', () => {
    it('consulta com envelope v2 e recusada, nao adivinhada', async () => {
      const { client } = buildClient({
        consultOrder: [pagseguroGoldenReplies.orderDrift()],
      });
      const error = await captureError(client.consultCharge(ORDER_ID));
      expect(isControlledError(error)).toBe(true);
    });

    it('criacao 200 com envelope sem id nao inventa cobranca', async () => {
      const { client } = buildClient({
        createOrder: [pagseguroGoldenReplies.orderDrift()],
      });
      const error = await captureError(
        client.createPixCharge({
          referenceId: 'r1',
          amountCents: 100,
          expiresAtIso: '2026-08-06T12:30:00.000-03:00',
          idempotencyKey: 'r1',
        }),
      );
      expect(error).toBeInstanceOf(IntegrationAdapterError);
      expect((error as IntegrationAdapterError).code).toBe(
        'PAGSEGURO_CHARGE_INVALID',
      );
    });

    it('estorno 2xx com status inesperado nao vira comprovante', async () => {
      const drifted = pagseguroGoldenReplies.refundAccepted();
      if ('body' in drifted && drifted.body) {
        (drifted.body as Record<string, unknown>).status = 'IN_ANALYSIS';
      }
      const { client } = buildClient({ refundCharge: [drifted] });
      const error = await captureError(
        client.refundPixCharge({
          providerPaidChargeId: PAID_CHARGE_ID,
          amountCents: 100,
          idempotencyKey: 'k',
        }),
      );
      expect(error).toBeInstanceOf(IntegrationAdapterError);
      expect((error as IntegrationAdapterError).code).toBe(
        'PAGSEGURO_REFUND_REFUSED',
      );
    });
  });
});

// ---------------------------------------------------------------------------
// Camada 2: o servico de cobrancas contra os cenarios de entrega.
// ---------------------------------------------------------------------------

const USER = {
  sub: 'u1',
  tenantId: 't1',
  branchId: 'b1',
  email: 'a@b.c',
  authVersion: 1,
} as never;

interface ChargeRow {
  id: string;
  tenantId: string;
  branchId: string;
  billId: string;
  billSplitId: string | null;
  provider: string;
  providerChargeId: string | null;
  environment: string;
  rail: string;
  amountCents: number;
  qrText: string | null;
  qrImageUrl: string | null;
  status: string;
  settleError: string | null;
  createdBy: string;
  paidAt: Date | null;
  settledAt: Date | null;
  expiresAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

function chargeRow(overrides: Partial<ChargeRow>): ChargeRow {
  return {
    id: 'ch-1',
    tenantId: 't1',
    branchId: 'b1',
    billId: 'bill-1',
    billSplitId: null,
    provider: 'pagseguro',
    providerChargeId: ORDER_ID,
    environment: 'sandbox',
    /*
     * `rail` E COLUNA NAO-NULA COM DEFAULT (`PaymentChargeRail @default(PIX)`),
     * entao toda linha real carrega um valor. Omiti-lo aqui era o duble
     * descrevendo um banco que nao existe — a mesma licao que `environment` ja
     * tinha custado. Quando a guarda "cobranca de outro TRILHO nao se
     * reaproveita" chegou, `undefined !== 'PIX'` recusou casos legitimos.
     * O conserto certo e o duble, nao a guarda.
     */
    rail: 'PIX',
    amountCents: 5000,
    qrText: 'pix-copia-e-cola',
    qrImageUrl: null,
    status: 'PENDING',
    settleError: null,
    createdBy: 'u1',
    paidAt: null,
    settledAt: null,
    expiresAt: new Date(Date.now() + 60_000),
    createdAt: new Date(Date.now() - 120_000),
    updatedAt: new Date(Date.now() - 120_000),
    ...overrides,
  };
}

/**
 * Banco em memoria com UMA cobranca stateful: `update` realmente muda a linha
 * que o proximo `findUnique` le — sem isso os cenarios de entrega dupla
 * passariam por acidente de mock congelado.
 */
function buildServiceHarness(options: {
  script: FakePagSeguroScript;
  charge: ChargeRow | null;
  token?: string | null;
}) {
  let row = options.charge;
  let createdCount = 0;
  const prisma = {
    // These provider-delivery scenarios have no pending waiter receipts.
    billReceiptDeclaration: {
      aggregate: jest.fn().mockResolvedValue({ _sum: { amountCents: null } }),
    },
    /*
     * A GUARDA DAS DUAS FASES, do lado do falso.
     *
     * `emitirQrNoProvedor` recusa partir de dentro de uma transacao aberta
     * desde 01/09/2026 — a mesma assercao que o cartao e a maquininha ja
     * tinham. `false` aqui e a verdade deste arquivo: os casos abaixo chamam a
     * emissao DEPOIS do commit, que e a ordem que o produto passou a cumprir.
     */
    hasAmbientTransaction: jest.fn().mockReturnValue(false),
    bill: {
      findFirst: jest.fn().mockResolvedValue({
        id: 'bill-1',
        status: 'PAYMENT_REQUESTED',
        totalCents: 5000,
        paidCents: 0,
      }),
    },
    billSplit: {
      count: jest.fn().mockResolvedValue(0),
      aggregate: jest.fn().mockResolvedValue({ _sum: { totalCents: 0 } }),
      findFirst: jest.fn().mockResolvedValue(null),
    },
    externalPaymentRecord: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
    },
    idempotencyKey: {
      findFirst: jest.fn().mockResolvedValue(null),
    },
    paymentReversal: {
      findFirst: jest.fn().mockResolvedValue(null),
    },
    paymentCharge: {
      create: jest.fn().mockImplementation(({ data }: { data: object }) => {
        createdCount += 1;
        row = chargeRow({
          providerChargeId: null,
          qrText: null,
          ...data,
        });
        return Promise.resolve({ ...row });
      }),
      findUnique: jest
        .fn()
        .mockImplementation(() => Promise.resolve(row ? { ...row } : null)),
      findFirst: jest
        .fn()
        .mockImplementation(({ where }: { where: Record<string, unknown> }) => {
          if (!row) return Promise.resolve(null);
          if (Array.isArray(where.OR)) {
            const wanted = where.OR.some(
              (clause) =>
                (clause as { id?: string }).id === row?.id ||
                (clause as { providerChargeId?: string }).providerChargeId ===
                  row?.providerChargeId,
            );
            return Promise.resolve(wanted ? { ...row } : null);
          }
          const active = row.status === 'PENDING' || row.status === 'PAID';
          return Promise.resolve(active ? { ...row } : null);
        }),
      update: jest
        .fn()
        .mockImplementation(({ data }: { data: Partial<ChargeRow> }) => {
          if (!row) return Promise.reject(new Error('sem cobranca'));
          row = { ...row, ...data, updatedAt: new Date() };
          return Promise.resolve({ ...row });
        }),
      /*
       * `updateMany` entrou junto com a expiracao da RESERVA ABANDONADA. Ele
       * confere as condicoes do WHERE que decidem a corrida — `status` e
       * `providerChargeId` — em vez de aplicar cegamente: um duble que sempre
       * escreve nao distinguiria "expirou" de "a fase 2 chegou primeiro", que
       * e exatamente o que aquele WHERE existe para separar.
       */
      updateMany: jest
        .fn()
        .mockImplementation(
          ({
            where,
            data,
          }: {
            where: { status?: string; providerChargeId?: string | null };
            data: Partial<ChargeRow>;
          }) => {
            if (!row) return Promise.resolve({ count: 0 });
            if (where.status !== undefined && row.status !== where.status) {
              return Promise.resolve({ count: 0 });
            }
            if (
              where.providerChargeId === null &&
              row.providerChargeId !== null
            ) {
              return Promise.resolve({ count: 0 });
            }
            row = { ...row, ...data, updatedAt: new Date() };
            return Promise.resolve({ count: 1 });
          },
        ),
      findMany: jest.fn().mockImplementation(() => {
        // Espelha a varredura real: com id de provedor, PENDING/PAID sempre e
        // SETTLED so com estorno interrompido (marcador REFUND_*). SEM id de
        // provedor, so a reserva abandonada — PENDING ja vencida.
        const comProvedor = Boolean(row?.providerChargeId);
        const reservaAbandonada =
          row != null &&
          !comProvedor &&
          row.status === 'PENDING' &&
          row.expiresAt != null &&
          row.expiresAt.getTime() < Date.now();
        const sweepable =
          row &&
          (reservaAbandonada ||
            (comProvedor &&
              (row.status === 'PENDING' ||
                row.status === 'PAID' ||
                (row.status === 'SETTLED' &&
                  (row.settleError?.startsWith('REFUND_ATTEMPT:') === true ||
                    row.settleError?.startsWith('REFUND_UNSETTLED:') ===
                      true)))));
        return Promise.resolve(
          sweepable && row
            ? [
                {
                  id: row.id,
                  tenantId: row.tenantId,
                  branchId: row.branchId,
                },
              ]
            : [],
        );
      }),
    },
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'bill-1' }]),
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation(
    (callback: (client: typeof prisma) => Promise<unknown>) => callback(prisma),
  );

  const transport = new FakePagSeguroTransport(options.script);
  const client = new PagSeguroClient(
    new ConfigService(
      options.token === null
        ? {}
        : { PAGSEGURO_TOKEN: options.token ?? FAKE_TOKEN, ...FAKE_PAYER },
    ),
    transport,
  );
  const registeredKeys: string[] = [];
  const bills = {
    registerPayment: jest
      .fn()
      .mockImplementation(
        (_actor: unknown, _billId: string, _dto: unknown, key: string) => {
          // Journal exactly-once do dominio: a MESMA chave nunca produz um
          // segundo efeito — e chave nova para a mesma cobranca seria o bug.
          if (!registeredKeys.includes(key)) registeredKeys.push(key);
          return Promise.resolve({ ok: true });
        },
      ),
    reversePayment: jest.fn().mockResolvedValue({ ok: true }),
  };
  const service = new PaymentChargesService(
    prisma as never,
    client,
    bills as never,
    undefined,
    undefined,
    pixRegistryDouble(client as never),
  );
  return {
    service,
    prisma,
    client,
    transport,
    bills,
    registeredKeys,
    charge: () => row,
    createdCount: () => createdCount,
  };
}

describe('contrato de entrega — cobranca Pix (servico sobre o fake)', () => {
  it('DUPLICATE_DELIVERY: webhook entregue duas vezes liquida UMA vez', async () => {
    const harness = buildServiceHarness({
      script: { consultOrder: [pagseguroGoldenReplies.orderPaid()] },
      charge: chargeRow({}),
    });
    const body = pagseguroWebhookPaidBody('ch-1');
    const reference = body.reference_id as string;

    await harness.service.settleFromWebhook(reference, 'pagseguro');
    await harness.service.settleFromWebhook(reference, 'pagseguro');

    expect(harness.charge()?.status).toBe('SETTLED');
    expect(harness.registeredKeys).toEqual(['payment-charge:ch-1']);
    expect(harness.bills.registerPayment).toHaveBeenCalledTimes(1);
    // A segunda entrega curto-circuita em SETTLED sem nem consultar de novo.
    expect(harness.transport.consultOrderCalls()).toHaveLength(1);
  });

  it('REORDERED_DELIVERY: webhook antes do QR existir e inocuo e nao trava a criacao', async () => {
    const harness = buildServiceHarness({
      script: {
        createOrder: [pagseguroGoldenReplies.orderCreated()],
        consultOrder: [pagseguroGoldenReplies.orderPaid()],
      },
      charge: chargeRow({ providerChargeId: null, qrText: null }),
    });

    // O webhook chega ANTES de a resposta da criacao ter sido persistida.
    await harness.service.settleFromWebhook('ch-1', 'pagseguro');
    expect(harness.transport.consultOrderCalls()).toHaveLength(0);
    expect(harness.charge()?.status).toBe('PENDING');
    expect(harness.bills.registerPayment).not.toHaveBeenCalled();

    // A retentativa de criacao reusa a MESMA intencao e chave; o refresh
    // posterior converge para SETTLED com um unico pagamento.
    await harness.service.createPixCharge(USER, 'bill-1', {
      amountCents: 5000,
    });
    expect(harness.createdCount()).toBe(0);
    await harness.service.refreshAndSettle(USER, 'ch-1');
    expect(harness.charge()?.status).toBe('SETTLED');
    expect(harness.registeredKeys).toEqual(['payment-charge:ch-1']);
  });

  it('TIMEOUT pos-criacao: intencao PENDING, retentativa com a MESMA chave, nunca segundo QR', async () => {
    const harness = buildServiceHarness({
      script: {
        createOrder: [
          { kind: 'connection-drop' },
          pagseguroGoldenReplies.orderCreated(),
        ],
      },
      charge: null,
    });

    // 1a tentativa: o pedido alcancou o fio e a resposta se perdeu (UNKNOWN).
    await expect(
      harness.service.createPixCharge(USER, 'bill-1', { amountCents: 5000 }),
    ).rejects.toThrow('conexao cortada');
    const afterDrop = harness.charge();
    expect(afterDrop?.status).toBe('PENDING');
    expect(afterDrop?.providerChargeId).toBeNull();

    // 2a tentativa: MESMA linha, MESMA x-idempotency-key no provedor.
    const retried = await harness.service.createPixCharge(USER, 'bill-1', {
      amountCents: 5000,
    });
    expect(retried.providerChargeId).toBe(ORDER_ID);
    expect(harness.createdCount()).toBe(1);
    const providerCalls = harness.transport.createOrderCalls();
    expect(providerCalls).toHaveLength(2);
    const keys = providerCalls.map(
      (call) => call.headers?.['x-idempotency-key'],
    );
    expect(keys[0]).toBe(keys[1]);
    expect(keys[0]).toBe(afterDrop?.id);
  });

  it('POISON_PAYLOAD: consulta envenenada NUNCA expira uma cobranca vencida', async () => {
    // Antes do fail-closed do client, o corpo ilegivel virava "nao pago" e a
    // cobranca vencida era marcada EXPIRED com base em lixo — dinheiro que
    // pode ter entrado no provedor sumia da fila de conciliacao.
    const harness = buildServiceHarness({
      script: { consultOrder: [pagseguroGoldenReplies.orderPoison()] },
      charge: chargeRow({ expiresAt: new Date(Date.now() - 1000) }),
    });
    await expect(
      harness.service.refreshAndSettle(USER, 'ch-1'),
    ).rejects.toThrow();
    expect(harness.charge()?.status).toBe('PENDING');
    expect(harness.bills.registerPayment).not.toHaveBeenCalled();
  });

  it('reconciler: cobranca PAID no provedor e pendente local converge com idempotencia', async () => {
    const harness = buildServiceHarness({
      script: { consultOrder: [pagseguroGoldenReplies.orderPaid()] },
      charge: chargeRow({}),
    });

    const first = await harness.service.reconcileStuckCharges({
      scope: 'SYSTEM_SWEEP',
      now: new Date(Date.now() + 5_000),
      graceMs: 0,
    });
    expect(first).toMatchObject({ scanned: 1, settled: 1, failed: 0 });
    expect(harness.charge()?.status).toBe('SETTLED');

    const second = await harness.service.reconcileStuckCharges({
      scope: 'SYSTEM_SWEEP',
      now: new Date(Date.now() + 10_000),
      graceMs: 0,
    });
    expect(second.scanned).toBe(0);
    expect(harness.registeredKeys).toEqual(['payment-charge:ch-1']);
    expect(harness.bills.registerPayment).toHaveBeenCalledTimes(1);
  });

  it('reconciler: consulta fora do ar conta como failed e nao trava a varredura', async () => {
    const harness = buildServiceHarness({
      script: { consultOrder: [{ status: 500 }] },
      charge: chargeRow({}),
    });
    const summary = await harness.service.reconcileStuckCharges({
      scope: 'SYSTEM_SWEEP',
      now: new Date(Date.now() + 5_000),
      graceMs: 0,
    });
    expect(summary).toMatchObject({ scanned: 1, failed: 1, settled: 0 });
    expect(harness.charge()?.status).toBe('PENDING');
  });

  it('reconciler: estorno interrompido em SETTLED entra na fila como requiresManual', async () => {
    // Cancel com desfecho desconhecido (REFUND_ATTEMPT) nao pode ficar
    // invisivel so porque a charge e SETTLED — a varredura reporta sem agir
    // (quem converge e a retentativa do estorno, com o valor travado).
    const harness = buildServiceHarness({
      script: {},
      charge: chargeRow({
        status: 'SETTLED',
        settleError: 'REFUND_ATTEMPT:2000',
      }),
    });
    const summary = await harness.service.reconcileStuckCharges({
      scope: 'SYSTEM_SWEEP',
      now: new Date(Date.now() + 5_000),
      graceMs: 0,
    });
    expect(summary).toMatchObject({
      scanned: 1,
      requiresManual: 1,
      settled: 0,
      failed: 0,
    });
    expect(harness.transport.calls).toHaveLength(0);
    expect(harness.charge()?.status).toBe('SETTLED');
    expect(harness.charge()?.settleError).toBe('REFUND_ATTEMPT:2000');
  });

  /*
   * RESERVA ABANDONADA — os dois lados, porque so o par prova a regra.
   *
   * A emissao commita a linha ANTES de falar com o provedor. Quando a fase 2
   * falha, sobra PENDING sem `providerChargeId`, e ate 25/08/2026 essa linha
   * nao tinha caminho para estado terminal nenhum: a varredura exigia id de
   * provedor e a expiracao morava depois da consulta. Medido em producao: uma
   * cobranca presa em PENDING por sete dias, com a mesa exibindo "Pix pendente"
   * e o botao de gerar QR novo escondido.
   */
  it('reserva abandonada e vencida vira EXPIRED sem tocar o provedor', async () => {
    const harness = buildServiceHarness({
      script: {},
      charge: chargeRow({
        providerChargeId: null,
        qrText: null,
        status: 'PENDING',
        expiresAt: new Date(Date.now() - 60_000),
      }),
    });

    const summary = await harness.service.reconcileStuckCharges({
      scope: 'SYSTEM_SWEEP',
      now: new Date(Date.now() + 5_000),
      graceMs: 0,
    });

    expect(summary).toMatchObject({ scanned: 1, expired: 1, failed: 0 });
    expect(harness.charge()?.status).toBe('EXPIRED');
    // O provedor nunca soube desta cobranca: consultar seria inventar trafego
    // contra um id que nao existe.
    expect(harness.transport.calls).toHaveLength(0);
  });

  it('reserva abandonada AINDA no prazo continua PENDING — a fase 2 pode chegar', async () => {
    const harness = buildServiceHarness({
      script: {},
      charge: chargeRow({
        providerChargeId: null,
        qrText: null,
        status: 'PENDING',
        expiresAt: new Date(Date.now() + 300_000),
      }),
    });

    const summary = await harness.service.reconcileStuckCharges({
      scope: 'SYSTEM_SWEEP',
      now: new Date(Date.now() + 5_000),
      graceMs: 0,
    });

    // Nem varrida: expirar antes do prazo mataria um QR que ainda vai nascer.
    expect(summary).toMatchObject({ scanned: 0, expired: 0 });
    expect(harness.charge()?.status).toBe('PENDING');
    expect(harness.transport.calls).toHaveLength(0);
  });

  /*
   * COBRANCA DE OUTRO AMBIENTE — o custo escondido de reverter o canario.
   *
   * `providerChargeId` so existe dentro do ambiente que o emitiu. Quando o
   * canario do Pix for revertido (`PAGSEGURO_ENV` volta a sandbox), toda
   * cobranca emitida em producao passa a ser consultada no sandbox: 404 para
   * sempre, e um `failed: 1` permanente que disfarca a PRIMEIRA falha de
   * verdade. Um controle de reversao que deixa a varredura quebrada atras de si
   * e um controle que alguem vai hesitar em usar.
   */
  it('cobranca de outro ambiente e pulada sem consultar e sem mudar status', async () => {
    const harness = buildServiceHarness({
      script: {},
      // Cliente em sandbox (default do harness) x cobranca emitida em producao.
      charge: chargeRow({ environment: 'production', status: 'PENDING' }),
    });

    const summary = await harness.service.reconcileStuckCharges({
      scope: 'SYSTEM_SWEEP',
      now: new Date(Date.now() + 5_000),
      graceMs: 0,
    });

    // Ela E varrida — a varredura nao sabe de ambiente, quem sabe e o settle.
    expect(summary).toMatchObject({ scanned: 1, failed: 0, settled: 0 });
    expect(harness.transport.calls).toHaveLength(0);
    // Fora de alcance NAO e desfecho: inventar EXPIRED ou FAILED aqui seria
    // decidir sobre dinheiro que este processo nao consegue consultar.
    expect(harness.charge()?.status).toBe('PENDING');
  });

  it('reserva abandonada expira mesmo vinda de outro ambiente', async () => {
    /*
     * A ORDEM DAS DUAS GUARDAS IMPORTA, e este caso e quem a prende.
     *
     * Sem id de provedor a cobranca nao pertence a ambiente nenhum: nao ha o
     * que consultar, e a expiracao e local. Se a guarda de ambiente viesse
     * ANTES da reserva abandonada, reservas mortas do outro ambiente ficariam
     * PENDING para sempre — exatamente o defeito que a expiracao local
     * consertou.
     */
    const harness = buildServiceHarness({
      script: {},
      charge: chargeRow({
        environment: 'production',
        providerChargeId: null,
        qrText: null,
        status: 'PENDING',
        expiresAt: new Date(Date.now() - 60_000),
      }),
    });

    const summary = await harness.service.reconcileStuckCharges({
      scope: 'SYSTEM_SWEEP',
      now: new Date(Date.now() + 5_000),
      graceMs: 0,
    });

    expect(summary).toMatchObject({ scanned: 1, expired: 1, failed: 0 });
    expect(harness.charge()?.status).toBe('EXPIRED');
    expect(harness.transport.calls).toHaveLength(0);
  });

  /*
   * ESTE TESTE AFIRMAVA UM DEFEITO, e o defeito era exatamente a condicao que
   * ele checava.
   *
   * A versao antiga dizia: "sem PAGSEGURO_TOKEN, o reconciliador e no-op
   * absoluto". Isso era verdade e era desejavel enquanto existia um trilho so.
   * Com o Mercado Pago, virou o pior comportamento possivel: numa instalacao
   * sem token PagBank — que e o destino — a varredura inteira desistia, e toda
   * cobranca do Mercado Pago paga com webhook perdido ficava presa em PENDING
   * para sempre, com um resumo de zeros indistinguivel de "varri e nao achei
   * nada".
   *
   * A propriedade que valia a pena guardar continua guardada, so que enunciada
   * certo: o no-op e por AUSENCIA DE QUALQUER CAMINHO AUTORITATIVO, e nao por
   * ausencia de um provedor especifico. Ver tambem
   * `redes-embaixo-do-dinheiro.spec.ts`.
   */
  it('reconciler: sem NENHUM trilho autoritativo e no-op absoluto', async () => {
    const savedToken = process.env.PAGSEGURO_TOKEN;
    delete process.env.PAGSEGURO_TOKEN;
    try {
      const harness = buildServiceHarness({
        script: {},
        charge: chargeRow({}),
        token: null,
      });
      // O harness injeta um registry vivo; aqui o cenario e o oposto — nenhum
      // trilho — entao o servico e remontado sem ele.
      const semTrilho = new PaymentChargesService(
        harness.prisma as never,
        harness.client,
        {} as never,
      );
      const summary = await semTrilho.reconcileStuckCharges({
        scope: 'SYSTEM_SWEEP',
      });
      expect(summary.scanned).toBe(0);
      expect(harness.prisma.paymentCharge.findMany).not.toHaveBeenCalled();
      expect(harness.transport.calls).toHaveLength(0);
    } finally {
      if (savedToken !== undefined) process.env.PAGSEGURO_TOKEN = savedToken;
    }
  });

  /* E o outro lado da mesma moeda: COM um trilho vivo, ela varre. */
  it('reconciler: com o trilho por filial vivo, a varredura acontece mesmo sem token PagBank', async () => {
    const savedToken = process.env.PAGSEGURO_TOKEN;
    delete process.env.PAGSEGURO_TOKEN;
    try {
      const harness = buildServiceHarness({
        script: {},
        charge: chargeRow({}),
        token: null,
      });
      await harness.service.reconcileStuckCharges({ scope: 'SYSTEM_SWEEP' });
      expect(harness.prisma.paymentCharge.findMany).toHaveBeenCalled();
    } finally {
      if (savedToken !== undefined) process.env.PAGSEGURO_TOKEN = savedToken;
    }
  });
});
