import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import {
  crmEvidence,
  type CrmEvidenceItem,
  type GuestArrival,
} from './crm-intel';
import { readBranchRegionalization } from '../../settings/branch-regionalization';

/**
 * CRM (Degrau 4) — serviço. Para as reservas confirmadas chegando na próxima
 * ~2h, olha o histórico real do cliente (visitas fechadas + ticket médio +
 * mesa favorita) e produz evidência `customer:` para o briefing.
 *
 * Tempo real (não cacheia): é sobre quem está para chegar AGORA. Só leitura,
 * bounded (poucas reservas), fail-silent no caminho do gather.
 */
@Injectable()
export class CrmService {
  private static readonly WINDOW_AHEAD_MS = 2 * 60 * 60 * 1000;
  private static readonly GRACE_BEHIND_MS = 15 * 60 * 1000;

  constructor(private readonly prisma: PrismaService) {}

  async upcomingGuestEvidence(
    tenantId: string,
    branchId: string,
    now: Date = new Date(),
  ): Promise<CrmEvidenceItem[]> {
    const from = new Date(now.getTime() - CrmService.GRACE_BEHIND_MS);
    const to = new Date(now.getTime() + CrmService.WINDOW_AHEAD_MS);

    const reservations = await this.prisma.reservation.findMany({
      where: {
        tenantId,
        branchId,
        status: 'CONFIRMED',
        customerId: { not: null },
        startsAt: { gte: from, lte: to },
      },
      orderBy: { startsAt: 'asc' },
      take: 12,
      select: {
        id: true,
        customerId: true,
        partySize: true,
        startsAt: true,
      },
    });
    if (reservations.length === 0) return [];

    const customerIds = [
      ...new Set(
        reservations
          .map((r) => r.customerId)
          .filter((id): id is string => !!id),
      ),
    ];

    // Histórico real: sessões fechadas de cada cliente (visitas + ticket + mesa).
    const sessions = await this.prisma.tableSession.findMany({
      where: {
        tenantId,
        branchId,
        status: 'CLOSED',
        customerId: { in: customerIds },
      },
      select: {
        customerId: true,
        bill: { select: { totalCents: true } },
        table: { select: { code: true, name: true } },
      },
    });

    type Agg = {
      visits: number;
      ticketSum: number;
      ticketCount: number;
      tableFreq: Map<string, number>;
    };
    const byCustomer = new Map<string, Agg>();
    for (const s of sessions) {
      if (!s.customerId) continue;
      const agg = byCustomer.get(s.customerId) ?? {
        visits: 0,
        ticketSum: 0,
        ticketCount: 0,
        tableFreq: new Map<string, number>(),
      };
      agg.visits += 1;
      if (s.bill?.totalCents != null && s.bill.totalCents > 0) {
        agg.ticketSum += s.bill.totalCents;
        agg.ticketCount += 1;
      }
      const label =
        s.table?.name ?? (s.table?.code ? `Mesa ${s.table.code}` : null);
      if (label) agg.tableFreq.set(label, (agg.tableFreq.get(label) ?? 0) + 1);
      byCustomer.set(s.customerId, agg);
    }

    const guests: GuestArrival[] = reservations.map((r) => {
      const agg = byCustomer.get(r.customerId as string);
      const favoriteTable = agg ? topKey(agg.tableFreq) : null;
      return {
        reservationId: r.id,
        customerId: r.customerId as string,
        // O nome civil não participa do raciocínio. O núcleo puro gera um
        // pseudônimo estável usando somente o identificador interno.
        name: '',
        minutesUntil: Math.round(
          (r.startsAt.getTime() - now.getTime()) / 60_000,
        ),
        partySize: r.partySize,
        visits: agg?.visits ?? 0,
        avgTicketCents:
          agg && agg.ticketCount > 0
            ? Math.round(agg.ticketSum / agg.ticketCount)
            : 0,
        favoriteTable,
      };
    });

    const regionalization = await readBranchRegionalization(this.prisma, {
      tenantId,
      branchId,
    });
    return crmEvidence(guests, regionalization, {}, 3);
  }
}

function topKey(freq: Map<string, number>): string | null {
  let best: string | null = null;
  let bestN = 0;
  for (const [k, n] of freq) {
    if (n > bestN) {
      best = k;
      bestN = n;
    }
  }
  return best;
}
