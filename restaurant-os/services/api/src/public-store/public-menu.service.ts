import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';
import type { ResolvedStore } from './public-store-resolver.service';

export type PublicMenuItem = {
  id: string;
  name: string;
  description: string | null;
  priceCents: number;
  imageUrl: string | null;
  available: boolean;
};

export type PublicMenuCategory = {
  id: string;
  name: string;
  items: PublicMenuItem[];
};

export type PublicMenu = {
  etag: string;
  categories: PublicMenuCategory[];
};

/**
 * O cardápio que o consumidor final vê.
 *
 * DUAS regras estruturais, ambas verificadas pelo gate
 * `check:public-store-isolation`:
 *
 * 1. Toda consulta filtra por `tenantId` E `branchId` explicitamente. Este
 *    módulo não tem catraca de dívida: uma consulta sem escopo aqui é o
 *    cardápio de outro restaurante entregue a um estranho.
 *
 * 2. Nenhum `include`. O guard de runtime do Prisma inspeciona apenas linhas de
 *    TOPO do resultado — um registro trazido por `include` viaja como filho e
 *    passa sem verificação. Lemos cada tabela numa consulta própria e cruzamos
 *    em memória: custa uma ida a mais ao banco e não depende dessa lacuna.
 *
 * A projeção é ALVA (allow-list) e não uma exclusão de campos sensíveis. É a
 * diferença entre uma decisão que continua correta quando alguém adicionar
 * `costCents` ou `recipe` ao `Product` daqui a seis meses, e uma que silenciosa
 * mente passa a vazar margem de lucro.
 */
/**
 * Seção sintética dos produtos sem categoria. Prefixo `__` para nunca colidir
 * com um id real de categoria vindo do banco.
 */
const UNCATEGORIZED = '__sem-categoria';

@Injectable()
export class PublicMenuService {
  constructor(private readonly prisma: PrismaService) {}

  async build(store: ResolvedStore): Promise<PublicMenu> {
    const categories = await this.prisma.category.findMany({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        isActive: true,
      },
      select: { id: true, name: true, sortOrder: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });

    const products = await this.prisma.product.findMany({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        isActive: true,
      },
      select: {
        id: true,
        categoryId: true,
        name: true,
        description: true,
        priceCents: true,
        imageUrl: true,
        isAvailable: true,
      },
      orderBy: [{ name: 'asc' }],
    });

    // Produtos com complemento OBRIGATÓRIO ficam fora do link.
    // `DirectOrderService.create` recusa esse produto por design ("exige
    // complementos, use o compositor completo do pedido"), então exibi-lo aqui
    // seria oferecer algo que o aceite não consegue materializar — o cliente
    // pediria e o gerente descobriria o problema depois.
    const requiredGroups = await this.prisma.productModifierGroup.findMany({
      where: { tenantId: store.tenantId, branchId: store.branchId },
      select: { productId: true, modifierGroupId: true },
    });
    const requiredGroupIds = await this.prisma.modifierGroup.findMany({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        isActive: true,
        isRequired: true,
      },
      select: { id: true },
    });
    const blocked = new Set(
      (() => {
        const required = new Set(requiredGroupIds.map((group) => group.id));
        return requiredGroups
          .filter((link) => required.has(link.modifierGroupId))
          .map((link) => link.productId);
      })(),
    );

    const byCategory = new Map<string, PublicMenuItem[]>();
    for (const product of products) {
      if (blocked.has(product.id)) continue;
      // Produto SEM categoria vai para uma seção final, nunca some. O sistema
      // trata categoria como organização, não como requisito de venda — a tela
      // de Cardápio diz literalmente que esses produtos "podem vender, mas
      // ficam mais difíceis de encontrar". Escondê-los aqui faria o
      // restaurante ver "1 produto visível" no admin e um cardápio vazio no
      // link, sem nenhuma explicação.
      const bucketId = product.categoryId ?? UNCATEGORIZED;
      const bucket = byCategory.get(bucketId) ?? [];
      bucket.push({
        id: product.id,
        name: product.name,
        description: product.description,
        priceCents: product.priceCents,
        imageUrl: product.imageUrl,
        // Esgotado aparece DESABILITADO, não some. Um item que desaparece
        // parece erro do site; um item riscado comunica a verdade da operação.
        available: product.isAvailable,
      });
      byCategory.set(bucketId, bucket);
    }

    const payload: PublicMenuCategory[] = categories
      .map((category) => ({
        id: category.id,
        name: category.name,
        items: byCategory.get(category.id) ?? [],
      }))
      .filter((category) => category.items.length > 0);

    // Os sem categoria entram no FIM, depois das seções organizadas. Quando o
    // restaurante ainda não criou nenhuma categoria, esta vira a única seção e
    // o cardápio funciona mesmo assim.
    const loose = byCategory.get(UNCATEGORIZED) ?? [];
    if (loose.length > 0) {
      payload.push({
        id: UNCATEGORIZED,
        // Sem categoria criada, "Outros" soaria como sobra. Com categorias, o
        // nome distingue sem desvalorizar o item.
        name: payload.length > 0 ? 'Outros' : 'Cardápio',
        items: loose,
      });
    }

    return { etag: etagOf(payload), categories: payload };
  }
}

/**
 * ETag derivado do CONTEÚDO servido, não de `updatedAt`.
 *
 * Marcar um item como esgotado muda o que o cliente pode pedir e precisa
 * invalidar o cache; um carimbo de tempo por tabela não captura isso de forma
 * confiável quando a disponibilidade é alterada por um caminho que não toca o
 * produto. O hash do payload não erra.
 */
export function etagOf(payload: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(payload))
    .digest('base64url')
    .slice(0, 27);
}
