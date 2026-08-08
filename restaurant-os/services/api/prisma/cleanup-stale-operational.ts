/**
 * Limpeza operacional pontual: encerra reservas/filas abandonadas (fora da
 * janela operacional) e resolve os alertas vivos correspondentes. Espelha a
 * regra agora embutida no AlertsEngineService. Idempotente.
 *
 * Não apaga linhas, mas MUTA estado operacional — e a versão anterior mutava
 * TODOS os tenants do banco de uma vez, sem gate de host, sem alvo e sem
 * dry-run: rodar isso apontado para produção marcava as reservas confirmadas de
 * todos os restaurantes como NO_SHOW. Passa pelo mesmo gate dos scripts
 * destrutivos.
 *
 *   # ver o que aconteceria (não escreve nada)
 *   pnpm --dir services/api exec tsx prisma/cleanup-stale-operational.ts --tenant=demo --branch=matriz
 *   # executar de verdade
 *   pnpm --dir services/api exec tsx prisma/cleanup-stale-operational.ts --tenant=demo --branch=matriz --execute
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

const SCRIPT_NAME = 'cleanup-stale-operational';
const STALE_MIN = 6 * 60;

export async function cleanupStaleOperational(
  prisma: PrismaClient,
  plan: DestructiveScriptPlan,
  now = Date.now(),
) {
  const cutoff = new Date(now - STALE_MIN * 60_000);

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

  // 1. Reservas CONFIRMED muito atrasadas → NO_SHOW
  const staleReservations = await prisma.reservation.findMany({
    where: {
      tenantId,
      branchId,
      status: 'CONFIRMED',
      startsAt: { lte: cutoff },
    },
    select: { id: true, tenantId: true, branchId: true, startsAt: true },
  });

  // 2. Fila WAITING/CALLED muito antiga → EXPIRED
  const staleWaitlist = await prisma.waitlistEntry.findMany({
    where: {
      tenantId,
      branchId,
      status: { in: ['WAITING', 'CALLED'] },
      createdAt: { lte: cutoff },
    },
    select: { id: true, tenantId: true, branchId: true, createdAt: true },
  });

  const liveAlerts = await prisma.operationalAlert.count({
    where: {
      tenantId,
      branchId,
      status: { in: ['OPEN', 'ACKNOWLEDGED'] },
      type: {
        in: [
          'RESERVATION_NO_SHOW_SUGGESTED',
          'RESERVATION_ARRIVAL_DELAYED',
          'RESERVATION_UPCOMING',
          'WAITLIST_WAITING_TOO_LONG',
        ],
      },
    },
  });

  console.log(
    `[${SCRIPT_NAME}] reservas=${staleReservations.length} filas=${staleWaitlist.length} ` +
      `alertas-vivos=${liveAlerts}`,
  );

  if (!plan.execute) {
    console.log(
      `[${SCRIPT_NAME}] DRY-RUN: nada foi escrito. Repita com --execute para aplicar.`,
    );
    return {
      executed: false,
      reservations: staleReservations.length,
      waitlist: staleWaitlist.length,
      alerts: liveAlerts,
    };
  }

  for (const r of staleReservations) {
    await prisma.reservation.update({
      where: { id: r.id },
      data: { status: 'NO_SHOW' },
    });
    await prisma.auditLog.create({
      data: {
        tenantId: r.tenantId,
        branchId: r.branchId,
        action: 'reservation.auto_no_show',
        entity: 'Reservation',
        entityId: r.id,
        metadata: {
          lateMinutes: Math.round((now - r.startsAt.getTime()) / 60000),
          reason: 'stale_cleanup',
        },
      },
    });
  }

  for (const w of staleWaitlist) {
    await prisma.waitlistEntry.update({
      where: { id: w.id },
      data: { status: 'EXPIRED' },
    });
    await prisma.auditLog.create({
      data: {
        tenantId: w.tenantId,
        branchId: w.branchId,
        action: 'waitlist.auto_expired',
        entity: 'WaitlistEntry',
        entityId: w.id,
        metadata: {
          waitedMinutes: Math.round((now - w.createdAt.getTime()) / 60000),
          reason: 'stale_cleanup',
        },
      },
    });
  }

  // 3. Resolve alertas vivos de reserva/fila (serão recriados só se ainda válidos)
  const resolved = await prisma.operationalAlert.updateMany({
    where: {
      tenantId,
      branchId,
      status: { in: ['OPEN', 'ACKNOWLEDGED'] },
      type: {
        in: [
          'RESERVATION_NO_SHOW_SUGGESTED',
          'RESERVATION_ARRIVAL_DELAYED',
          'RESERVATION_UPCOMING',
          'WAITLIST_WAITING_TOO_LONG',
        ],
      },
    },
    data: { status: 'RESOLVED', resolvedAt: new Date(now) },
  });

  console.log(
    `OK: ${staleReservations.length} reservas→NO_SHOW, ${staleWaitlist.length} filas→EXPIRED, ${resolved.count} alertas resolvidos.`,
  );

  return {
    executed: true,
    reservations: staleReservations.length,
    waitlist: staleWaitlist.length,
    alerts: resolved.count,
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
    await cleanupStaleOperational(prisma, plan);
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
