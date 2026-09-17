import { haversineMeters, type RouteStop } from './route-optimizer';

/**
 * INTELIGÊNCIA DE ENTREGA — núcleo PURO (determinístico, testável).
 * Duas decisões que a Sinapse toma em cima das entregas:
 *  - AGRUPAR pendentes que estão perto uma da outra (uma só saída resolve
 *    várias) → menos rodadas, menos custo.
 *  - FLAGAR atrasadas: quem já saiu e estourou o ETA prometido.
 */

/**
 * Agrupa paradas por proximidade (single-pass guloso, determinístico): a
 * primeira não agrupada abre um cluster e puxa todas dentro do raio. Ordem de
 * entrada preservada → resultado estável.
 */
export function clusterByProximity(
  stops: RouteStop[],
  radiusMeters: number,
): RouteStop[][] {
  const clusters: RouteStop[][] = [];
  const used = new Set<number>();
  for (let i = 0; i < stops.length; i++) {
    if (used.has(i)) continue;
    const group: RouteStop[] = [stops[i]];
    used.add(i);
    for (let j = i + 1; j < stops.length; j++) {
      if (used.has(j)) continue;
      if (haversineMeters(stops[i], stops[j]) <= radiusMeters) {
        group.push(stops[j]);
        used.add(j);
      }
    }
    clusters.push(group);
  }
  return clusters;
}

export interface LateInput {
  id: string;
  /** Minutos desde que saiu para entrega. */
  minutesOut: number;
  /** ETA prometido (min) — null se ainda não roteirizado. */
  etaMinutes: number | null;
}

export interface LateResult {
  id: string;
  overdueMin: number;
}

/**
 * Entregas ATRASADAS: já saíram e estouraram o ETA (com folga `graceMin`).
 * Sem ETA roteirizado, usa `fallbackMin` como limite honesto.
 *
 * A FOLGA DECIDE QUEM APARECE, NÃO QUANTO ATRASOU (17/09/2026).
 *
 * `overdueMin` era medido contra `promessa + folga`, e a tela rotula esse
 * número como "atrasou". Uma entrega 32 minutos na rua com ETA de 20 imprimia
 * "atrasou 7 min" — quando o cliente estava esperando há 12 minutos além do
 * que lhe foi prometido. O operador que lesse a tela antes de atender o
 * telefone dizia o número errado, para menos, na conversa em que ele mais
 * precisa acertar.
 *
 * A folga continua fazendo o trabalho dela: não alarmar por três minutos. Ela
 * é o limiar de APARECER. O que se mostra é a distância até a PROMESSA, que é
 * o que o cliente cobra. A ordenação não muda: subtrair uma constante de todas
 * as entradas preserva a ordem.
 */
export function lateDeliveries(
  items: LateInput[],
  graceMin = 5,
  fallbackMin = 45,
): LateResult[] {
  const out: LateResult[] = [];
  for (const it of items) {
    const promise = it.etaMinutes ?? fallbackMin;
    if (it.minutesOut > promise + graceMin) {
      out.push({ id: it.id, overdueMin: Math.round(it.minutesOut - promise) });
    }
  }
  return out.sort((a, b) => b.overdueMin - a.overdueMin);
}
