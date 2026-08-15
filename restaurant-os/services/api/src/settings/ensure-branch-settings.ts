import type { BranchSettings, Prisma } from '@prisma/client';
import type { PrismaService } from '../database/prisma.service';
import {
  readBranchRegionalization,
  type BranchRegionalization,
} from './branch-regionalization';

type BranchSettingsClient = Pick<
  Prisma.TransactionClient | PrismaService,
  'branch' | 'branchSettings'
>;

/**
 * A UNICA receita de linha nova de BranchSettings do sistema.
 *
 * A regionalizacao vem da filial (MONEY-01: a Branch e a fonte de verdade);
 * nenhum default regional e inventado aqui. Existe como funcao livre, e nao
 * como metodo de `SettingsService`, porque o provisionamento precisa dela
 * DENTRO da transacao atomica que cria o tenant — importar o servico ali
 * arrastaria o modulo inteiro de Settings para o de Tenants.
 */
export function branchSettingsCreateData(
  regionalization: BranchRegionalization,
) {
  return {
    tenantId: regionalization.tenantId,
    branchId: regionalization.branchId,
    timezone: regionalization.timeZone,
    currency: regionalization.currency,
    locale: regionalization.locale,
  };
}

/**
 * Garante a linha operacional da filial no client/transacao recebido.
 *
 * Idempotente por `(tenantId, branchId)`: reprovisionar, retomar um run ou
 * abrir a tela de configuracoes convergem para UMA linha — o `update: {}` do
 * upsert nunca sobrescreve o que o cliente ja ajustou.
 */
export async function ensureBranchSettingsWithin(
  client: BranchSettingsClient,
  scope: { tenantId: string; branchId: string },
): Promise<BranchSettings> {
  const regionalization = await readBranchRegionalization(client, scope);
  return client.branchSettings.upsert({
    where: {
      tenantId_branchId: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
      },
    },
    create: branchSettingsCreateData(regionalization),
    update: {},
  });
}
