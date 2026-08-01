import { BadRequestException, Injectable } from '@nestjs/common';
import { IntegrationEntityType } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import {
  diagnoseMenuAgainstStock,
  type MenuStockDiagnosis,
} from './menu-stock-diagnosis';

/**
 * Junta cardapio, ficha tecnica, estoque e publicacao em canal numa leitura so.
 *
 * A classificacao vive num modulo puro (`menu-stock-diagnosis`); aqui fica
 * apenas o que precisa do banco. A divisao existe porque o que erra caro e a
 * classificacao — dizer que um produto tem lastro quando nao tem — e isso
 * precisa ser testavel sem banco.
 */
@Injectable()
export class MenuStockService {
  constructor(private readonly prisma: PrismaService) {}

  async diagnose(user: JwtPayload): Promise<MenuStockDiagnosis> {
    const branchId = this.requireBranch(user);
    const scope = { tenantId: user.tenantId, branchId };

    const [products, ingredients, mappings] = await Promise.all([
      this.prisma.product.findMany({
        // Inativo fica FORA: produto arquivado nao vende, e listar todos eles
        // afogaria o diagnostico em ruido de cardapio antigo.
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          isActive: true,
        },
        select: {
          id: true,
          name: true,
          isActive: true,
          isAvailable: true,
          recipe: {
            select: {
              items: { select: { ingredientId: true, quantity: true } },
            },
          },
        },
      }),
      this.prisma.ingredient.findMany({
        where: { tenantId: scope.tenantId, branchId: scope.branchId },
        select: {
          id: true,
          name: true,
          unit: true,
          currentStock: true,
          minimumStock: true,
        },
      }),
      // Publicacao = vinculo ativo de PRODUTO com um canal. O nome do provedor
      // vem da conexao, nao do vinculo: e ele que o operador reconhece.
      this.prisma.integrationMapping.findMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          externalEntityType: IntegrationEntityType.PRODUCT,
          localEntityType: 'Product',
          archivedAt: null,
        },
        select: {
          localEntityId: true,
          connection: { select: { provider: true } },
        },
      }),
    ]);

    return diagnoseMenuAgainstStock({
      products: products.map((product) => ({
        id: product.id,
        name: product.name,
        isActive: product.isActive,
        isAvailable: product.isAvailable,
        recipe: product.recipe
          ? {
              items: product.recipe.items.map((item) => ({
                ingredientId: item.ingredientId,
                // Decimal do Prisma nao compara com numero: `Decimal(0) <= 0`
                // e um metodo, nao um operador. Converter aqui mantem o modulo
                // puro livre de Prisma.
                quantity: Number(item.quantity),
              })),
            }
          : null,
      })),
      ingredients: ingredients.map((ingredient) => ({
        id: ingredient.id,
        name: ingredient.name,
        unit: ingredient.unit,
        currentStock: Number(ingredient.currentStock),
        minimumStock: Number(ingredient.minimumStock),
      })),
      publications: mappings.map((mapping) => ({
        localProductId: mapping.localEntityId,
        channel: mapping.connection.provider,
      })),
    });
  }

  private requireBranch(user: JwtPayload) {
    if (!user.branchId) {
      throw new BadRequestException('Usuario sem filial ativa.');
    }
    return user.branchId;
  }
}
