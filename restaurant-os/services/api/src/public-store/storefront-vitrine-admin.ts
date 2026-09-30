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

/**
 * O destino, conferido contra o BANCO: produto ativo da filial, categoria
 * ativa da filial, cupom desta filial (pelo CODIGO normalizado — e o que o
 * cliente vai ver aplicado) ou uma das duas telas. Devolve a referencia como
 * ela deve ser GRAVADA (cupom normalizado, tela em minusculas).
 */
export async function resolveVitrineTarget(
  prisma: PrismaService,
  scope: VitrineScope,
  input: {
    targetKind: string;
    targetRef: string | null;
    allowed: readonly string[];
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
        },
        select: { id: true },
      });
      if (!product) {
        throw new BadRequestException(
          'O destaque aponta para um produto que nao e desta filial ou esta inativo',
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
        },
        select: { id: true },
      });
      if (!category) {
        throw new BadRequestException(
          'O destaque aponta para uma categoria que nao e desta filial ou esta inativa',
        );
      }
      return category.id;
    }
    case 'COUPON': {
      const code = normalizeCouponCode(ref);
      const coupon = await prisma.coupon.findFirst({
        where: { tenantId: scope.tenantId, branchId: scope.branchId, code },
        select: { code: true },
      });
      if (!coupon) {
        throw new BadRequestException(
          'O destaque aponta para um cupom que nao existe nesta filial',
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
