/**
 * Reseta a base operacional preservando estrutura essencial:
 * tenant, filial, usuarios, cargos/permissoes, mapas, areas, objetos do mapa e mesas.
 *
 * Uso:
 *   pnpm --dir services/api exec tsx prisma/reset-operational-data.ts
 *
 * Seguranca:
 *   Por padrao, roda apenas contra banco local. Para banco remoto, exige:
 *   ALLOW_REMOTE_RESET=RESET_OPERATIONAL_DATA
 */
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, TableStatus } from '@prisma/client';

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error('DATABASE_URL nao configurado.');
}

assertSafeDatabase(databaseUrl);

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: databaseUrl }),
});

async function main() {
  console.log('Reset operacional iniciado. Mesas e layout serao preservados.');

  await prisma.$transaction(async (tx) => {
    // Dados vivos da operacao e historico operacional.
    await tx.notification.deleteMany();
    await tx.operationalAlert.deleteMany();
    await tx.aiDecisionLog.deleteMany();
    await tx.aiPromptLog.deleteMany();
    await tx.aiForecast.deleteMany();
    await tx.aiRecommendation.deleteMany();
    await tx.aiInsight.deleteMany();

    // O RAZAO FINANCEIRO AGORA E APAGADO POR DECLARACAO, NAO POR CASCATA.
    //
    // Ate a migracao `financial_cascade_restrict`, estas linhas sumiam como
    // efeito colateral silencioso do DELETE em TableSession/CashRegister. As FKs
    // de dinheiro passaram a ser RESTRICT justamente para que isso nao aconteca
    // sem alguem escrever que quer. Um reset de ambiente descartavel quer — e
    // agora precisa dizer, na ordem filho -> pai. Sem este bloco o script
    // inteiro aborta com 23503 no primeiro caixa que ja teve movimento (ou
    // seja, sempre: abrir caixa grava um OPENING).
    await tx.cashWalletEntry.deleteMany();
    await tx.paymentReversal.deleteMany();
    await tx.externalPaymentRecord.deleteMany();
    await tx.paymentCharge.deleteMany();
    await tx.cashMovement.deleteMany();
    await tx.cashMethodReconciliation.deleteMany();
    await tx.billSplitItem.deleteMany();
    await tx.billSplit.deleteMany();
    await tx.billItem.deleteMany();
    await tx.bill.deleteMany();

    await tx.tableSession.deleteMany();
    await tx.tableStatusHistory.deleteMany();

    await tx.cashRegister.deleteMany();
    await tx.shift.deleteMany();

    await tx.reservation.deleteMany();
    await tx.waitlistEntry.deleteMany();
    await tx.customerNote.deleteMany();
    await tx.customer.deleteMany();

    // Estoque, compras, cardapio e ficha tecnica.
    await tx.purchaseOrderItem.deleteMany();
    await tx.purchaseOrder.deleteMany();
    await tx.wasteRecord.deleteMany();
    await tx.stockMovement.deleteMany();
    await tx.recipeItem.deleteMany();
    await tx.recipe.deleteMany();
    await tx.productComponent.deleteMany();
    await tx.menuVersionProduct.deleteMany();
    await tx.menuVersion.deleteMany();
    await tx.productModifierGroup.deleteMany();
    await tx.orderItemModifier.deleteMany();
    await tx.modifier.deleteMany();
    await tx.modifierGroup.deleteMany();
    await tx.product.deleteMany();
    await tx.category.deleteMany();
    await tx.kitchenStation.deleteMany();
    await tx.ingredient.deleteMany();
    await tx.supplier.deleteMany();

    await tx.auditLog.deleteMany();

    await tx.restaurantTable.updateMany({
      data: {
        status: TableStatus.AVAILABLE,
        currentSessionId: null,
      },
    });
  });

  const tables = await prisma.restaurantTable.count();
  const floorObjects = await prisma.floorObject.count();
  console.log(
    `Reset concluido. Mesas preservadas: ${tables}. Objetos do mapa preservados: ${floorObjects}.`,
  );
}

function assertSafeDatabase(url: string) {
  const parsed = new URL(url);
  // O host que vale e o EFETIVO: `pg-connection-string` deixa `?host=`
  // sobrescrever o hostname da URL, entao julgar `parsed.hostname` aprovaria
  // `postgresql://app@localhost/db?host=producao` — que conecta na producao.
  // Mesma armadilha ja fechada em seed-floor-demo.ts.
  const host = (
    parsed.searchParams.get('host') ?? parsed.hostname
  ).toLowerCase();
  const localHosts = new Set(['localhost', '127.0.0.1', '::1', '[::1]', 'postgres']);
  const allowRemote = process.env.ALLOW_REMOTE_RESET === 'RESET_OPERATIONAL_DATA';

  if (!localHosts.has(host) && !allowRemote) {
    throw new Error(
      `Reset bloqueado para banco remoto (${host}). Defina ALLOW_REMOTE_RESET=RESET_OPERATIONAL_DATA se tiver certeza absoluta.`,
    );
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
