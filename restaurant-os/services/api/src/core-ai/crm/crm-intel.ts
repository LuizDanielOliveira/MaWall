/**
 * CRM (Degrau 4) — núcleo PURO, determinístico, testável.
 *
 * Classifica o cliente de uma reserva que está chegando (VIP / recorrente / novo)
 * pelo histórico real (visitas fechadas + ticket médio) e produz a evidência
 * `customer:<id>` para o briefing — a Sinapse avisa o anfitrião antes de o
 * cliente importante sentar. Zero LLM.
 */

import { aiPseudonym } from '../common/ai-privacy';

export type CustomerTier = 'vip' | 'recorrente' | 'novo';

export interface GuestArrival {
  reservationId: string;
  customerId: string;
  name: string;
  /** minutos até a reserva (negativo = já deveria ter chegado). */
  minutesUntil: number;
  partySize: number;
  /** visitas fechadas no histórico. */
  visits: number;
  avgTicketCents: number;
  favoriteTable: string | null;
}

export interface CrmThresholds {
  vipVisits?: number;
  vipTicketCents?: number;
  recurringVisits?: number;
}

export function classifyGuest(
  g: GuestArrival,
  t: CrmThresholds = {},
): CustomerTier {
  const vipVisits = t.vipVisits ?? 6;
  const vipTicketCents = t.vipTicketCents ?? 15000; // R$ 150
  const recurringVisits = t.recurringVisits ?? 3;

  if (
    g.visits >= vipVisits ||
    (g.visits >= recurringVisits && g.avgTicketCents >= vipTicketCents)
  ) {
    return 'vip';
  }
  if (g.visits >= recurringVisits) return 'recorrente';
  return 'novo';
}

export interface CrmEvidenceItem {
  ref: string; // customer:<customerId>
  summary: string;
  severity: 'info';
}

/** Evidência `customer:` para o briefing — só clientes notáveis (VIP/recorrente). */
export function crmEvidence(
  guests: GuestArrival[],
  thresholds: CrmThresholds = {},
  limit = 3,
): CrmEvidenceItem[] {
  const money = (cents: number) =>
    `R$ ${(cents / 100).toLocaleString('pt-BR', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;

  return guests
    .map((g) => ({ g, tier: classifyGuest(g, thresholds) }))
    .filter((x) => x.tier !== 'novo')
    .sort((a, b) => a.g.minutesUntil - b.g.minutesUntil)
    .slice(0, limit)
    .map(({ g, tier }) => {
      const when =
        g.minutesUntil <= 0 ? 'chegando agora' : `em ~${g.minutesUntil}min`;
      const ticket =
        g.avgTicketCents > 0 ? `, ticket médio ${money(g.avgTicketCents)}` : '';
      const fav = g.favoriteTable ? `, mesa favorita ${g.favoriteTable}` : '';
      const label = tier === 'vip' ? 'VIP' : 'Cliente recorrente';
      return {
        ref: `customer:${g.customerId}`,
        summary: `${label} ${aiPseudonym('Cliente', g.customerId)} ${when} (${g.partySize} pessoa${
          g.partySize === 1 ? '' : 's'
        }): ${g.visits} visita${g.visits === 1 ? '' : 's'}${ticket}${fav}. Prepare a recepção.`,
        severity: 'info',
      };
    });
}
