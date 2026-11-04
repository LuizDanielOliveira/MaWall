import { PublicMenuService } from './public-menu.service';
import type { ResolvedStore } from './public-store-resolver.service';

/**
 * AS IDAS AO BANCO DO CARDAPIO ANDAM EM PARALELO onde nao ha dependencia.
 *
 * O achado (PERF-013, auditoria de 02/09/2026): `build()` fazia cinco `await`
 * em SEQUENCIA — categorias, produtos, vinculos, grupos, opcoes — apesar de
 * categorias e produtos nao dependerem um do outro, e de vinculos e grupos
 * dependerem apenas da filial. Cada ida a mais no caminho critico e uma
 * latencia de rede somada ao tempo ate o cliente ver comida na tela.
 *
 * O duble abaixo nao mede tempo (seria sorteio): ele anota, no instante em que
 * cada consulta e DISPARADA, quantas consultas ja tinham RESPONDIDO. Em serie,
 * a segunda so parte depois de a primeira responder (1 respondida); em
 * paralelo, ela parte com zero. E deterministico e independe da maquina.
 *
 * PREGUICOSO COMO O `PrismaPromise` DE VERDADE: a consulta so sai no `.then`.
 * Um duble que partia na chamada media a largada errada, e escondia a diferenca
 * que derrubava o processo: `findDefaultStation` e `async`, entao ELA parte na
 * hora, e uma rejeicao sem ninguem aguardando vira `unhandledRejection`.
 */

const STORE: ResolvedStore = {
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  slug: 'loja',
  name: 'Loja',
  logoUrl: null,
  addressLabel: null,
  contactPhone: null,
  coverUrl: null,
  description: null,
  timezone: 'America/Sao_Paulo',
  currency: 'BRL',
  locale: 'pt-BR',
};

type Disparo = { model: string; respondidasAntes: number };

type Falha = { erro: Error; aposMs?: number };

function prismaComLatencia(falhas: Record<string, Falha> = {}) {
  const disparos: Disparo[] = [];
  let respondidas = 0;
  const findMany = (
    model: string,
    rows:
      | unknown[]
      | ((args: { where: Record<string, unknown> }) => unknown[]) = [],
  ) =>
    jest.fn((args: { where: Record<string, unknown> }) => {
      let emVoo: Promise<unknown> | null = null;
      const partir = () => {
        if (emVoo) return emVoo;
        disparos.push({ model, respondidasAntes: respondidas });
        const falha = falhas[model];
        emVoo = new Promise((resolve, reject) => {
          setTimeout(() => {
            respondidas += 1;
            if (falha) reject(falha.erro);
            else resolve(typeof rows === 'function' ? rows(args) : rows);
          }, falha?.aposMs ?? 5);
        });
        return emVoo;
      };
      return {
        then: (ok: never, ko: never) => partir().then(ok, ko),
        catch: (ko: never) => partir().catch(ko),
        finally: (fim: never) => partir().finally(fim),
      };
    });
  const prisma = {
    category: {
      findMany: findMany('category', [
        { id: 'cat-1', name: 'Pizzas', sortOrder: 0, isFeatured: false },
      ]),
    },
    product: {
      // A segunda consulta de produto pergunta quem esta em praca inativa.
      findMany: findMany('product', (args) =>
        args.where.kitchenStation
          ? []
          : [
              {
                id: 'prod-1',
                categoryId: 'cat-1',
                name: 'Marguerita',
                description: null,
                priceCents: 3_000,
                imageUrl: null,
                isAvailable: true,
                preparationTimeMinutes: null,
              },
            ],
      ),
    },
    kitchenStation: {
      findMany: findMany('kitchenStation', [
        { id: 'st-1', name: 'Cozinha', type: 'KITCHEN', sortOrder: 0 },
      ]),
    },
    productModifierGroup: {
      findMany: findMany('productModifierGroup', [
        { productId: 'prod-1', modifierGroupId: 'grp-1', sortOrder: 0 },
      ]),
    },
    modifierGroup: {
      findMany: findMany('modifierGroup', [
        {
          id: 'grp-1',
          name: 'Tamanho',
          description: null,
          minSelected: 1,
          maxSelected: 1,
          isRequired: true,
          sortOrder: 0,
        },
      ]),
    },
    modifier: {
      findMany: findMany('modifier', [
        {
          id: 'opt-1',
          modifierGroupId: 'grp-1',
          name: 'Media',
          priceCents: 1_000,
          isActive: true,
          sortOrder: 0,
        },
      ]),
    },
    orderItem: { groupBy: jest.fn().mockResolvedValue([]) },
    // Loja App v5: a janela do selo "novo" parte junto de categorias e produtos.
    branchSettings: { findFirst: findMany('branchSettings', []) },
  };
  const disparoDe = (model: string) => {
    const disparo = disparos.find((entry) => entry.model === model);
    if (!disparo) throw new Error(`consulta ${model} nunca foi disparada`);
    return disparo;
  };
  return { prisma, disparos, disparoDe };
}

describe('PublicMenuService.build: consultas independentes correm juntas', () => {
  it('categorias e produtos partem antes de qualquer resposta', async () => {
    const { prisma, disparoDe } = prismaComLatencia();
    const service = new PublicMenuService(prisma as never);

    const menu = await service.build(STORE);

    expect(disparoDe('category').respondidasAntes).toBe(0);
    // Em serie, produtos so partiam depois de categorias responder (1).
    expect(disparoDe('product').respondidasAntes).toBe(0);
    expect(menu.categories).toHaveLength(1);
    expect(menu.categories[0]?.items[0]?.priceFromCents).toBe(4_000);
  });

  it('vinculos e grupos partem juntos, logo depois do catalogo', async () => {
    const { prisma, disparoDe } = prismaComLatencia();
    const service = new PublicMenuService(prisma as never);

    await service.build(STORE);

    // Depois de categorias E produtos (2 respondidas), e nao uma apos a
    // outra: em serie, grupos so partiam com vinculos ja respondidos (3).
    expect(disparoDe('productModifierGroup').respondidasAntes).toBe(2);
    expect(disparoDe('modifierGroup').respondidasAntes).toBe(2);
    // As opcoes dependem dos grupos (o `in` da consulta): so elas esperam, e
    // esperam a rodada inteira (2 do catalogo + 5 desta).
    expect(disparoDe('modifier').respondidasAntes).toBe(7);
  });

  it('a praca parte depois do catalogo, sem somar uma rodada ao caminho', async () => {
    const { prisma, disparos, disparoDe } = prismaComLatencia();
    const service = new PublicMenuService(prisma as never);

    const menu = await service.build(STORE);

    // Depois de categorias e produtos, junto de vinculos e grupos.
    expect(disparoDe('kitchenStation').respondidasAntes).toBe(2);
    expect(disparoDe('branchSettings').respondidasAntes).toBe(2);
    expect(
      disparos
        .filter((entry) => entry.model === 'product')
        .map((entry) => entry.respondidasAntes),
    ).toEqual([0, 2]);
    expect(menu.categories[0]?.items[0]?.available).toBe(true);
  });

  /*
   * A CONSULTA NAO PODE FICAR ORFA. A rota e anonima: rejeicao sem handler derruba
   * o processo no Node 22. Aqui ela chega DEPOIS de `build` ja ter desistido, que e
   * exatamente quando sobrava sem ninguem aguardando. O jest-circus falha o teste
   * em `unhandledRejection`, e a espera no fim e o que da tempo de ela acontecer.
   */
  it('banco falhando no meio nao deixa rejeicao sem handler', async () => {
    const { prisma } = prismaComLatencia({
      productModifierGroup: { erro: new Error('vinculos fora do ar') },
      kitchenStation: { erro: new Error('praca fora do ar'), aposMs: 25 },
    });
    const service = new PublicMenuService(prisma as never);

    await expect(service.build(STORE)).rejects.toThrow('vinculos fora do ar');

    await new Promise((resolve) => setTimeout(resolve, 60));
  });

  it('a falha da consulta de praca chega a quem chamou', async () => {
    const { prisma } = prismaComLatencia({
      kitchenStation: { erro: new Error('praca fora do ar') },
    });
    const service = new PublicMenuService(prisma as never);

    await expect(service.build(STORE)).rejects.toThrow('praca fora do ar');
  });

  it('a ordem do payload continua sendo a do banco', async () => {
    const { prisma } = prismaComLatencia();
    const service = new PublicMenuService(prisma as never);

    const menu = await service.build(STORE);

    expect(menu.categories.map((category) => category.id)).toEqual(['cat-1']);
    expect(menu.categories[0]?.items[0]?.modifierGroups[0]?.name).toBe(
      'Tamanho',
    );
  });
});
