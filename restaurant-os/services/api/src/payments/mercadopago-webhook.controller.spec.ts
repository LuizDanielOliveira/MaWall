import {
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { MercadoPagoWebhookController } from './mercadopago-webhook.controller';
import { MercadoPagoWebhookAuthenticityPolicy } from './mercadopago-webhook-authenticity';

/*
 * O QUE ESTA SUITE PROTEGE: a fronteira do webhook responde a CADA forma de
 * notificacao com o codigo que faz o provedor parar de reentregar — e nunca
 * com um que o faca insistir.
 *
 * A familia de defeito que a motivou (27/08/2026): "Pagamentos (legacy)"
 * marcado no painel manda IPN `topic=payment&id=...` SEM o manifesto assinado
 * (que e montado sobre `data.id`). A recusa em 401 nunca vira "assinatura
 * corrigida" do outro lado — vira reentrega por horas. O primeiro Pix real
 * rendeu 4 reentregas rejeitadas com o pagamento ja liquidado pela forma nova.
 */

type Desfecho = 'OK' | 'RETRY';

test('Orders verifica HMAC real do id alfanumerico e recusa substituicao do recurso ou request id', async () => {
  const secret = 'local-test-webhook-signing-key';
  const config = new ConfigService({ MERCADOPAGO_WEBHOOK_SECRET: secret });
  const charges = {
    settleFromTerminalOrderNotice: jest.fn().mockResolvedValue('OK'),
  };
  const controller = new MercadoPagoWebhookController(
    charges as never,
    new MercadoPagoWebhookAuthenticityPolicy(config),
    config,
  );
  const resourceId = 'ORD0123456789ABCDEFGHIJKLMNOP';
  const requestId = 'local-test-request';
  const ts = '1760000000';
  const digest = createHmac('sha256', secret)
    .update(`id:${resourceId.toLowerCase()};request-id:${requestId};ts:${ts};`)
    .digest('hex');
  const signature = `ts=${ts},v1=${digest}`;
  await expect(
    controller.receive(resourceId, 'order', undefined, signature, requestId, {
      user_id: '12345',
    }),
  ).resolves.toEqual({ ok: true });
  await expect(
    controller.receive(
      `${resourceId}X`,
      'order',
      undefined,
      signature,
      requestId,
    ),
  ).rejects.toBeInstanceOf(UnauthorizedException);
  await expect(
    controller.receive(
      resourceId,
      'order',
      undefined,
      signature,
      'another-request',
    ),
  ).rejects.toBeInstanceOf(UnauthorizedException);
  expect(charges.settleFromTerminalOrderNotice).toHaveBeenCalledTimes(1);
});

function monta(opts?: {
  secret?: string;
  verdictOk?: boolean;
  desfecho?: Desfecho;
}) {
  const charges = {
    settleFromTerminalOrderNotice: jest
      .fn()
      .mockResolvedValue(opts?.desfecho ?? ('OK' as Desfecho)),
    settleFromWebhook: jest
      .fn()
      .mockResolvedValue(opts?.desfecho ?? ('OK' as Desfecho)),
    settleFromChargebackNotice: jest
      .fn()
      .mockResolvedValue(opts?.desfecho ?? ('OK' as Desfecho)),
  };
  const authenticity = {
    verify: jest
      .fn()
      .mockReturnValue(
        opts?.verdictOk === false
          ? { ok: false, reason: 'INVALID_SIGNATURE' }
          : { ok: true },
      ),
  };
  const config = {
    get: jest.fn().mockReturnValue(opts?.secret ?? 'segredo-do-webhook'),
  };
  const controller = new MercadoPagoWebhookController(
    charges as never,
    authenticity as never,
    config as never,
  );
  return { controller, charges, authenticity };
}

test('Orders usa o id assinado da query e somente a dica de conta do corpo', async () => {
  const { controller, charges } = monta();
  await expect(
    controller.receive('ORD_QUERY', 'order', undefined, 'signed', 'request', {
      user_id: '123456',
      data: {
        id: 'ORD_FORGED',
        status: 'processed',
        total_paid_amount: '999999',
      },
    }),
  ).resolves.toEqual({ ok: true });
  expect(charges.settleFromTerminalOrderNotice).toHaveBeenCalledWith(
    'ORD_QUERY',
    '123456',
  );
  expect(charges.settleFromWebhook).not.toHaveBeenCalled();
});

test('Orders sem assinatura valida nao alcanca a consulta e falha transitoria pede reentrega', async () => {
  const denied = monta({ verdictOk: false });
  await expect(
    denied.controller.receive('ORD_QUERY', 'order'),
  ).rejects.toBeInstanceOf(UnauthorizedException);
  expect(denied.charges.settleFromTerminalOrderNotice).not.toHaveBeenCalled();
  const retry = monta({ desfecho: 'RETRY' });
  await expect(
    retry.controller.receive('ORD_QUERY', 'order'),
  ).rejects.toBeInstanceOf(ServiceUnavailableException);
});

test('sem segredo configurado a rota nem existe: 404, sem diagnostico', async () => {
  const { controller, charges, authenticity } = monta({ secret: '' });
  await expect(controller.receive('123', 'payment')).rejects.toBeInstanceOf(
    NotFoundException,
  );
  expect(authenticity.verify).not.toHaveBeenCalled();
  expect(charges.settleFromWebhook).not.toHaveBeenCalled();
});

test('forma legada sem data.id e ACEITA com 200 — sem autenticar, sem consultar, sem estado', async () => {
  /*
   * 200 e nao 401: nao ha manifesto para verificar nessas formas, entao a
   * recusa jamais converge — so alimenta a fila de reentrega do provedor e
   * derruba a metrica de entrega da aplicacao. O no-op nao muda estado nem
   * dispara consulta: o corpo nunca teve autoridade.
   */
  const { controller, charges, authenticity } = monta();
  await expect(
    controller.receive(undefined, undefined, 'merchant_order'),
  ).resolves.toEqual({ ok: true });
  await expect(controller.receive('', undefined, 'payment')).resolves.toEqual({
    ok: true,
  });
  expect(authenticity.verify).not.toHaveBeenCalled();
  expect(charges.settleFromWebhook).not.toHaveBeenCalled();
});

test('com data.id, assinatura invalida continua 401 e nada muda', async () => {
  const { controller, charges } = monta({ verdictOk: false });
  await expect(controller.receive('123', 'payment')).rejects.toBeInstanceOf(
    UnauthorizedException,
  );
  expect(charges.settleFromWebhook).not.toHaveBeenCalled();
});

test('assunto que nao e payment (com data.id assinado) e aceito sem liquidar', async () => {
  const { controller, charges } = monta();
  await expect(controller.receive('3646717608', 'mp-connect')).resolves.toEqual(
    { ok: true },
  );
  expect(charges.settleFromWebhook).not.toHaveBeenCalled();
});

test('payment assinado liquida pela reconsulta; falha de liquidacao vira 5xx para reentrega', async () => {
  const ok = monta();
  await expect(
    ok.controller.receive('175917864848', 'payment'),
  ).resolves.toEqual({ ok: true });
  expect(ok.charges.settleFromWebhook).toHaveBeenCalledWith(
    '175917864848',
    'mercadopago',
  );

  const falha = monta({ desfecho: 'RETRY' });
  await expect(
    falha.controller.receive('175917864848', 'payment'),
  ).rejects.toBeInstanceOf(ServiceUnavailableException);
});

/*
 * O TOPICO DE CHARGEBACKS (02/09/2026). O aviso traz o id do CHARGEBACK e nao
 * do pagamento; o corpo so serve para apontar A QUEM perguntar (`user_id`, a
 * conta do lojista). Quem decide continua sendo a reconsulta autenticada — o
 * corpo nunca muda estado, e sem `user_id` nao ha nem a quem perguntar.
 */
describe('topico de chargebacks', () => {
  it.each(['topic_chargebacks_wh', 'chargebacks'])(
    '%s assinado: reconsulta o chargeback na conta apontada pelo corpo',
    async (assunto) => {
      const { controller, charges } = monta();
      await expect(
        controller.receive('cb-1', assunto, undefined, undefined, undefined, {
          action: 'chargebacks.created',
          user_id: 516844801,
        }),
      ).resolves.toEqual({ ok: true });
      expect(charges.settleFromChargebackNotice).toHaveBeenCalledWith(
        'cb-1',
        'mercadopago',
        '516844801',
      );
      expect(charges.settleFromWebhook).not.toHaveBeenCalled();
    },
  );

  it('sem user_id no corpo nao ha a quem perguntar: 200 e nada consultado', async () => {
    const { controller, charges } = monta();
    await expect(
      controller.receive(
        'cb-1',
        'topic_chargebacks_wh',
        undefined,
        undefined,
        undefined,
        {},
      ),
    ).resolves.toEqual({ ok: true });
    expect(charges.settleFromChargebackNotice).not.toHaveBeenCalled();
  });

  it('corpo que nao e objeto (ou user_id que nao e numero/texto) e ignorado', async () => {
    const { controller, charges } = monta();
    await controller.receive(
      'cb-1',
      'topic_chargebacks_wh',
      undefined,
      undefined,
      undefined,
      'lixo',
    );
    await controller.receive(
      'cb-1',
      'topic_chargebacks_wh',
      undefined,
      undefined,
      undefined,
      {
        user_id: { nested: true },
      },
    );
    expect(charges.settleFromChargebackNotice).not.toHaveBeenCalled();
  });

  it('assinatura invalida continua 401 antes de qualquer consulta', async () => {
    const { controller, charges } = monta({ verdictOk: false });
    await expect(
      controller.receive(
        'cb-1',
        'topic_chargebacks_wh',
        undefined,
        undefined,
        undefined,
        {
          user_id: 516844801,
        },
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(charges.settleFromChargebackNotice).not.toHaveBeenCalled();
  });

  it('falha ao convergir vira 5xx para o provedor reentregar', async () => {
    const { controller } = monta({ desfecho: 'RETRY' });
    await expect(
      controller.receive(
        'cb-1',
        'topic_chargebacks_wh',
        undefined,
        undefined,
        undefined,
        {
          user_id: '516844801',
        },
      ),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
import { createHmac } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
