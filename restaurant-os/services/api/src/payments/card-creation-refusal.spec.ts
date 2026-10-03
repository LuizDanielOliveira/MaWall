import type { PaymentCharge } from '@prisma/client';
import { IntegrationAdapterError } from '../integrations/contracts/integration-adapter';
import { PaymentAccountMismatchError } from './payment-account-mismatch';
import {
  CARD_REFUSAL_REASONS,
  cardRefusalReasonOf,
  PaymentChargesService,
  recusaComprovadaNaCriacao,
} from './payment-charges.service';
import { PaymentMethodUnresolvedError } from './payment-method-unresolved';

/**
 * A RECUSA DO PROVEDOR NA CRIACAO VIRA RECUSA TIPADA (P0 de 02/10/2026).
 *
 * O teste real do dono: cartao de R$ 0,10, o Mercado Pago respondeu 400 com a
 * causa `4037` (transaction_amount invalido) e a cobranca ficou PENDING sem
 * saida, com o ticket em "verificando pagamento". Este arquivo prova as tres
 * metades da correcao:
 *
 *  - 4xx de validacao com causas da tabela fechada + busca pela referencia
 *    vazia => cobranca FAILED com marcador fechado e desfecho `declined` (o
 *    mesmo da recusa do emissor, que a loja ja sabe mostrar);
 *  - tudo o que NAO prova (5xx, 429, timeout, sem causa, causa fora da tabela,
 *    causa mista, busca que falha ou acha pagamento) continua `unknown`;
 *  - uma vez FAILED, nem a varredura nem um reenvio ressuscitam a linha.
 */

function erroDoProvedor(
  causes: readonly string[] | undefined,
  options: {
    retryable?: boolean;
    code?: string;
    httpStatus?: number | null;
  } = {},
): IntegrationAdapterError {
  const status = options.httpStatus === undefined ? 400 : options.httpStatus;
  const erro = new IntegrationAdapterError(
    options.code ?? 'MERCADOPAGO_CARD_CHARGE_FAILED',
    `Provedor recusou com HTTP ${status ?? '?'} (bad_request).`,
    options.retryable ?? false,
  );
  if (causes) erro.providerCauses = causes;
  // O adaptador real anexa o status (`recusa()` em mercadopago-card.client.ts;
  // a ligacao e provada em card-creation-refusal.adapter.spec.ts). `null` aqui
  // e o erro de quem nao anexou nada.
  if (status !== null) erro.httpStatus = status;
  return erro;
}

function harness(
  overrides: {
    createError?: unknown;
    found?: { providerChargeId: string } | null;
    searchThrows?: boolean;
  } = {},
) {
  const charge = {
    id: 'ch-card',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    publicOrderTicketId: 'ticket-1',
    rail: 'CARD',
    provider: 'mercadopago',
    accountRef: 'collector-1',
    environment: 'sandbox',
    amountCents: 10,
    installments: 1,
    status: 'PENDING',
    providerChargeId: null,
    paidAt: null,
    settleError: null,
    expiresAt: new Date(Date.now() + 60_000),
  } as unknown as PaymentCharge;
  const prisma = {
    hasAmbientTransaction: jest.fn().mockReturnValue(false),
    paymentCharge: {
      findFirst: jest
        .fn()
        .mockImplementation(() => Promise.resolve({ ...charge })),
      findUnique: jest
        .fn()
        .mockImplementation(() => Promise.resolve({ ...charge })),
      updateMany: jest
        .fn()
        .mockImplementation(
          (args: {
            where: Partial<PaymentCharge>;
            data: Partial<PaymentCharge>;
          }) => {
            if (
              Object.entries(args.where).some(
                ([key, value]) => charge[key as keyof PaymentCharge] !== value,
              )
            )
              return Promise.resolve({ count: 0 });
            Object.assign(charge, args.data);
            return Promise.resolve({ count: 1 });
          },
        ),
      update: jest.fn(),
    },
  };
  const provider = {
    provider: 'mercadopago',
    accountRef: 'collector-1',
    environment: 'sandbox',
    publicKey: 'TEST-public',
    createCardCharge: jest
      .fn()
      .mockRejectedValue(overrides.createError ?? erroDoProvedor(['4037'])),
    findChargeByReference: overrides.searchThrows
      ? jest.fn().mockRejectedValue(new Error('socket hang up'))
      : jest.fn().mockResolvedValue(overrides.found ?? null),
    consultCharge: jest.fn(),
  };
  const registry = { for: jest.fn().mockResolvedValue(provider) };
  const service = new PaymentChargesService(
    prisma as never,
    {} as never,
    {} as never,
    undefined,
    undefined,
    undefined,
    registry as never,
  );
  const send = () =>
    service.chargeReservedCard({
      tenantId: charge.tenantId,
      branchId: charge.branchId,
      chargeId: charge.id,
      cardToken: `tok_${'a'.repeat(28)}`,
      paymentMethodId: 'master',
    });
  return { charge, prisma, provider, service, send };
}

describe('recusa do provedor na criacao do pagamento de cartao (P0 02/10)', () => {
  it('400 + causa 4037 (o teste real): FAILED com marcador fechado e recusa tipada', async () => {
    const { charge, prisma, provider, send } = harness();

    const resultado = await send();

    expect(resultado).toEqual({
      outcome: 'declined',
      chargeId: 'ch-card',
      customerMessage: expect.stringMatching(/^Nada foi cobrado/) as unknown,
      // O motivo fechado que vai no 402 (R4): a loja ramifica por ele, e na
      // recusa por VALOR outro cartao nao resolve.
      cardRefusalReason: 'AMOUNT',
    });
    // A frase diz o que aconteceu e cabe, com o titulo da loja, em duas linhas
    // a 360 px (regra do dono de 03/10/2026). A saida (Pix, outro cartao) sao
    // os botoes do bloco da recusa na loja, provados no gate de navegador.
    expect((resultado as { customerMessage: string }).customerMessage).toBe(
      'Nada foi cobrado: valor não aceito no cartão.',
    );
    expect(charge).toMatchObject({
      status: 'FAILED',
      settleError: 'CARD_DECLINED:CREATION_AMOUNT:mp_cause_4037',
      providerChargeId: null,
      paidAt: null,
    });
    // A escrita e CAS sobre a linha viva, sem id do provedor e sem dinheiro.
    expect(prisma.paymentCharge.updateMany).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        id: 'ch-card',
        rail: 'CARD',
        status: 'PENDING',
        providerChargeId: null,
        paidAt: null,
      },
      data: {
        status: 'FAILED',
        settleError: 'CARD_DECLINED:CREATION_AMOUNT:mp_cause_4037',
      },
    });
    // O segundo fato: o provedor nao tem pagamento nenhum com a referencia.
    expect(provider.findChargeByReference).toHaveBeenCalledWith('ch-card', 10);
    // Nenhuma cobranca nova e a mesma chave de idempotencia de sempre.
    expect(provider.createCardCharge).toHaveBeenCalledTimes(1);
    expect(provider.createCardCharge).toHaveBeenCalledWith(
      expect.objectContaining({ idempotencyKey: 'ch-card' }),
    );
    expect(prisma.paymentCharge.update).not.toHaveBeenCalled();
  });

  it.each([
    [['2067'], 'PAYER_DOCUMENT', /CPF/],
    // So o token AUSENTE (4000) prova: "ja usado" pode ser a outra chamada
    // de uma fase 2 duplicada (revisao de pagamento da R3, m1).
    [['4000'], 'CARD_TOKEN', /digite o cartão de novo/],
    [['3029', '3030'], 'CARD_DATA', /dados do cartão/],
    [['4050'], 'PAYER_EMAIL', /e-mail/],
    [['4033'], 'INSTALLMENTS', /parcelas/],
    // Duas familias na mesma resposta: a frase generica, que nao mente.
    [['4037', '2067'], 'GENERIC', /este cartão não passou/],
  ] as const)(
    'causas %j viram a familia %s com a frase certa',
    async (causes, reason, frase) => {
      const { charge, send } = harness({ createError: erroDoProvedor(causes) });
      const resultado = await send();
      expect(resultado).toMatchObject({
        outcome: 'declined',
        cardRefusalReason: reason,
      });
      const mensagem = (resultado as { customerMessage: string })
        .customerMessage;
      expect(mensagem).toMatch(frase);
      // Duas linhas no maximo com o titulo da loja: 50 caracteres por familia.
      expect(mensagem).toMatch(/^Nada foi cobrado: /);
      expect(mensagem.length).toBeLessThanOrEqual(50);
      expect(charge.status).toBe('FAILED');
      expect(charge.settleError).toBe(
        `CARD_DECLINED:CREATION_${reason}:mp_cause_${causes.join('_')}`,
      );
    },
  );

  it.each([
    ['5xx (retentavel)', erroDoProvedor(['4037'], { retryable: true })],
    ['400 sem causa', erroDoProvedor(undefined)],
    ['400 com lista de causas vazia', erroDoProvedor([])],
    ['causa fora da tabela', erroDoProvedor(['2004'])],
    ['causa de idempotencia/estado', erroDoProvedor(['3005'])],
    // Token invalido, vencido ou JA USADO: numa fase 2 duplicada e simultanea,
    // "ja usado" pode ser o pagamento da outra chamada (revisao de pagamento
    // da R3, m1). Seguem desconhecidos, como antes do P0.
    ['token ja usado (3003)', erroDoProvedor(['3003'])],
    ['token invalido (2006)', erroDoProvedor(['2006'])],
    ['token invalido (2062)', erroDoProvedor(['2062'])],
    ['token vencido (3006)', erroDoProvedor(['3006'])],
    ['token vencido (3008)', erroDoProvedor(['3008'])],
    // So o 400 de validacao prova. 408 e timeout; 409 e conflito de
    // idempotencia; 404 nao e validacao (revisao de pagamento da R3, m2).
    ['408 com causa da tabela', erroDoProvedor(['4037'], { httpStatus: 408 })],
    ['409 com causa da tabela', erroDoProvedor(['4037'], { httpStatus: 409 })],
    ['404 com causa da tabela', erroDoProvedor(['4037'], { httpStatus: 404 })],
    [
      'erro tipado sem o status anexado',
      erroDoProvedor(['4037'], { httpStatus: null }),
    ],
    ['causa mista (conhecida + desconhecida)', erroDoProvedor(['4037', '1'])],
    [
      'corpo ilegivel com causa',
      erroDoProvedor(['4037'], { code: 'MERCADOPAGO_CARD_CHARGE_MALFORMED' }),
    ],
    [
      'identidade nao conferida',
      erroDoProvedor(['4037'], {
        code: 'MERCADOPAGO_CARD_IDENTITY_UNVERIFIED',
      }),
    ],
    ['timeout de rede', new Error('The operation was aborted due to timeout')],
    [
      'erro sem tipo',
      {
        code: 'MERCADOPAGO_CARD_CHARGE_FAILED',
        retryable: false,
        providerCauses: ['4037'],
      },
    ],
  ])(
    'regressao: %s continua desfecho desconhecido, com a linha PENDING',
    async (_label, createError) => {
      const { charge, prisma, provider, send } = harness({ createError });
      await expect(send()).resolves.toEqual({
        outcome: 'unknown',
        chargeId: 'ch-card',
      });
      expect(charge).toMatchObject({
        status: 'PENDING',
        settleError: null,
        providerChargeId: null,
      });
      expect(prisma.paymentCharge.updateMany).not.toHaveBeenCalled();
      expect(provider.findChargeByReference).not.toHaveBeenCalled();
    },
  );

  it('busca pela referencia que ACHA pagamento: nao grava FAILED, fica para a conciliacao', async () => {
    const { charge, prisma, send } = harness({
      found: { providerChargeId: 'MP_123' },
    });
    await expect(send()).resolves.toEqual({
      outcome: 'unknown',
      chargeId: 'ch-card',
    });
    expect(charge.status).toBe('PENDING');
    expect(prisma.paymentCharge.updateMany).not.toHaveBeenCalled();
  });

  it('busca pela referencia que FALHA: sem segundo fato, sem FAILED', async () => {
    const { charge, prisma, send } = harness({ searchThrows: true });
    await expect(send()).resolves.toEqual({
      outcome: 'unknown',
      chargeId: 'ch-card',
    });
    expect(charge.status).toBe('PENDING');
    expect(prisma.paymentCharge.updateMany).not.toHaveBeenCalled();
  });

  it.each(['PAID', 'SETTLED'] as const)(
    'outro escritor que liquidou (%s) antes do CAS vence: devolve pago',
    async (status) => {
      const { charge, prisma, send } = harness();
      prisma.paymentCharge.updateMany.mockImplementationOnce(() => {
        Object.assign(charge, {
          status,
          providerChargeId: 'MP_9',
          paidAt: new Date(),
        });
        return Promise.resolve({ count: 0 });
      });
      await expect(send()).resolves.toEqual({
        outcome: 'paid',
        chargeId: 'ch-card',
      });
      expect(charge).toMatchObject({ status, providerChargeId: 'MP_9' });
    },
  );

  it.each(['PENDING', 'EXPIRED', 'CANCELLED', 'DISPUTED'] as const)(
    'outro escritor que mudou a linha (%s) antes do CAS vence: desconhecido',
    async (status) => {
      const { charge, prisma, send } = harness();
      prisma.paymentCharge.updateMany.mockImplementationOnce(() => {
        Object.assign(charge, { status, providerChargeId: 'MP_9' });
        return Promise.resolve({ count: 0 });
      });
      await expect(send()).resolves.toEqual({
        outcome: 'unknown',
        chargeId: 'ch-card',
      });
      expect(charge.settleError).toBeNull();
    },
  );

  it('depois de FAILED, a varredura concorrente nao ressuscita a linha', async () => {
    const { charge, prisma, provider, service, send } = harness();
    await send();
    expect(charge.status).toBe('FAILED');
    provider.findChargeByReference.mockClear();
    prisma.paymentCharge.updateMany.mockClear();

    await service.reconcilePublicOrderCharge({
      tenantId: charge.tenantId,
      branchId: charge.branchId,
      chargeId: charge.id,
    });

    // FAILED e terminal: a varredura nem pergunta ao provedor, nem escreve.
    expect(provider.findChargeByReference).not.toHaveBeenCalled();
    expect(provider.consultCharge).not.toHaveBeenCalled();
    expect(prisma.paymentCharge.updateMany).not.toHaveBeenCalled();
    expect(prisma.paymentCharge.update).not.toHaveBeenCalled();
    expect(charge).toMatchObject({
      status: 'FAILED',
      settleError: 'CARD_DECLINED:CREATION_AMOUNT:mp_cause_4037',
      providerChargeId: null,
    });
  });

  it('reenvio depois de FAILED converge sem rede: a mesma recusa, nenhuma cobranca nova', async () => {
    const { provider, send } = harness();
    await send();
    provider.createCardCharge.mockClear();
    // O motivo sobrevive ao reenvio: ele e lido do marcador gravado na 1a vez
    // (`cardRefusalReasonOf`), sem perguntar nada ao provedor.
    await expect(send()).resolves.toEqual({
      outcome: 'declined',
      chargeId: 'ch-card',
      customerMessage: 'Nada foi cobrado: este cartão não passou.',
      cardRefusalReason: 'AMOUNT',
    });
    expect(provider.createCardCharge).not.toHaveBeenCalled();
  });

  it('toda frase que um `declined` pode levar cabe no limite de 50 caracteres', async () => {
    // A frase do 402 aparece no bloco da recusa da loja depois do titulo, e o
    // conjunto tem de caber em duas linhas a 360 px (regra do dono de
    // 03/10/2026). A reserva do reenvio entra aqui tambem.
    const { send } = harness();
    await send();
    const reenvio = (await send()) as { customerMessage: string };
    expect(reenvio.customerMessage.length).toBeLessThanOrEqual(50);
  });
});

describe('cardRefusalReasonOf — o motivo lido do marcador (R4)', () => {
  it('o enum e FECHADO: as familias da criacao e mais a recusa do emissor', () => {
    expect([...CARD_REFUSAL_REASONS].sort()).toEqual(
      [
        'AMOUNT',
        'CARD_DATA',
        'CARD_TOKEN',
        'GENERIC',
        'INSTALLMENTS',
        'ISSUER_DECLINED',
        'PAYER_DOCUMENT',
        'PAYER_EMAIL',
      ].sort(),
    );
    expect(Object.isFrozen(CARD_REFUSAL_REASONS)).toBe(true);
  });

  it.each([
    // Os marcadores que `recusaComprovadaNaCriacao` grava.
    ['CARD_DECLINED:CREATION_AMOUNT:mp_cause_4037', 'AMOUNT'],
    ['CARD_DECLINED:CREATION_PAYER_DOCUMENT:mp_cause_2067', 'PAYER_DOCUMENT'],
    ['CARD_DECLINED:CREATION_PAYER_EMAIL:mp_cause_4050', 'PAYER_EMAIL'],
    ['CARD_DECLINED:CREATION_CARD_TOKEN:mp_cause_4000', 'CARD_TOKEN'],
    ['CARD_DECLINED:CREATION_CARD_DATA:mp_cause_3029_3030', 'CARD_DATA'],
    ['CARD_DECLINED:CREATION_INSTALLMENTS:mp_cause_4033', 'INSTALLMENTS'],
    ['CARD_DECLINED:CREATION_GENERIC:mp_cause_4037_2067', 'GENERIC'],
    // Familia que esta versao nao conhece: GENERIC, que e verdade para todas.
    ['CARD_DECLINED:CREATION_FUTURA:mp_cause_9999', 'GENERIC'],
    // Nome herdado do prototipo nao vira familia.
    ['CARD_DECLINED:CREATION_constructor:mp_cause_1', 'GENERIC'],
    // Os que `marcadorDeRecusa` grava (o emissor), inclusive o formato antigo
    // so com o balde: todos viram o MESMO motivo, sem abrir o balde.
    [
      'CARD_DECLINED:INSUFFICIENT_FUNDS:cc_rejected_insufficient_amount',
      'ISSUER_DECLINED',
    ],
    ['CARD_DECLINED:ANTIFRAUD:cc_rejected_high_risk', 'ISSUER_DECLINED'],
    ['CARD_DECLINED:GENERIC:sem-detalhe:3ds-recusado', 'ISSUER_DECLINED'],
    ['CARD_DECLINED:GENERIC', 'ISSUER_DECLINED'],
  ] as const)('%s => %s', (marker, reason) => {
    expect(cardRefusalReasonOf(marker)).toBe(reason);
  });

  it.each([
    null,
    undefined,
    '',
    // Os outros FAILED de cartao NAO sao recusa do cartao: a conta da loja
    // ou o meio de pagamento e que falharam.
    'MP_ACCOUNT_MISMATCH_2034',
    'MP_PAYMENT_METHOD_UNRESOLVED_2131',
    'PAGSEGURO_AMOUNT_MISMATCH:10!=20',
    'card_declined:GENERIC',
    ' CARD_DECLINED:GENERIC',
  ])('%p nao e recusa de cartao', (marker) => {
    expect(cardRefusalReasonOf(marker)).toBeNull();
  });
});

describe('recusaComprovadaNaCriacao — a tabela fechada', () => {
  it('nao rouba os dois caminhos tipados que ja existem (2034 e 2131)', () => {
    expect(recusaComprovadaNaCriacao(new PaymentAccountMismatchError())).toBe(
      null,
    );
    expect(recusaComprovadaNaCriacao(new PaymentMethodUnresolvedError())).toBe(
      null,
    );
    expect(recusaComprovadaNaCriacao(erroDoProvedor(['2034']))).toBe(null);
    expect(recusaComprovadaNaCriacao(erroDoProvedor(['2131']))).toBe(null);
  });

  it('nao aceita nome herdado do prototipo como causa', () => {
    expect(recusaComprovadaNaCriacao(erroDoProvedor(['constructor']))).toBe(
      null,
    );
    expect(recusaComprovadaNaCriacao(erroDoProvedor(['__proto__']))).toBe(null);
  });

  it('o marcador carrega so a familia e os codigos', () => {
    expect(recusaComprovadaNaCriacao(erroDoProvedor(['4037']))).toEqual({
      reason: 'AMOUNT',
      causes: ['4037'],
      marker: 'CARD_DECLINED:CREATION_AMOUNT:mp_cause_4037',
      customerMessage: expect.stringMatching(/^Nada foi cobrado/) as unknown,
    });
  });
});
