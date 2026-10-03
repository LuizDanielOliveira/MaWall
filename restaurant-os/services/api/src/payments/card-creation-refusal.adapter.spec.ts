import {
  MercadoPagoCardClient,
  type MercadoPagoCardCredential,
} from './mercadopago-card.client';
import { recusaComprovadaNaCriacao } from './payment-charges.service';
import type { CardOnlineChargeInput } from './card-online-provider.port';

/**
 * DO FIO AO CLASSIFICADOR, COM O ADAPTADOR DE VERDADE (revisao de pagamento
 * da onda R3, m3, 03/10/2026).
 *
 * `card-creation-refusal.spec.ts` monta o `IntegrationAdapterError` a mao,
 * com `retryable`, `httpStatus` e `providerCauses` escolhidos pelo teste. A
 * regra do P0 ("so o 400 de validacao com causas da tabela fechada prova que
 * nenhum pagamento nasceu") depende de uma ligacao que aquele arquivo nao
 * exercita: o que o `MercadoPagoCardClient` faz com o status HTTP e o corpo da
 * resposta (`recusa()`: 5xx/429 retentaveis, 401/403 viram outra excecao, o
 * status viaja em `httpStatus`). Se um dia o adaptador marcar 5xx como nao
 * retentavel, ou deixar de anexar o status, a classificacao viraria sem
 * nenhum teste vermelho. Aqui a resposta dublada entra pelo transporte e o
 * erro que o adaptador LANCA vai direto para `recusaComprovadaNaCriacao`.
 *
 * Nenhuma rede: o transporte e `{ request: jest.fn() }`.
 */

const CREDENTIAL: MercadoPagoCardCredential = {
  accessToken: 'APP_USR-fixture',
  publicKey: 'APP_USR-fixture-public',
  accountRef: '123456',
  environment: 'production',
  notificationUrl: 'https://api.exemplo/billing/webhooks/mercadopago',
};

const INPUT: CardOnlineChargeInput = {
  referenceId: 'charge-card',
  amountCents: 10,
  installments: 1,
  cardToken: `tok_${'a'.repeat(28)}`,
  paymentMethodId: 'master',
  payerEmail: 'cliente@exemplo.com',
  description: 'Pedido loja',
  idempotencyKey: 'charge-card',
};

/** O que o classificador decide sobre o erro que o adaptador real lancou. */
async function desfecho(status: number, body: unknown): Promise<string> {
  const client = new MercadoPagoCardClient(CREDENTIAL, {
    request: jest.fn().mockResolvedValue({ status, headers: {}, body }),
  });
  try {
    await client.createCardCharge(INPUT);
    return 'NAO_LANCOU';
  } catch (error) {
    const recusa = recusaComprovadaNaCriacao(error);
    if (recusa) return recusa.marker;
    const typed = error as { code?: string; retryable?: boolean };
    return `unknown:${typed.code ?? 'sem-codigo'}:${String(typed.retryable)}`;
  }
}

const mp = (code: number | string) => ({
  message: 'x',
  error: 'bad_request',
  status: 400,
  cause: [{ code, description: 'd' }],
});

describe('recusa na criacao: do adaptador real ao classificador (R3, m3)', () => {
  it.each([
    // O teste real do dono (R$ 0,10): causa numerica ou em texto.
    [400, mp(4037), 'CARD_DECLINED:CREATION_AMOUNT:mp_cause_4037'],
    [400, mp('4037'), 'CARD_DECLINED:CREATION_AMOUNT:mp_cause_4037'],
    [400, mp(2067), 'CARD_DECLINED:CREATION_PAYER_DOCUMENT:mp_cause_2067'],
    [400, mp(4000), 'CARD_DECLINED:CREATION_CARD_TOKEN:mp_cause_4000'],
    // Oito causas legiveis ainda cabem (o corte e a partir da 9a).
    [
      400,
      {
        error: 'bad_request',
        status: 400,
        message: 'x',
        cause: Array.from({ length: 8 }, () => ({ code: 4037 })),
      },
      `CARD_DECLINED:CREATION_AMOUNT:mp_cause_${Array.from({ length: 8 }, () => '4037').join('_')}`,
    ],
  ])('HTTP %i com %j vira recusa comprovada', async (status, body, marker) => {
    await expect(desfecho(status, body)).resolves.toBe(marker);
  });

  it.each([
    // 5xx e 429: o adaptador marca retentavel — efeito desconhecido.
    [500, mp(4037)],
    [502, '<html>bad gateway</html>'],
    [429, mp(4037)],
    // 404, 408 (timeout) e 409 (conflito de idempotencia) chegam NAO
    // retentaveis, mas nao sao o 400 de validacao: nao provam nada (m2).
    [408, mp(4037)],
    [409, mp(4037)],
    [404, mp(4037)],
    // Token "ja usado": numa fase 2 duplicada pode ser a outra chamada (m1).
    [400, mp(3003)],
    [400, mp(2006)],
    // Corpo ilegivel; causas fora da tabela; os dois caminhos tipados.
    [400, '<html/>'],
    [400, mp(4292)],
    [400, mp(2001)],
    [400, mp(3005)],
    [400, mp(2131)],
    [
      400,
      {
        error: 'bad_request',
        status: 400,
        message: 'x',
        cause: [{ code: 2034, description: 'd' }],
      },
    ],
    // Credencial revogada: outra excecao, outro caminho.
    [401, mp(4037)],
    [403, mp(4037)],
    // N1 da revisao de pagamento da R3 (fechado na R4): uma causa ILEGIVEL ao
    // lado de uma da tabela nao vira prova pela parte legivel, e a 9a causa
    // em diante nao some no corte — as duas deixam marca e a resposta inteira
    // fica desconhecida.
    [
      400,
      {
        error: 'bad_request',
        status: 400,
        message: 'x',
        cause: [{ code: 4037, description: 'd' }, { description: 'sem code' }],
      },
    ],
    [
      400,
      {
        error: 'bad_request',
        status: 400,
        message: 'x',
        cause: [{ code: 4037 }, { code: 'codigo com espaco' }],
      },
    ],
    [
      400,
      {
        error: 'bad_request',
        status: 400,
        message: 'x',
        cause: [{ code: 4037 }, null],
      },
    ],
    [
      400,
      {
        error: 'bad_request',
        status: 400,
        message: 'x',
        cause: [
          ...Array.from({ length: 8 }, () => ({ code: 4037 })),
          { code: 1 },
        ],
      },
    ],
  ])(
    'HTTP %i com %j continua desconhecido (nunca FAILED)',
    async (status, body) => {
      const resultado = await desfecho(status, body);
      expect(resultado).not.toMatch(/^CARD_DECLINED:/);
      expect(resultado).not.toBe('NAO_LANCOU');
    },
  );

  it('o adaptador anexa o status e marca 5xx/429 como retentaveis', async () => {
    const lancado = async (status: number) => {
      const client = new MercadoPagoCardClient(CREDENTIAL, {
        request: jest
          .fn()
          .mockResolvedValue({ status, headers: {}, body: mp(4037) }),
      });
      return client.createCardCharge(INPUT).then(
        () => null,
        (error: unknown) =>
          error as { httpStatus?: number; retryable?: boolean },
      );
    };
    await expect(lancado(400)).resolves.toMatchObject({
      httpStatus: 400,
      retryable: false,
    });
    await expect(lancado(503)).resolves.toMatchObject({
      httpStatus: 503,
      retryable: true,
    });
    await expect(lancado(429)).resolves.toMatchObject({
      httpStatus: 429,
      retryable: true,
    });
    await expect(lancado(408)).resolves.toMatchObject({
      httpStatus: 408,
      retryable: false,
    });
  });
});
