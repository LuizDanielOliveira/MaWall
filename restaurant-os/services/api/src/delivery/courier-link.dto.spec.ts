import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { MAX_MONEY_INPUT_CENTS } from '@restaurant-os/money-core';
import { CourierDeliveredDeclarationDto } from './courier-link.dto';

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
