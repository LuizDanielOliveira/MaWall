import type { Prisma } from '@prisma/client';
import {
  optimizeRoute,
  type LatLng,
  type OptimizedRoute,
} from '../core-ai/routing/route-optimizer';

/**
 * A FILA DO ENTREGADOR EM DOIS TEMPOS (Entregas V3 5.2).
 *
 * `optimizeCourierRoute` lia, calculava e ESCREVIA num gesto so. O despacho a
 * chamava antes de roteirizar: dentro da transacao ambiente da idempotencia,
 * a escrita da fila deixava as linhas ASSIGNED travadas enquanto o despacho
 * esperava segundos pelo roteirizador. Agora:
 *
 *   - `planQueueOrder` e PURO: recebe as paradas lidas e devolve a ordem e as
 *     escritas que a fila precisa, sem tocar no banco;
 *   - `persistQueueOrder` grava essas escritas com o mesmo CAS de 5.1 (id,
 *     tenant, filial, entregador, `status = ASSIGNED`, `version + 1`).
 *
 * O despacho planeja, roteiriza SEM trava e so grava a fila na transacao da
 * saida. `optimizeCourierRoute` continua o mesmo para quem o chama (assign,
 * reassign, cancel, unassign, a rota HTTP): le, planeja e grava.
 */

/** Uma parada como a fila a le: fila (ASSIGNED) ou ja na rua (DISPATCHED). */
export interface QueueStop {
  id: string;
  latitude: number;
  longitude: number;
  status: string;
  routeSeq: number | null;
}

/** Uma escrita da fila: a posicao nova e o planejamento da perna. */
export interface QueueWrite {
  id: string;
  routeSeq: number;
  plannedLegMeters: number;
  plannedEtaMinutes: number;
}

export interface QueuePlan {
  /** Quem ja saiu, na ordem que ja tinha. Nunca reescrito. */
  alreadyOut: string[];
  /** A fila, na ordem otimizada. */
  queue: string[];
  /** A corrida inteira: quem ja saiu primeiro, a fila atras. */
  order: string[];
  route: OptimizedRoute;
  writes: QueueWrite[];
}

/**
 * A MESMA regra de desempate de `buildCourierRunView` (`courier-run.ts`):
 * `routeSeq` manda, sem sequencia vai para o fim, o id desempata.
 */
function byRouteSeq(a: QueueStop, b: QueueStop): number {
  return (
    (a.routeSeq ?? Number.MAX_SAFE_INTEGER) -
      (b.routeSeq ?? Number.MAX_SAFE_INTEGER) || a.id.localeCompare(b.id)
  );
}

/**
 * Planeja a fila. PURO e deterministico: as mesmas paradas dao a mesma ordem.
 *
 * QUEM JA SAIU NAO E REORDENADO (a regra de `a-rota-de-quem-ja-saiu-nao-muda`):
 * so a fila e otimizada, a partir da LOJA — ASSIGNED quer dizer "a comida esta
 * no balcao", e ele vai busca-la quando voltar. A numeracao da fila comeca
 * DEPOIS do maior `routeSeq` de quem ja saiu (o despacho parcial deixa vao), e
 * nunca abaixo da contagem deles (linha legada sem sequencia vale uma posicao).
 */
export function planQueueOrder(
  origin: LatLng,
  stops: readonly QueueStop[],
): QueuePlan {
  const jaNaRua = stops
    .filter((s) => s.status === 'DISPATCHED')
    .sort(byRouteSeq);
  const naFila = stops.filter((s) => s.status !== 'DISPATCHED');
  const alreadyOut = jaNaRua.map((s) => s.id);
  if (naFila.length === 0) {
    return {
      alreadyOut,
      queue: [],
      order: alreadyOut,
      route: { order: [], legs: [], totalMeters: 0, totalMinutes: 0 },
      writes: [],
    };
  }
  const route = optimizeRoute(
    origin,
    naFila.map((s) => ({ id: s.id, lat: s.latitude, lng: s.longitude })),
  );
  const ultimoNaRua = jaNaRua.reduce(
    (maior, parada) => Math.max(maior, parada.routeSeq ?? 0),
    0,
  );
  const base = Math.max(jaNaRua.length, ultimoNaRua);
  return {
    alreadyOut,
    queue: route.order,
    order: [...alreadyOut, ...route.order],
    route,
    writes: route.legs.map((leg, index) => ({
      id: leg.id,
      routeSeq: base + index + 1,
      plannedLegMeters: leg.legMeters,
      plannedEtaMinutes: leg.etaMinutes,
    })),
  };
}

/**
 * Grava a fila planejada. CAS com escopo literal e versao (Entregas V3 5.1):
 * so a linha que CONTINUA ASSIGNED para ESTE entregador e reescrita; a que
 * saiu da fila entre o plano e a escrita fica como o outro gesto a deixou.
 * Devolve os ids reescritos (cuja `version` subiu).
 */
export async function persistQueueOrder(
  tx: Prisma.TransactionClient,
  scope: { tenantId: string; branchId: string; courierId: string },
  writes: readonly QueueWrite[],
): Promise<string[]> {
  const escritas: string[] = [];
  for (const write of writes) {
    const escrita = await tx.deliveryOrder.updateMany({
      where: {
        id: write.id,
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        courierId: scope.courierId,
        status: 'ASSIGNED',
      },
      data: {
        routeSeq: write.routeSeq,
        plannedLegMeters: write.plannedLegMeters,
        plannedEtaMinutes: write.plannedEtaMinutes,
        version: { increment: 1 },
      },
    });
    if (escrita.count === 1) escritas.push(write.id);
  }
  return escritas;
}
