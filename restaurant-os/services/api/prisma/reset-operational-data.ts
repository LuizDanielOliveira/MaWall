/**
 * Reseta a base operacional preservando estrutura essencial:
 * tenant, filial, usuarios, cargos/permissoes, mapas, areas, objetos do mapa e mesas.
 *
 * ESTE SCRIPT APAGA DINHEIRO E AUDITORIA. Antes de qualquer DELETE ele precisa
 * saber, sem adivinhar, CONTRA QUAL BANCO e CONTRA QUAL ESCOPO esta rodando —
 * o julgamento inteiro vive em `src/database/reset-target-gate.ts`, coberto por
 * teste de unidade:
 *
 *   - o banco tem de ser local; host remoto exige
 *     ALLOW_REMOTE_RESET=RESET_OPERATIONAL_DATA **e** `--confirm-db=<banco>`;
 *   - o alvo e explicito: `--tenant=<slug> --branch=<slug>`. A versao anterior
 *     chamava `deleteMany()` SEM `where` em cashMovement, auditLog e no razao
 *     financeiro inteiro: num banco com mais de um tenant isso apagava o caixa
 *     e a auditoria de TODO MUNDO, e o log dizia apenas "Reset concluido";
 *   - zerar o banco inteiro continua possivel para ambiente descartavel, mas
 *     exige a flag adicional `--whole-environment`, e nesse caso o escopo e
 *     AFIRMADO em caixa alta na primeira linha do log;
 *   - o padrao e DRY-RUN. Nenhum DELETE roda sem `--execute`.
 *
 *   # ver o que aconteceria (nao escreve nada)
 *   pnpm --dir services/api exec tsx prisma/reset-operational-data.ts --tenant=demo --branch=matriz
 *   # executar de verdade
 *   pnpm --dir services/api exec tsx prisma/reset-operational-data.ts --tenant=demo --branch=matriz --execute
 *   # zerar um banco descartavel inteiro
 *   pnpm --dir services/api exec tsx prisma/reset-operational-data.ts --whole-environment --execute
 */
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, TableStatus } from '@prisma/client';
import {
  DestructiveScriptGateError,
  type DestructiveScriptPlan,
  describeDestructivePlan,
  resolveDestructiveScriptPlan,
} from '../src/database/reset-target-gate';

const SCRIPT_NAME = 'reset-operational-data';

/**
 * Como cada tabela se prende ao escopo.
 *
 *   - `branch`: tem `tenantId` e `branchId` proprios (quase todas);
 *   - `viaSplit` / `viaPurchaseOrder` / `viaParentProduct` / `viaMenuVersion`:
 *     tabelas de ligacao SEM colunas de escopo (classe `inherited` do contrato
 *     de isolamento). Elas herdam o tenant pela relacao, e e por ela que sao
 *     escopadas — nunca por `deleteMany()` seco.
 */
type ScopeStrategy =
  | 'branch'
  | 'viaSplit'
  | 'viaPurchaseOrder'
  | 'viaParentProduct'
  | 'viaMenuVersion';

type ResetStep = { model: string; scope: ScopeStrategy };

/**
 * Ordem filho -> pai, preservada da versao anterior.
 *
 * O RAZAO FINANCEIRO E APAGADO POR DECLARACAO, NAO POR CASCATA. Ate a migracao
 * `financial_cascade_restrict`, estas linhas sumiam como efeito colateral
 * silencioso do DELETE em TableSession/CashRegister. As FKs de dinheiro
 * passaram a ser RESTRICT justamente para que isso nao aconteca sem alguem
 * escrever que quer. Um reset de ambiente descartavel quer — e precisa dizer.
 */
const RESET_STEPS: readonly ResetStep[] = [
  // Dados vivos da operacao e historico operacional.
  { model: 'notification', scope: 'branch' },
  { model: 'operationalAlert', scope: 'branch' },
  { model: 'aiDecisionLog', scope: 'branch' },
  { model: 'aiPromptLog', scope: 'branch' },
  { model: 'aiForecast', scope: 'branch' },
  { model: 'aiRecommendation', scope: 'branch' },
  { model: 'aiInsight', scope: 'branch' },

  // Razao financeiro.
  { model: 'cashWalletEntry', scope: 'branch' },
  { model: 'paymentReversal', scope: 'branch' },
  { model: 'externalPaymentRecord', scope: 'branch' },
  { model: 'paymentCharge', scope: 'branch' },
  { model: 'cashMovement', scope: 'branch' },
  { model: 'cashMethodReconciliation', scope: 'branch' },
  { model: 'billSplitItem', scope: 'viaSplit' },
  { model: 'billSplit', scope: 'branch' },
  { model: 'billItem', scope: 'branch' },
  { model: 'bill', scope: 'branch' },

  { model: 'tableSession', scope: 'branch' },
  { model: 'tableStatusHistory', scope: 'branch' },

  { model: 'cashRegister', scope: 'branch' },
  { model: 'shift', scope: 'branch' },

  { model: 'reservation', scope: 'branch' },
  { model: 'waitlistEntry', scope: 'branch' },
  { model: 'customerNote', scope: 'branch' },
  { model: 'customer', scope: 'branch' },

  // Estoque, compras, cardapio e ficha tecnica.
  { model: 'purchaseOrderItem', scope: 'viaPurchaseOrder' },
  { model: 'purchaseOrder', scope: 'branch' },
  { model: 'wasteRecord', scope: 'branch' },
  { model: 'stockMovement', scope: 'branch' },
  { model: 'recipeItem', scope: 'branch' },
  { model: 'recipe', scope: 'branch' },
  { model: 'productComponent', scope: 'viaParentProduct' },
  { model: 'menuVersionProduct', scope: 'viaMenuVersion' },
  { model: 'menuVersion', scope: 'branch' },
  { model: 'productModifierGroup', scope: 'branch' },
  { model: 'orderItemModifier', scope: 'branch' },
  { model: 'modifier', scope: 'branch' },
  { model: 'modifierGroup', scope: 'branch' },
  { model: 'product', scope: 'branch' },
  { model: 'category', scope: 'branch' },
  { model: 'kitchenStation', scope: 'branch' },
  { model: 'ingredient', scope: 'branch' },
  { model: 'supplier', scope: 'branch' },

  // `AuditLog` e `branchOptional`: linhas do TENANT sem filial nao pertencem a
  // esta filial e por isso sobrevivem a um reset escopado. Some so quem tem
  // `branchId` igual ao alvo — ou tudo, no escopo de ambiente inteiro.
  { model: 'auditLog', scope: 'branch' },
];

/** O contrato minimo que este script usa de um client Prisma. */
type ResetDelegate = {
  count(args: { where: Record<string, unknown> }): Promise<number>;
  deleteMany(args: { where: Record<string, unknown> }): Promise<{
    count: number;
  }>;
};

type ResetScope = { tenantId: string; branchId: string } | null;

export type ResetOperationalReport = {
  scope: 'tenant-branch' | 'whole-environment';
  executed: boolean;
  /** Linhas contadas por tabela ANTES de qualquer escrita. */
  previewed: Record<string, number>;
  previewedTotal: number;
  deletedTotal: number;
  tablesPreserved: number;
  floorObjectsPreserved: number;
};

function delegateOf(client: unknown, model: string): ResetDelegate {
  const found = (client as Record<string, unknown>)[model];
  if (!found) {
    throw new Error(
      `Delegate Prisma ausente: ${model}. O passo do reset saiu do schema?`,
    );
  }
  return found as ResetDelegate;
}

/** O `where` de um passo. Ambiente inteiro nao filtra; qualquer outro filtra. */
function whereFor(step: ResetStep, scope: ResetScope): Record<string, unknown> {
  if (!scope) return {};
  const { tenantId, branchId } = scope;
  switch (step.scope) {
    case 'branch':
      return { tenantId, branchId };
    case 'viaSplit':
      return { split: { tenantId, branchId } };
    case 'viaPurchaseOrder':
      return { purchaseOrder: { tenantId, branchId } };
    case 'viaParentProduct':
      return { parentProduct: { tenantId, branchId } };
    case 'viaMenuVersion':
      return { menuVersion: { tenantId, branchId } };
  }
}

/**
 * O reset propriamente dito, isolado do `main()` para poder ser provado com um
 * client falso que conta chamadas destrutivas. A prova que interessa: sem
 * `--execute`, ZERO `deleteMany` e ZERO `updateMany`.
 */
export async function resetOperationalData(
  prisma: unknown,
  plan: DestructiveScriptPlan,
): Promise<ResetOperationalReport> {
  const scope = await resolveScope(prisma, plan);

  // Contagem ANTES de decidir escrever: no dry-run ela e o relatorio, e na
  // execucao ela e o numero que o operador confere contra o que sumiu.
  const previewed: Record<string, number> = {};
  let previewedTotal = 0;
  for (const step of RESET_STEPS) {
    const rows = await delegateOf(prisma, step.model).count({
      where: whereFor(step, scope),
    });
    previewed[step.model] = rows;
    previewedTotal += rows;
  }

  const tableWhere = scope
    ? { tenantId: scope.tenantId, branchId: scope.branchId }
    : {};
  const tablesPreserved = await delegateOf(prisma, 'restaurantTable').count({
    where: tableWhere,
  });
  const floorObjectsPreserved = await delegateOf(prisma, 'floorObject').count({
    where: tableWhere,
  });

  if (!plan.execute) {
    return {
      scope: plan.scope,
      executed: false,
      previewed,
      previewedTotal,
      deletedTotal: 0,
      tablesPreserved,
      floorObjectsPreserved,
    };
  }

  let deletedTotal = 0;
  await (
    prisma as {
      $transaction: (fn: (tx: unknown) => Promise<void>) => Promise<void>;
    }
  ).$transaction(async (tx: unknown) => {
    for (const step of RESET_STEPS) {
      const result = await delegateOf(tx, step.model).deleteMany({
        where: whereFor(step, scope),
      });
      deletedTotal += result?.count ?? 0;
    }

    await (
      delegateOf(tx, 'restaurantTable') as unknown as {
        updateMany(args: {
          where: Record<string, unknown>;
          data: Record<string, unknown>;
        }): Promise<{ count: number }>;
      }
    ).updateMany({
      where: tableWhere,
      data: {
        status: TableStatus.AVAILABLE,
        currentSessionId: null,
      },
    });
  });

  return {
    scope: plan.scope,
    executed: true,
    previewed,
    previewedTotal,
    deletedTotal,
    tablesPreserved,
    floorObjectsPreserved,
  };
}

/**
 * Traduz `--tenant`/`--branch` em ids REAIS. Slug que nao existe aborta antes
 * da contagem: um slug digitado errado nao pode virar `where: undefined`, que o
 * Prisma trataria como "sem filtro" — ou seja, exatamente o defeito original,
 * de volta pela porta dos fundos.
 */
async function resolveScope(
  prisma: unknown,
  plan: DestructiveScriptPlan,
): Promise<ResetScope> {
  if (plan.scope === 'whole-environment') return null;

  const client = prisma as {
    tenant: {
      findFirst(args: unknown): Promise<{ id: string } | null>;
    };
    branch: {
      findFirst(args: unknown): Promise<{ id: string } | null>;
    };
  };

  const tenant = await client.tenant.findFirst({
    where: { slug: plan.tenantSlug },
    select: { id: true },
  });
  if (!tenant) {
    throw new DestructiveScriptGateError(
      `Tenant "${plan.tenantSlug}" nao existe neste banco — nada foi tocado.`,
    );
  }

  const branch = await client.branch.findFirst({
    where: { tenantId: tenant.id, slug: plan.branchSlug },
    select: { id: true },
  });
  if (!branch) {
    throw new DestructiveScriptGateError(
      `Filial "${plan.branchSlug}" nao existe no tenant "${plan.tenantSlug}" — nada foi tocado.`,
    );
  }

  return { tenantId: tenant.id, branchId: branch.id };
}

async function main() {
  // O gate roda ANTES de existir um PrismaClient. Nao ha caminho em que um
  // DELETE preceda a validacao do alvo.
  const plan = resolveDestructiveScriptPlan({
    scriptName: SCRIPT_NAME,
    databaseUrl: process.env.DATABASE_URL,
    argv: process.argv.slice(2),
    allowWholeEnvironment: true,
  });
  console.log(describeDestructivePlan(plan));

  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
  });

  try {
    const report = await resetOperationalData(prisma, plan);
    const nonEmpty = Object.entries(report.previewed).filter(
      ([, rows]) => rows > 0,
    );
    for (const [model, rows] of nonEmpty) {
      console.log(`  ${model}: ${rows}`);
    }

    if (!report.executed) {
      console.log(
        `[${SCRIPT_NAME}] DRY-RUN: ${report.previewedTotal} linha(s) seriam apagadas. ` +
          'Nada foi escrito. Repita com --execute para aplicar.',
      );
      return;
    }

    console.log(
      `[${SCRIPT_NAME}] Reset concluido: ${report.deletedTotal} linha(s) apagadas. ` +
        `Mesas preservadas: ${report.tablesPreserved}. ` +
        `Objetos do mapa preservados: ${report.floorObjectsPreserved}.`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

// Importar este arquivo (em teste, por exemplo) NAO pode disparar o reset.
if (require.main === module) {
  main().catch((error: unknown) => {
    console.error(
      error instanceof DestructiveScriptGateError ? error.message : error,
    );
    process.exitCode = 1;
  });
}
