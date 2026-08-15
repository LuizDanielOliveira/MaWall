import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateDirectOrderDto } from './create-direct-order.dto';

/**
 * O DTO e a PORTA de `POST /orders/direct`.
 *
 * A validacao roda com `whitelist + forbidNonWhitelisted` (api.bootstrap.ts):
 * campo nao declarado nao e ignorado, e 400. Enquanto `modifiers` nao existia
 * aqui, a venda de balcao de um produto com complemento obrigatorio era um beco
 * sem saida — mandar as escolhas dava 400 do pipe, e omiti-las dava 400 do
 * `resolveModifiers` ("Ponto da carne: escolha 1 opcao."). Estes casos fixam os
 * dois lados: a escolha legitima passa, e o corpo abusivo continua recusado na
 * porta.
 */
const validateBody = (body: unknown) =>
  validate(plainToInstance(CreateDirectOrderDto, body), {
    whitelist: true,
    forbidNonWhitelisted: true,
  });

const counterSale = (items: unknown) => ({ channel: 'COUNTER', items });

describe('CreateDirectOrderDto', () => {
  it('accepts the modifier choices of a counter sale', async () => {
    const errors = await validateBody(
      counterSale([
        {
          productId: 'prod-burger',
          quantity: 2,
          modifiers: [
            { modifierId: 'mod-rare' },
            { modifierId: 'mod-bacon', quantity: 2 },
          ],
        },
      ]),
    );

    expect(errors).toHaveLength(0);
  });

  it('keeps accepting an item with no modifier list at all', async () => {
    const errors = await validateBody(
      counterSale([{ productId: 'prod-water', quantity: 1 }]),
    );

    expect(errors).toHaveLength(0);
  });

  it('rejects a modifier choice without an option id', async () => {
    const errors = await validateBody(
      counterSale([
        { productId: 'prod-burger', quantity: 1, modifiers: [{ quantity: 1 }] },
      ]),
    );

    expect(JSON.stringify(errors)).toContain('modifierId');
  });

  it('rejects abusive quantities per option instead of pricing them', async () => {
    const errors = await validateBody(
      counterSale([
        {
          productId: 'prod-burger',
          quantity: 1,
          modifiers: [{ modifierId: 'mod-bacon', quantity: 40 }],
        },
      ]),
    );

    expect(JSON.stringify(errors)).toContain('quantity');
  });

  it('still refuses undeclared fields inside a modifier choice', async () => {
    const errors = await validateBody(
      counterSale([
        {
          productId: 'prod-burger',
          quantity: 1,
          // O PRECO nunca vem do corpo: `resolveModifiers` le a linha do banco.
          modifiers: [{ modifierId: 'mod-bacon', priceCents: 1 }],
        },
      ]),
    );

    expect(JSON.stringify(errors)).toContain('priceCents');
  });
});
