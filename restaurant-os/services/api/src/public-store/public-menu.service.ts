import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';
import { describeRule } from '../orders/modifier-selection';
import type { ResolvedStore } from './public-store-resolver.service';

export type PublicModifierOption = {
  id: string;
  name: string;
  priceCents: number;
  available: boolean;
};

export type PublicModifierGroup = {
  id: string;
  name: string;
  description: string | null;
  minSelected: number;
  maxSelected: number;
  required: boolean;
  /** A regra em português, vinda do MESMO lugar que a valida. */
  rule: string;
  options: PublicModifierOption[];
};

export type PublicMenuItem = {
  id: string;
  name: string;
  description: string | null;
  priceCents: number;
  imageUrl: string | null;
  available: boolean;
  /**
   * Grupos de complemento. Vazio para produto simples — é o que a tela usa
   * para decidir entre adicionar direto do card e abrir o configurador.
   */
  modifierGroups: PublicModifierGroup[];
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
      /**
       * ORDEM DA VITRINE — curadoria primeiro, alfabeto só como desempate.
       *
       * Até aqui esta linha era `[{ name: 'asc' }]` e a curadoria do
       * restaurante parava na categoria: dava para dizer que "Combos" vem antes
       * de "Bebidas", nunca que o carro-chefe vem antes do refrigerante DENTRO
       * de Combos. Quem escolhe o que aparece primeiro é quem vende.
       *
       * O EMPATE É O CONTRATO DA MIGRAÇÃO. `Product.sortOrder` nasce `0` para
       * todas as linhas (migração `20260810210000_loja_publica_confiavel`). Com
       * a primeira chave empatada em 100% da base, quem decide é a segunda — e
       * ela é o MESMO `name` de antes. Por isso a resposta no dia da migração é
       * idêntica à de antes para toda loja existente, e só muda para quem
       * começar a numerar. Trocar este segundo critério por `createdAt` ou `id`
       * quebraria essa promessa e embaralharia a vitrine de todo mundo na
       * primeira requisição.
       *
       * A consulta é uma só, para a filial inteira. O agrupamento por categoria
       * mais abaixo preserva a ordem de chegada das linhas, então cada seção
       * sai ordenada por (sortOrder, name) sem uma consulta por categoria.
       *
       * `sortOrder` NÃO entra na projeção acima de propósito: ele decide a
       * ordem do array, e o array já carrega essa informação. Um número de
       * posição no payload seria um segundo lugar onde a mesma verdade mora.
       */
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });

    /**
     * COMPLEMENTOS.
     *
     * Antes, produto com grupo obrigatório ficava FORA do link inteiro: o
     * `DirectOrderService` recusava esses produtos em bloco, então exibi-los
     * seria oferecer algo que o aceite não conseguia materializar. O custo
     * disso era invisível — um restaurante que vende hambúrguer com ponto da
     * carne não tinha hambúrguer no cardápio online e nada no admin explicava.
     *
     * Agora o pedido valida e precifica complementos de verdade
     * (`resolveModifiers`), então eles podem aparecer. Três consultas separadas
     * e cruzadas em memória, nunca `include`: o guard de isolamento do Prisma
     * só inspeciona linhas de TOPO, e uma opção trazida como neta de `Product`
     * passaria sem verificação de tenant.
     */
    const links = await this.prisma.productModifierGroup.findMany({
      where: { tenantId: store.tenantId, branchId: store.branchId },
      select: { productId: true, modifierGroupId: true, sortOrder: true },
      orderBy: { sortOrder: 'asc' },
    });
    const groups = await this.prisma.modifierGroup.findMany({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        isActive: true,
      },
      select: {
        id: true,
        name: true,
        description: true,
        minSelected: true,
        maxSelected: true,
        isRequired: true,
        sortOrder: true,
      },
      orderBy: { sortOrder: 'asc' },
    });
    const groupById = new Map(groups.map((group) => [group.id, group]));

    const options = groups.length
      ? await this.prisma.modifier.findMany({
          where: {
            tenantId: store.tenantId,
            branchId: store.branchId,
            modifierGroupId: { in: groups.map((group) => group.id) },
          },
          select: {
            id: true,
            modifierGroupId: true,
            name: true,
            priceCents: true,
            isActive: true,
            sortOrder: true,
          },
          orderBy: { sortOrder: 'asc' },
        })
      : [];

    const optionsByGroup = new Map<string, typeof options>();
    for (const option of options) {
      const bucket = optionsByGroup.get(option.modifierGroupId) ?? [];
      bucket.push(option);
      optionsByGroup.set(option.modifierGroupId, bucket);
    }

    const groupsByProduct = new Map<string, PublicModifierGroup[]>();
    for (const link of links) {
      const group = groupById.get(link.modifierGroupId);
      if (!group) continue;
      const bucket = groupsByProduct.get(link.productId) ?? [];
      bucket.push({
        id: group.id,
        name: group.name,
        description: group.description,
        minSelected: group.minSelected,
        maxSelected: group.maxSelected,
        required: group.isRequired || group.minSelected > 0,
        rule: describeRule({
          minSelected: group.minSelected,
          maxSelected: group.maxSelected,
          isRequired: group.isRequired,
        }),
        options: (optionsByGroup.get(group.id) ?? []).map((option) => ({
          id: option.id,
          name: option.name,
          priceCents: option.priceCents,
          // Opção esgotada aparece DESABILITADA, não some: o cliente precisa
          // entender o cardápio, e um item que desaparece parece erro do site.
          available: option.isActive,
        })),
      });
      groupsByProduct.set(link.productId, bucket);
    }

    const byCategory = new Map<string, PublicMenuItem[]>();
    for (const product of products) {
      const productGroups = groupsByProduct.get(product.id) ?? [];
      /**
       * Grupo OBRIGATÓRIO sem nenhuma opção disponível trava a venda: não há
       * escolha válida possível, e deixar adicionar produziria um pedido que o
       * servidor recusa no envio. O produto continua visível e desabilitado —
       * o motivo interno (qual opção esgotou) fica só no backoffice.
       */
      const unsellable = productGroups.some(
        (group) =>
          group.required && !group.options.some((option) => option.available),
      );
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
        available: product.isAvailable && !unsellable,
        modifierGroups: productGroups,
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
