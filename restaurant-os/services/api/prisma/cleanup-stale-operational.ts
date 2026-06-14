/**
 * Limpeza operacional pontual: encerra reservas/filas abandonadas (fora da
 * janela operacional) e resolve os alertas vivos correspondentes. Espelha a
 * regra agora embutida no AlertsEngineService. Idempotente.
 * Uso: pnpm --dir services/api exec tsx prisma/cleanup-stale-operational.ts
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

const STALE_MIN = 6 * 60;
const now = Date.now();
const cutoff = new Date(now - STALE_MIN * 60_000);

async function main() {
  // 1. Reservas CONFIRMED muito atrasadas → NO_SHOW
  const staleReservations = await prisma.reservation.findMany({
    where: { status: 'CONFIRMED', startsAt: { lte: cutoff } },
    select: { id: true, tenantId: true, branchId: true, startsAt: true },
  });
  for (const r of staleReservations) {
    await prisma.reservation.update({ where: { id: r.id }, data: { status: 'NO_SHOW' } });
    await prisma.auditLog.create({
      data: {
        tenantId: r.tenantId,
        branchId: r.branchId,
        action: 'reservation.auto_no_show',
        entity: 'Reservation',
        entityId: r.id,
        metadata: { lateMinutes: Math.round((now - r.startsAt.getTime()) / 60000), reason: 'stale_cleanup' },
      },
    });
  }

  // 2. Fila WAITING/CALLED muito antiga → EXPIRED
  const staleWaitlist = await prisma.waitlistEntry.findMany({
    where: { status: { in: ['WAITING', 'CALLED'] }, createdAt: { lte: cutoff } },
    select: { id: true, tenantId: true, branchId: true, createdAt: true },
  });
  for (const w of staleWaitlist) {
    await prisma.waitlistEntry.update({ where: { id: w.id }, data: { status: 'EXPIRED' } });
    await prisma.auditLog.create({
      data: {
        tenantId: w.tenantId,
        branchId: w.branchId,
        action: 'waitlist.auto_expired',
        entity: 'WaitlistEntry',
        entityId: w.id,
        metadata: { waitedMinutes: Math.round((now - w.createdAt.getTime()) / 60000), reason: 'stale_cleanup' },
      },
    });
  }

  // 3. Resolve alertas vivos de reserva/fila (serão recriados só se ainda válidos)
  const resolved = await prisma.operationalAlert.updateMany({
    where: {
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
    data: { status: 'RESOLVED', resolvedAt: new Date() },
  });

  console.log(
    `OK: ${staleReservations.length} reservas→NO_SHOW, ${staleWaitlist.length} filas→EXPIRED, ${resolved.count} alertas resolvidos.`,
  );
}

main().catch((e) => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());
