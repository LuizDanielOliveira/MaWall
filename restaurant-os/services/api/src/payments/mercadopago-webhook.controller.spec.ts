import {
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { MercadoPagoWebhookController } from './mercadopago-webhook.controller';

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

function monta(opts?: {
  secret?: string;
  verdictOk?: boolean;
  desfecho?: Desfecho;
}) {
  const charges = {
    settleFromWebhook: jest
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
