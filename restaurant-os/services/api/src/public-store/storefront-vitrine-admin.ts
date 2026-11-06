import { BadRequestException } from '@nestjs/common';
import { normalizeCouponCode } from '../coupons/coupon-rules';
import type { PrismaService } from '../database/prisma.service';
import {
  storefrontEmojiProblem,
  vitrineArtProblem,
  vitrineTargetProblem,
} from './storefront-vitrine';

/**
 * O QUE BANNERS E STORIES TEM EM COMUM NO CADASTRO (Loja App v5, §2.3/§2.4):
 * a arte (imagem OU gradiente+emoji), o destino (tipo casando com referencia,
 * e a referencia EXISTINDO nesta filial) e a janela. Uma funcao para os dois
 * servicos, porque a regra escrita duas vezes diverge na primeira edicao.
 *
 * Toda consulta leva `tenantId` E `branchId` literais: a referencia de um
 * banner e um id que veio do corpo, e um id de produto de OUTRA loja tambem e
 * um uuid — sem o escopo o destaque apontaria para o cardapio do vizinho.
 */
export type VitrineScope = { tenantId: string; branchId: string };

export function assertVitrineArt(input: {
  imageUrl: string | null;
  gradientKey: string | null;
  emoji: string | null;
}): void {
  const problem = vitrineArtProblem(input);
  if (problem) throw new BadRequestException(problem);
}

export function assertVitrineEmoji(emoji: string | null): void {
  if (emoji === null) return;
  const problem = storefrontEmojiProblem(emoji);
  if (problem) throw new BadRequestException(problem);
}

/** Marca de outra filial e recusa legivel, nao erro de chave estrangeira. */
export async function assertVitrineBrand(
  prisma: PrismaService,
  scope: VitrineScope,
  brandId: string | null | undefined,
) {
  if (!brandId) return;
  const brand = await prisma.brand.findFirst({
    where: { tenantId: scope.tenantId, branchId: scope.branchId, id: brandId },
    select: { id: true },
  });
  if (!brand) throw new BadRequestException('Marca nao encontrada');
}

/**
 * PAUSAR NAO EXIGE DESTINO VALIDO (06/11/2026). Destaque que fica FORA do ar
 * e com o mesmo destino e a mesma loja que ja tinha nao abre nada para
 * ninguem: conferir o alvo ai so impedia o dono de tirar do ar um banner
 * quebrado (o painel reenvia o corpo inteiro a cada salvar). Religar, trocar
 * o destino ou trocar a loja confere de novo.
 */
export function keepsSavedTarget(input: {
  finalActive: boolean;
  current: {
    targetKind: string;
    targetRef: string | null;
    brandId: string | null;
  };
  next: {
    targetKind: string;
    targetRef: string | null;
    brandId: string | null;
  };
}): boolean {
  return (
    !input.finalActive &&
    input.next.targetKind === input.current.targetKind &&
    (input.next.targetRef ?? null) === (input.current.targetRef ?? null) &&
    input.next.brandId === input.current.brandId
  );
}

/**
 * O destino, conferido contra o BANCO: produto ativo da filial, categoria
 * ativa da filial, cupom desta filial (pelo CODIGO normalizado — e o que o
 * cliente vai ver aplicado) ou uma das duas telas. Devolve a referencia como
 * ela deve ser GRAVADA (cupom normalizado, tela em minusculas).
 *
 * O ALVO PRECISA APARECER NA VITRINE DA LOJA DO DESTAQUE (06/11/2026), pela
 * mesma regra do `PublicMenuService`. Sem marca, o destaque e da loja
 * principal: categoria que nao foi tirada dela (`mainStoreHidden: false`) ou
 * produto sem categoria. Com marca, categoria ligada a ela. Nos dois casos a
 * categoria precisa estar ATIVA (a vitrine nao lista categoria desligada, e o
 * produto dela some junto) e, como destino, ter produto ativo (secao vazia nao
 * aparece). Ate aqui `brandId` nulo nao recortava nada, e a Caserita ficou com
 * dois banners da principal apontando para o que so a Sabor vende: no celular,
 * cartao sem acao ao toque.
 */
export async function resolveVitrineTarget(
  prisma: PrismaService,
  scope: VitrineScope,
  input: {
    targetKind: string;
    targetRef: string | null;
    allowed: readonly string[];
    /** Com marca, o destino precisa estar na loja dela: clicar nao pode dar em nada. */
    brandId?: string | null;
  },
): Promise<string | null> {
  const problem = vitrineTargetProblem(input);
  if (problem) throw new BadRequestException(problem);

  const ref = input.targetRef?.trim() ?? '';
  switch (input.targetKind) {
    case 'PRODUCT': {
      const product = await prisma.product.findFirst({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          id: ref,
          isActive: true,
          ...(input.brandId
            ? {
                category: {
                  isActive: true,
                  brands: { some: { brandId: input.brandId } },
                },
              }
            : {
                OR: [
                  { categoryId: null },
                  { category: { isActive: true, mainStoreHidden: false } },
                ],
              }),
        },
        select: { id: true },
      });
      if (!product) {
        throw new BadRequestException(
          input.brandId
            ? 'O destaque aponta para um produto que nao esta nesta marca ou esta inativo'
            : 'O destaque aponta para um produto que nao esta na loja principal ou esta inativo',
        );
      }
      return product.id;
    }
    case 'CATEGORY': {
      const category = await prisma.category.findFirst({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          id: ref,
          isActive: true,
          ...(input.brandId
            ? { brands: { some: { brandId: input.brandId } } }
            : { mainStoreHidden: false }),
          products: { some: { isActive: true } },
        },
        select: { id: true },
      });
      if (!category) {
        throw new BadRequestException(
          input.brandId
            ? 'O destaque aponta para uma categoria que nao esta nesta marca, inativa ou vazia'
            : 'O destaque aponta para uma categoria que nao esta na loja principal, inativa ou vazia',
        );
      }
      return category.id;
    }
    case 'COUPON': {
      const code = normalizeCouponCode(ref);
      const coupon = await prisma.coupon.findFirst({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          code,
          // Cupom sem marca vale em todas; o de uma marca, so nela.
          OR: [{ brandId: null }, { brandId: input.brandId ?? null }],
        },
        select: { code: true },
      });
      if (!coupon) {
        throw new BadRequestException(
          'O destaque aponta para um cupom que nao existe ou nao vale nesta loja',
        );
      }
      return coupon.code;
    }
    case 'SCREEN':
      return ref.toLowerCase();
    default:
      // BUILDER e NONE: `vitrineTargetProblem` ja garantiu referencia vazia.
      return null;
  }
}

/**
 * A janela como `Date`, na ordem certa. `null` limpa; texto que o `Date` nao
 * representa e 400 com o nome do campo (o `@IsISO8601` ja recusou o grosso).
 */
export function parseVitrineWindow(input: {
  startsAt: string | null | undefined;
  endsAt: string | null | undefined;
  currentStartsAt: Date | null;
  currentEndsAt: Date | null;
}): { startsAt: Date | null; endsAt: Date | null } {
  const startsAt =
    input.startsAt === undefined
      ? input.currentStartsAt
      : parseInstant(input.startsAt, 'inicio');
  const endsAt =
    input.endsAt === undefined
      ? input.currentEndsAt
      : parseInstant(input.endsAt, 'fim');
  // Espelho do CHECK `endsAt > startsAt`: janela invertida e um destaque que
  // nunca aparece, criado sem ninguem perceber.
  if (startsAt && endsAt && startsAt.getTime() >= endsAt.getTime()) {
    throw new BadRequestException(
      'A data de fim do destaque precisa ser depois da data de inicio',
    );
  }
  return { startsAt, endsAt };
}

function parseInstant(
  value: string | null,
  field: 'inicio' | 'fim',
): Date | null {
  if (value === null) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new BadRequestException(`Data de ${field} do destaque invalida.`);
  }
  return parsed;
}

/** `null` limpa; `""` tambem; ausente fica `undefined` para "nao mexe". */
export function normalizeVitrineText(
  value: string | null | undefined,
): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}
