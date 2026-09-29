import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { MAX_MONEY_INPUT_CENTS } from '@restaurant-os/money-core';
import {
  COURIER_COMMAND_MAX_ATTEMPT,
  CourierArrivedDto,
  CourierDeliveredDeclarationDto,
  CourierDeliveryCodeDto,
  CourierDoorPaymentCorrectionDto,
  CourierReturnDto,
} from './courier-link.dto';

/**
 * O CORPO OPCIONAL DO "ENTREGUEI" — a forma de cada campo, pelo mesmo pipe
 * que a API monta em `api.bootstrap.ts` (`whitelist`, `forbidNonWhitelisted`,
 * `transform`).
 *
 * O que estes casos prendem: que o toque SEM corpo continua valendo (a
 * declaracao e ajuda, nao portao), que so as cinco formas de uma porta entram,
 * e que a nota e um inteiro em centavos dentro do teto de todo dinheiro da
 * API. A regra cruzada "nota so em dinheiro" nao mora aqui — e do servico, e
 * `courier-link.service.spec.ts` a prova.
 */
const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});
const metadata = {
  type: 'body' as const,
  metatype: CourierDeliveredDeclarationDto,
  data: '',
};
const validar = (corpo: unknown) => pipe.transform(corpo, metadata);

describe('o corpo do "Entreguei"', () => {
  it('vazio passa: o toque sem declaracao continua sendo a entrega', async () => {
    await expect(validar({})).resolves.toEqual({});
  });

  it('aceita as cinco formas de uma porta, e recusa o que nao se recebe na porta', async () => {
    for (const paymentMethod of [
      'CASH',
      'CREDIT_MACHINE',
      'DEBIT_MACHINE',
      'PIX_EXTERNAL',
      'VOUCHER',
    ]) {
      await expect(validar({ paymentMethod })).resolves.toMatchObject({
        paymentMethod,
      });
    }
    // Cortesia e "pendente" nao sao coisa que o cliente estende; o dinheiro do
    // marketplace nunca passa pela mao do motoboy; e texto livre nao e forma.
    for (const paymentMethod of ['COURTESY', 'PENDING', 'cartao', 'CASH ']) {
      await expect(validar({ paymentMethod })).rejects.toBeInstanceOf(
        BadRequestException,
      );
    }
  });

  it('a nota e um inteiro em centavos, de 1 ao teto de dinheiro da API', async () => {
    await expect(
      validar({ paymentMethod: 'CASH', tenderedCents: 1 }),
    ).resolves.toMatchObject({ tenderedCents: 1 });
    await expect(
      validar({ paymentMethod: 'CASH', tenderedCents: MAX_MONEY_INPUT_CENTS }),
    ).resolves.toMatchObject({ tenderedCents: MAX_MONEY_INPUT_CENTS });
    for (const tenderedCents of [
      0,
      -100,
      MAX_MONEY_INPUT_CENTS + 1,
      10.5,
      // Texto nao vira numero por conta propria: a tela manda numero, e um
      // "100" aqui seria a tela errada falando, nao o motoboy.
      '100',
    ]) {
      await expect(
        validar({ paymentMethod: 'CASH', tenderedCents }),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
    // NULO E NULO: `tenderedCents: null` e "sem nota", nao um numero errado.
    // `@IsOptional` deixa passar, e o servico o le como ausente — nunca zero.
    await expect(
      validar({ paymentMethod: 'CASH', tenderedCents: null }),
    ).resolves.toEqual({ paymentMethod: 'CASH', tenderedCents: null });
  });

  it('campo a mais e 400: o corpo nao e lugar de contrabando', async () => {
    await expect(
      validar({ paymentMethod: 'CASH', settledAt: '2026-09-26T20:00:00Z' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(validar({ code: '482915' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});

/*
 * O ENVELOPE V2 (Entregas V3 3.3): a corrida e a tentativa que o toque quis
 * atingir, nos quatro corpos do portal. Opcionais — o portal antigo manda sem
 * — e, quando vem, com forma estrita: `runId` e o uuid da `DeliveryRun`,
 * `attempt` e o inteiro de `attemptNo`.
 */
const RUN_ID = '0b7f5a52-7c1e-4d7a-9a55-3f2c2f1f9e11';
const com = (metatype: new () => object) => (corpo: unknown) =>
  pipe.transform(corpo, { type: 'body', metatype, data: '' });

describe('a tentativa nos corpos do portal (envelope v2)', () => {
  it('Cheguei, Entreguei e Voltei continuam valendo sem corpo nenhum', async () => {
    await expect(com(CourierArrivedDto)({})).resolves.toEqual({});
    await expect(com(CourierDeliveredDeclarationDto)({})).resolves.toEqual({});
    await expect(com(CourierReturnDto)({})).resolves.toEqual({});
    await expect(
      com(CourierDeliveryCodeDto)({ code: '482915' }),
    ).resolves.toEqual({ code: '482915' });
  });

  it('aceita a corrida e a tentativa em cada comando, e so no Voltei a corrida sozinha', async () => {
    const identidade = { runId: RUN_ID, attempt: 2 };
    await expect(com(CourierArrivedDto)(identidade)).resolves.toEqual(
      identidade,
    );
    await expect(
      com(CourierDeliveredDeclarationDto)({
        ...identidade,
        paymentMethod: 'CASH',
        tenderedCents: 5_000,
      }),
    ).resolves.toEqual({
      ...identidade,
      paymentMethod: 'CASH',
      tenderedCents: 5_000,
    });
    await expect(
      com(CourierDeliveryCodeDto)({ ...identidade, code: '482915' }),
    ).resolves.toEqual({ ...identidade, code: '482915' });
    // A parada legada (sem corrida) diz so o numero, que e zero.
    await expect(com(CourierArrivedDto)({ attempt: 0 })).resolves.toEqual({
      attempt: 0,
    });
    await expect(com(CourierReturnDto)({ runId: RUN_ID })).resolves.toEqual({
      runId: RUN_ID,
    });
    // O "Voltei" e da corrida: tentativa nao e campo dele.
    await expect(
      com(CourierReturnDto)({ runId: RUN_ID, attempt: 1 }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('recusa corrida que nao e uuid e tentativa que nao e inteiro da faixa', async () => {
    for (const corpo of [
      { runId: 'corrida-1', attempt: 1 },
      { runId: 123, attempt: 1 },
      { attempt: -1 },
      { attempt: 1.5 },
      { attempt: '2' },
      { attempt: COURIER_COMMAND_MAX_ATTEMPT + 1 },
    ]) {
      await expect(com(CourierArrivedDto)(corpo)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      await expect(
        com(CourierDeliveryCodeDto)({ ...corpo, code: '482915' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
  });
});

/*
 * O PAGAMENTO DA PORTA NO ENVELOPE V2 (Entregas V3 4.3, PAY09 camada 1): a
 * forma de cada campo. A regra cruzada (soma, dinheiro uma vez, politica da
 * loja, base) e do servico, sob a trava.
 */
const INTENCAO = '0f1e2d3c4b5a69788796a5b4c3d2e1f0';
const BASE = { dueCents: 7_000, state: 'DUE', declarationRevision: null };

describe('o pagamento da porta (envelope v2, 4.3)', () => {
  it('aceita a intencao, a base e o pagamento com partes, e a base com nulos vistos', async () => {
    const corpo = {
      runId: RUN_ID,
      attempt: 1,
      intentId: INTENCAO,
      paymentBasis: BASE,
      payment: {
        outcome: 'RECEIVED',
        parts: [
          { method: 'CASH', amountCents: 3_000, tenderedCents: 5_000 },
          { method: 'DEBIT_MACHINE', amountCents: 4_000 },
        ],
      },
    };
    await expect(com(CourierDeliveredDeclarationDto)(corpo)).resolves.toEqual(
      corpo,
    );
    // "Nada a receber" e "sem declaracao" sao valores vistos: nulo passa.
    const pago = {
      intentId: INTENCAO,
      paymentBasis: {
        dueCents: null,
        state: 'PAID',
        declarationRevision: null,
      },
    };
    await expect(com(CourierDeliveredDeclarationDto)(pago)).resolves.toEqual(
      pago,
    );
    await expect(
      com(CourierDeliveredDeclarationDto)({
        intentId: INTENCAO,
        paymentBasis: BASE,
        payment: { outcome: 'NOT_RECEIVED', reasonCode: 'CUSTOMER_REFUSED' },
      }),
    ).resolves.toMatchObject({ payment: { outcome: 'NOT_RECEIVED' } });
  });

  it('V3-PAY09: PIX_ONLINE, CARD_ONLINE, cortesia e pendente nao sao formas da porta — 400 de validacao', async () => {
    for (const method of [
      'PIX_ONLINE',
      'CARD_ONLINE',
      'COURTESY',
      'PENDING',
      'CHANNEL_PREPAID',
    ]) {
      await expect(
        com(CourierDeliveredDeclarationDto)({
          intentId: INTENCAO,
          paymentBasis: BASE,
          payment: {
            outcome: 'RECEIVED',
            parts: [{ method, amountCents: 7_000 }],
          },
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('recusa a forma torta de cada campo, e campo a mais dentro do pagamento', async () => {
    const pagamento = (payment: unknown) =>
      com(CourierDeliveredDeclarationDto)({
        intentId: INTENCAO,
        paymentBasis: BASE,
        payment,
      });
    for (const payment of [
      { outcome: 'PAGO' },
      { outcome: 'RECEIVED', parts: [{ method: 'CASH', amountCents: 0 }] },
      { outcome: 'RECEIVED', parts: [{ method: 'CASH', amountCents: 70.5 }] },
      { outcome: 'RECEIVED', parts: [{ method: 'CASH', amountCents: '7000' }] },
      {
        outcome: 'RECEIVED',
        parts: [{ method: 'CASH', amountCents: MAX_MONEY_INPUT_CENTS + 1 }],
      },
      {
        outcome: 'RECEIVED',
        parts: [{ method: 'CASH', amountCents: 7_000, tenderedCents: 0 }],
      },
      // Cinco partes: o teto e quatro.
      {
        outcome: 'RECEIVED',
        parts: Array.from({ length: 5 }, () => ({
          method: 'PIX_EXTERNAL',
          amountCents: 1_000,
        })),
      },
      { outcome: 'NOT_RECEIVED', reasonCode: 'SEM_MOTIVO' },
      // A nota livre chega com a ocorrencia (4.5), nao aqui.
      { outcome: 'NOT_RECEIVED', note: 'cliente sumiu' },
      { outcome: 'RECEIVED', settledAt: '2026-09-28T20:00:00Z' },
    ]) {
      await expect(pagamento(payment)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    }
    for (const paymentBasis of [
      { dueCents: -1, state: 'DUE', declarationRevision: null },
      { dueCents: 7_000, state: 'COBRAR', declarationRevision: null },
      { dueCents: 7_000, state: 'DUE', declarationRevision: 0 },
      { dueCents: 7_000, state: 'DUE', declarationRevision: 4 },
      { dueCents: '7000', state: 'DUE', declarationRevision: null },
    ]) {
      await expect(
        com(CourierDeliveredDeclarationDto)({
          intentId: INTENCAO,
          paymentBasis,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
    for (const intentId of ['curta', 'com.ponto.123456', 'x'.repeat(65), 123]) {
      await expect(
        com(CourierDeliveredDeclarationDto)({ intentId, paymentBasis: BASE }),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('a correcao exige o envelope inteiro: intencao, base e pagamento', async () => {
    const corpo = {
      runId: RUN_ID,
      attempt: 1,
      intentId: INTENCAO,
      paymentBasis: { ...BASE, declarationRevision: 1 },
      payment: {
        outcome: 'RECEIVED',
        parts: [{ method: 'DEBIT_MACHINE', amountCents: 7_000 }],
      },
    };
    await expect(com(CourierDoorPaymentCorrectionDto)(corpo)).resolves.toEqual(
      corpo,
    );
    for (const falta of ['intentId', 'paymentBasis', 'payment']) {
      const incompleto: Record<string, unknown> = { ...corpo };
      delete incompleto[falta];
      await expect(
        com(CourierDoorPaymentCorrectionDto)(incompleto),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
  });
});
