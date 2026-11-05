import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { StorefrontBrandsService } from './storefront-brands.service';

/**
 * NOME DE MARCA SEM DIFERENCA DE CAIXA — a segunda linha de defesa.
 *
 * `assertNameFree` confere antes de gravar, mas duas abas salvando "Caserita"
 * e "CASERITA" ao mesmo tempo passam as duas pela conferencia, e so o indice
 * unico por `lower("name")` (migracao 20261105121000) segura a segunda. Esse
 * erro chega como `P2002` do Prisma, e o dono precisa ler a MESMA frase da
 * conferencia — nunca "Unique constraint failed on the fields".
 */

const DONO = {
  sub: 'user-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
} as unknown as JwtPayload;

const ATUAL = {
  id: 'marca-1',
  name: 'Caserita',
  logoUrl: null,
  coverUrl: null,
  description: null,
  accentColor: null,
  isActive: true,
  createdAt: new Date('2026-11-05T12:00:00Z'),
};

/** O que o Prisma lanca quando o indice unico do banco recusa a linha. */
function corridaNoBanco() {
  return new Prisma.PrismaClientKnownRequestError(
    'Unique constraint failed on the fields: (`lower(name)`)',
    { code: 'P2002', clientVersion: 'teste' },
  );
}

function montar(
  input: {
    /** Respostas de `brand.findFirst`, na ordem: a conferencia por nome e a leitura da marca. */
    findFirst?: unknown[];
    create?: Error;
    updateMany?: Error;
  } = {},
) {
  const findFirst = jest.fn();
  for (const row of input.findFirst ?? [null]) {
    findFirst.mockResolvedValueOnce(row);
  }
  findFirst.mockResolvedValue(null);
  const prisma = {
    brand: {
      count: jest.fn().mockResolvedValue(0),
      findFirst,
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockRejectedValue(input.create ?? corridaNoBanco()),
      updateMany: jest
        .fn()
        .mockRejectedValue(input.updateMany ?? corridaNoBanco()),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    categoryBrand: {
      createMany: jest.fn().mockResolvedValue({ count: 0 }),
      groupBy: jest.fn().mockResolvedValue([]),
    },
    branchStorefrontSlug: { findMany: jest.fn().mockResolvedValue([]) },
    product: { count: jest.fn().mockResolvedValue(0) },
  };
  const audit = { create: jest.fn().mockResolvedValue(undefined) };
  const storefront = { claimSlug: jest.fn() };
  const service = new StorefrontBrandsService(
    prisma as never,
    audit as never,
    storefront as never,
  );
  return { service, prisma, audit };
}

describe('StorefrontBrandsService — nome repetido que so o banco enxerga', () => {
  it('criar: a corrida no indice vira a frase da conferencia, com 409', async () => {
    const h = montar({ findFirst: [null] });
    const tentativa = h.service.create(DONO, { name: 'CASERITA' });
    await expect(tentativa).rejects.toBeInstanceOf(ConflictException);
    await expect(tentativa).rejects.toThrow(
      'Ja existe uma marca com esse nome',
    );
    // Nada foi gravado, entao nada e auditado.
    expect(h.audit.create).not.toHaveBeenCalled();
  });

  it('renomear: a mesma corrida, a mesma frase', async () => {
    // Primeiro `findFirst` acha a marca; o segundo (a conferencia do nome
    // novo) nao acha ninguem — e o banco recusa mesmo assim.
    const h = montar({ findFirst: [ATUAL, null] });
    const tentativa = h.service.update(DONO, ATUAL.id, {
      name: 'dom vitorio',
    });
    await expect(tentativa).rejects.toBeInstanceOf(ConflictException);
    await expect(tentativa).rejects.toThrow(
      'Ja existe uma marca com esse nome',
    );
    expect(h.audit.create).not.toHaveBeenCalled();
  });

  it('qualquer outro erro de banco passa como esta: nao vira "nome repetido"', async () => {
    const h = montar({ findFirst: [null], create: new Error('conexao caiu') });
    const tentativa = h.service.create(DONO, { name: 'Caserita' });
    await expect(tentativa).rejects.toThrow('conexao caiu');
    await expect(tentativa).rejects.not.toBeInstanceOf(ConflictException);
  });
});
