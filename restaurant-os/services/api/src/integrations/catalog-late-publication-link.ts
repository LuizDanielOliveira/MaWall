import { IntegrationEntityType, Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { productNameKey } from './channel-order-materializer';

/**
 * VINCULO DE UMA PUBLICACAO CONFIRMADA DEPOIS.
 *
 * `CatalogPublicationService.linkPublishedItems` so grava o vinculo
 * produto <-> item do parceiro quando a publicacao fecha DENTRO da propria
 * execucao. Medido em 12/11/2026 na loja de teste: o iFood aceita o
 * `PUT /items` e so reflete a escrita segundos depois, entao a confirmacao
 * chega pela releitura do diario — e o vinculo nunca era gravado.
 *
 * Sem o vinculo, `ChannelAvailabilityService` nao acha o canal do produto:
 * pausar o item ou um complemento pelo cardapio nao gerava PATCH nenhum, e a
 * publicacao seguinte RETIRAVA o complemento pausado do item em vez de pausa-lo.
 *
 * Mesma linha que a publicacao gravaria, com duas diferencas honestas: o cache
 * de foto que ja existir no vinculo e preservado, e foto enviada nesta
 * publicacao nao entra no cache (a proxima publicacao reenvia os bytes — custo
 * pequeno, nunca estado errado).
 */
export async function linkLatePublication(
  prisma: PrismaService,
  input: {
    tenantId: string;
    branchId: string;
    connectionId: string;
    productId: string;
    name: string;
    actorId: string | null;
  },
): Promise<boolean> {
  if (!input.productId || !input.name.trim()) return false;
  return prisma.$transaction(async (tx) => {
    // Mesma cerca de `writeMapping`: a revisao e lida sob FOR UPDATE, porque
    // vinculo gravado com revisao velha e invisivel para quem le.
    const connections = await tx.$queryRaw<
      Array<{ executionRevision: number }>
    >(Prisma.sql`
      SELECT "executionRevision"
      FROM "IntegrationConnection"
      WHERE "id" = ${input.connectionId}
        AND "tenantId" = ${input.tenantId}
        AND "branchId" = ${input.branchId}
      FOR UPDATE
    `);
    const executionRevision = connections[0]?.executionRevision;
    if (executionRevision === undefined) return false;

    const nameKey = productNameKey(input.name);
    const existing = await tx.integrationMapping.findFirst({
      where: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        connectionId: input.connectionId,
        executionRevision,
        localEntityType: 'Product',
        localEntityId: input.productId,
        archivedAt: null,
      },
      select: { id: true, externalId: true, metadata: true },
    });
    const prior =
      existing?.metadata &&
      typeof existing.metadata === 'object' &&
      !Array.isArray(existing.metadata)
        ? existing.metadata
        : {};
    const metadata: Prisma.InputJsonObject = {
      ...prior,
      strategy: 'CATALOG_PUBLICATION',
      publishedAt: new Date().toISOString(),
      ...(existing && existing.externalId !== input.productId
        ? { previousExternalId: existing.externalId }
        : {}),
    };
    if (existing) {
      await tx.integrationMapping.updateMany({
        where: {
          id: existing.id,
          tenantId: input.tenantId,
          branchId: input.branchId,
          connectionId: input.connectionId,
        },
        data: {
          externalEntityType: IntegrationEntityType.PRODUCT,
          externalId: input.productId,
          externalNameKey: nameKey,
          confidence: 1,
          metadata,
        },
      });
      return true;
    }
    await tx.integrationMapping.create({
      data: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        connectionId: input.connectionId,
        executionRevision,
        externalEntityType: IntegrationEntityType.PRODUCT,
        externalId: input.productId,
        externalNameKey: nameKey,
        localEntityType: 'Product',
        localEntityId: input.productId,
        confidence: 1,
        createdBy: input.actorId,
        metadata,
      },
    });
    return true;
  });
}
