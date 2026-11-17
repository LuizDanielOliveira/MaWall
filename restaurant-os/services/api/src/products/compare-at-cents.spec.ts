import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { compareAtCentsToStore } from './products.service';

/**
 * PRECO DE ANTES (Loja publica 2.0, 17/11/2026): o que o cadastro aceita.
 * Inteiro nao negativo no DTO; no servico, vazio/zero limpa e o valor so e
 * gravado MAIOR que o preco de venda.
 */
describe('compareAtCentsToStore', () => {
  it('ausente nao muda nada', () => {
    expect(compareAtCentsToStore(undefined, 4_990)).toBeUndefined();
  });

  it('null e zero limpam', () => {
    expect(compareAtCentsToStore(null, 4_990)).toBeNull();
    expect(compareAtCentsToStore(0, 4_990)).toBeNull();
  });

  it('maior que o preco grava', () => {
    expect(compareAtCentsToStore(5_990, 4_990)).toBe(5_990);
  });

  it('igual ou menor que o preco e recusado com mensagem para o dono', () => {
    expect(() => compareAtCentsToStore(4_990, 4_990)).toThrow(
      BadRequestException,
    );
    expect(() => compareAtCentsToStore(3_000, 4_990)).toThrow(
      'O preço de antes precisa ser maior que o preço de venda.',
    );
  });
});

describe('DTOs de produto: compareAtCents', () => {
  const base = { name: 'Calabresa', priceCents: 4_990 };

  it('aceita inteiro nao negativo, null e ausente', async () => {
    for (const compareAtCents of [5_990, 0, null, undefined]) {
      const create = plainToInstance(CreateProductDto, {
        ...base,
        compareAtCents,
      });
      expect(await validate(create)).toHaveLength(0);
      const update = plainToInstance(UpdateProductDto, { compareAtCents });
      expect(await validate(update)).toHaveLength(0);
    }
  });

  it('recusa negativo, fracao e texto', async () => {
    for (const compareAtCents of [-1, 10.5, '59,90']) {
      const create = plainToInstance(CreateProductDto, {
        ...base,
        compareAtCents,
      });
      expect(await validate(create)).not.toHaveLength(0);
      const update = plainToInstance(UpdateProductDto, { compareAtCents });
      expect(await validate(update)).not.toHaveLength(0);
    }
  });
});
