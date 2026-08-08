/**
 * Recalcula esperado/diferença de caixas FECHADOS a partir dos vínculos atuais
 * (abertura + dinheiro recebido + entradas − saídas − sangrias). Corrige drift
 * herdado de seed/vínculos retroativos. Idempotente.
 *
 * ESTE SCRIPT REESCREVE CONFERÊNCIA DE DINHEIRO. `expectedCashCents` e
 * `differenceCents` são o número que alguém conferiu na gaveta no fechamento —
 * a mesma classe de dado que motivou o gate em `cashMovement`. A versão
 * anterior fazia `findMany({ where: { status: 'CLOSED' } })` e escrevia em TODO
 * caixa fechado do banco, sem gate de host, sem alvo e sem dry-run: apontado
 * para produção, um `tsx prisma/recompute-closed-registers.ts` reescrevia a
 * diferença auditada de fechamento de todos os restaurantes. Pior, `main()`
 * rodava na IMPORTAÇÃO — não havia `require.main`, então até um teste que
 * importasse o arquivo disparava a escrita.
 *
 *   # ver o que mudaria (não escreve nada)
 *   pnpm --dir services/api exec tsx prisma/recompute-closed-registers.ts --tenant=demo --branch=matriz
 *   # aplicar
 *   pnpm --dir services/api exec tsx prisma/recompute-closed-registers.ts --tenant=demo --branch=matriz --execute
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  DestructiveScriptGateError,
  type DestructiveScriptPlan,
  describeDestructivePlan,
  resolveDestructiveScriptPlan,
} from '../src/database/reset-target-gate';

const SCRIPT_NAME = 'recompute-closed-registers';

type MovementLike = { type: string; amountCents: number };
type PaymentLike = { method: string; amountCents: number };
type RegisterLike = {
  id: string;
  name: string;
  openingAmountCents: number;
  closingAmountCents: number;
  expectedCashCents: number | null;
  differenceCents: number | null;
  movements: MovementLike[];
  paymentRecords: PaymentLike[];
};

export async function recomputeClosedRegisters(
  prisma: PrismaClient,
  plan: DestructiveScriptPlan,
) {
  const tenant = await prisma.tenant.findFirst({
    where: { slug: plan.tenantSlug },
    select: { id: true },
  });
  if (!tenant) {
    throw new DestructiveScriptGateError(
      `Tenant "${plan.tenantSlug}" nao existe neste banco — nada foi tocado.`,
    );
  }
  const tenantId = tenant.id;

  const branch = await prisma.branch.findFirst({
    where: { tenantId, slug: plan.branchSlug },
    select: { id: true },
  });
  if (!branch) {
    throw new DestructiveScriptGateError(
      `Filial "${plan.branchSlug}" nao existe no tenant "${plan.tenantSlug}" — nada foi tocado.`,
    );
  }
  const branchId = branch.id;

  const registers = (await prisma.cashRegister.findMany({
    where: { tenantId, branchId, status: 'CLOSED' },
    include: { movements: true, paymentRecords: true },
  })) as unknown as RegisterLike[];

  const drift = registers.flatMap((register) => {
    const cash = register.paymentRecords
      .filter((payment) => payment.method === 'CASH')
      .reduce((total, payment) => total + payment.amountCents, 0);
    const sum = (type: string) =>
      register.movements
        .filter((movement) => movement.type === type)
        .reduce((total, movement) => total + movement.amountCents, 0);

    const expected =
      register.openingAmountCents +
      cash +
      sum('IN') -
      sum('OUT') -
      sum('WITHDRAWAL');
    const difference = register.closingAmountCents - expected;

    if (
      register.expectedCashCents === expected &&
      register.differenceCents === difference
    ) {
      return [];
    }
    return [{ register, expected, difference }];
  });

  for (const { register, expected, difference } of drift) {
    console.log(
      `  ${register.name} ${register.id.slice(0, 8)}: esperado ` +
        `${register.expectedCashCents} -> ${expected}, dif ` +
        `${register.differenceCents} -> ${difference}`,
    );
  }

  if (!plan.execute) {
    console.log(
      `[${SCRIPT_NAME}] DRY-RUN: ${registers.length} caixas fechados, ` +
        `${drift.length} divergente(s), NADA escrito. Repita com --execute para aplicar.`,
    );
    return {
      executed: false,
      registers: registers.length,
      drifted: drift.length,
      fixed: 0,
    };
  }

  for (const { register, expected, difference } of drift) {
    // `updateMany` e nao `update`: por chave primaria o `where` nao aceita
    // tenant, e uma reescrita de conferencia de caixa sem escopo no filtro e
    // exatamente o defeito que este arquivo tinha.
    await prisma.cashRegister.updateMany({
      where: { tenantId, branchId, id: register.id },
      data: { expectedCashCents: expected, differenceCents: difference },
    });
  }

  console.log(
    `OK: ${registers.length} caixas fechados, ${drift.length} recalculado(s).`,
  );

  return {
    executed: true,
    registers: registers.length,
    drifted: drift.length,
    fixed: drift.length,
  };
}

async function main() {
  const plan = resolveDestructiveScriptPlan({
    scriptName: SCRIPT_NAME,
    databaseUrl: process.env.DATABASE_URL,
    argv: process.argv.slice(2),
  });
  console.log(describeDestructivePlan(plan));

  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
  });
  try {
    await recomputeClosedRegisters(prisma, plan);
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    console.error(
      error instanceof DestructiveScriptGateError ? error.message : error,
    );
    process.exitCode = 1;
  });
}
