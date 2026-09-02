import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CancelOrderDto } from './cancel-order.dto';
import { CancelOrderItemDto } from './cancel-order-item.dto';

/**
 * O MOTIVO DO CANCELAMENTO TEM TETO.
 *
 * `reason` entra em `cancelReason` do pedido e de cada item, em
 * `TableSessionEvent.message`, no payload do evento de dominio e em
 * `StockMovement.reason`. Ate 02/09/2026 o DTO so exigia `@MinLength(3)`: um
 * corpo de megabytes atravessava a porta e era gravado inteiro em quatro
 * tabelas. O teto de 500 fecha o vetor onde ele nasce.
 */
const validateBody = (cls: new () => object, body: unknown) =>
  validate(plainToInstance(cls, body), {
    whitelist: true,
    forbidNonWhitelisted: true,
  });

describe('CancelOrderDto', () => {
  it('aceita um motivo normal', async () => {
    const errors = await validateBody(CancelOrderDto, {
      reason: 'Cliente desistiu antes do preparo',
    });
    expect(errors).toHaveLength(0);
  });

  it('aceita exatamente 500 caracteres', async () => {
    const errors = await validateBody(CancelOrderDto, {
      reason: 'a'.repeat(500),
    });
    expect(errors).toHaveLength(0);
  });

  it('recusa 501 caracteres', async () => {
    const errors = await validateBody(CancelOrderDto, {
      reason: 'a'.repeat(501),
    });
    expect(JSON.stringify(errors)).toContain('maxLength');
  });

  it('continua recusando motivo curto demais', async () => {
    const errors = await validateBody(CancelOrderDto, { reason: 'ok' });
    expect(JSON.stringify(errors)).toContain('minLength');
  });
});

describe('CancelOrderItemDto', () => {
  it('motivo ausente continua valido', async () => {
    const errors = await validateBody(CancelOrderItemDto, {});
    expect(errors).toHaveLength(0);
  });

  it('recusa 501 caracteres', async () => {
    const errors = await validateBody(CancelOrderItemDto, {
      reason: 'a'.repeat(501),
    });
    expect(JSON.stringify(errors)).toContain('maxLength');
  });
});
