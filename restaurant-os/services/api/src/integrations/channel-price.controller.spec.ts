import { RequestMethod } from '@nestjs/common';
import { PATH_METADATA, METHOD_METADATA } from '@nestjs/common/constants';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { REQUIRED_PERMISSIONS_KEY } from '../auth/decorators/require-permissions.decorator';
import { REQUIRE_IDEMPOTENCY } from '../domain-events/require-idempotency.decorator';
import { handlerOf } from '../testing/controller-metadata';
import {
  ChannelPriceController,
  SetChannelPriceDto,
} from './channel-price.controller';

/**
 * O que este spec prende:
 *
 * 1. VER os dois precos lado a lado cruza cardapio e integracao, entao exige as
 *    DUAS leituras — mesma regra das pre-visualizacoes de importacao e
 *    publicacao ao lado.
 * 2. DECIDIR e APAGAR preco sao `menu.manage`: e o preco que o cliente do canal
 *    paga, e isso e autoridade de cardapio, nao de configuracao de integracao.
 * 3. As ROTAS sao contrato com a tela da onda 2 — o front vai chamar
 *    exatamente estas.
 * 4. O corpo aceita ZERO e recusa negativo: zero e brinde (decisao valida) e
 *    "voltar ao preco da casa" e o DELETE, nunca o zero.
 */
describe('ChannelPriceController', () => {
  const handler = (method: keyof ChannelPriceController) =>
    handlerOf(ChannelPriceController.prototype, method);

  const permissionFor = (method: keyof ChannelPriceController) =>
    Reflect.getMetadata(REQUIRED_PERMISSIONS_KEY, handler(method)) as
      string[] | undefined;

  it('ver exige as duas leituras porque a resposta cruza os dois mundos', () => {
    expect(permissionFor('list')).toEqual(['product.view', 'settings.view']);
  });

  it.each([['set'], ['clear']] as Array<[keyof ChannelPriceController]>)(
    '%s exige autoridade de CARDAPIO',
    (method) => {
      expect(permissionFor(method)).toEqual(['menu.manage', 'product.view']);
    },
  );

  it('as rotas sao exatamente as do contrato com a tela', () => {
    const route = (method: keyof ChannelPriceController) => ({
      method: Reflect.getMetadata(METHOD_METADATA, handler(method)) as number,
      path: Reflect.getMetadata(PATH_METADATA, handler(method)) as string,
    });

    expect(Reflect.getMetadata(PATH_METADATA, ChannelPriceController)).toBe(
      'channel-prices',
    );
    expect(route('list')).toEqual({
      method: RequestMethod.GET,
      path: 'connections/:publicId',
    });
    // PUT e nao POST: o alvo e `(conexao, produto)`, que e a chave unica da
    // tabela, e repetir com o mesmo corpo produz o mesmo estado.
    expect(route('set')).toEqual({
      method: RequestMethod.PUT,
      path: 'connections/:publicId/products/:productId',
    });
    // DELETE e nao "PUT com zero": ausencia de linha significa "usa o preco da
    // casa" e zero significa "de graca".
    expect(route('clear')).toEqual({
      method: RequestMethod.DELETE,
      path: 'connections/:publicId/products/:productId',
    });
  });

  it('as duas mutacoes carregam recibo de idempotencia com escopo proprio', () => {
    // Vem de `@RequireTransactionalMutations('channel-price')`: sem ele as duas
    // rotas entrariam no inventario de rotas inseguras como LEGACY.
    const scopeOf = (method: keyof ChannelPriceController) =>
      (
        Reflect.getMetadata(REQUIRE_IDEMPOTENCY, handler(method)) as
          { scope: string } | undefined
      )?.scope;

    expect(scopeOf('set')).toBe('channel-price.set');
    expect(scopeOf('clear')).toBe('channel-price.clear');
    expect(scopeOf('list')).toBeUndefined();
  });

  describe('SetChannelPriceDto', () => {
    const validateCents = (priceCents: unknown) =>
      validate(plainToInstance(SetChannelPriceDto, { priceCents }));

    it('aceita ZERO — brinde e uma decisao de preco', async () => {
      await expect(validateCents(0)).resolves.toEqual([]);
    });

    it('aceita um preco em centavos', async () => {
      await expect(validateCents(7_20)).resolves.toEqual([]);
    });

    it.each([[-1], [12.5], ['720'], [null]])('recusa %p', async (value) => {
      await expect(validateCents(value)).resolves.not.toEqual([]);
    });
  });
});
