import { canonicalJson, sha256Hex, type DecisionRecord } from './decision-log';

/**
 * APLICAR O PLANO APROVADO (Entregas V3 8.7, V3-AI07/AI08) — as regras puras.
 *
 * A Sinapse nunca despacha sozinha: o gesto e do operador ("Despachar esta
 * corrida"), no modo ASSIST, sobre uma decisao que ele viu. Este modulo diz,
 * sem banco e sem relogio, o que aquela decisao aprovou (entregador, paradas
 * na ordem, versoes conferidas), se o pedido do painel e exatamente isso, e o
 * que impede a saida quando os fatos travados divergem. Quem le e escreve e o
 * servico da aplicacao (`delivery/sinapse-plan-dispatch.service.ts`), pelo
 * nucleo canonico do despacho — nunca uma segunda saida paralela.
 *
 * TUDO OU NADA (PD3): qualquer conflito recusa a corrida inteira, com a lista
 * nomeada. Nada de despachar o que deu e pular o resto em silencio.
 */

export const SINAPSE_ARRIVAL_DECISION_TYPE = 'sinapse.arrival.run_plan';

/** 409: a filial nao esta em ASSIST agora (OFF, OBSERVE ou teto abaixo). */
export const SINAPSE_MODE_NOT_ASSIST = 'SINAPSE_MODE_NOT_ASSIST';
/** 409: a decisao nao e uma saida aplicavel (so DEPART_NOW aplicavel). */
export const SINAPSE_NOT_APPLICABLE = 'SINAPSE_NOT_APPLICABLE';
/** 409: o pedido do painel nao e o plano gravado (plano, entregador, ordem). */
export const SINAPSE_PLAN_MISMATCH = 'SINAPSE_PLAN_MISMATCH';
/** 409: os fatos travados divergem do aprovado; a lista diz o que. */
export const SINAPSE_APPLY_CONFLICT = 'SINAPSE_APPLY_CONFLICT';
/** 409: esta decisao ja virou uma corrida (uma decisao, uma corrida). */
export const SINAPSE_ALREADY_APPLIED = 'SINAPSE_ALREADY_APPLIED';

export type ApplyConflictCode =
  | 'STOP_TAKEN'
  | 'STOP_VERSION_CHANGED'
  | 'STOP_CANCELLED'
  | 'ORDER_NOT_READY'
  | 'SCHEDULED_NOT_DUE'
  | 'PARTNER_LOGISTICS'
  | 'PARTNER_DRIVER_LIVE'
  | 'CAPACITY'
  | 'MAX_STOPS'
  | 'COURIER_NOT_PRESENT'
  | 'COURIER_INACTIVE'
  | 'COMPOSITION_CHANGED';

export interface ApplyConflict {
  code: ApplyConflictCode;
  stopId?: string;
  courierId?: string;
  /** O que o servidor viu sob a trava (ids, estados e numeros; sem PII). */
  current?: Record<string, string | number | boolean | null | string[]>;
}

/** O que a decisao aprovou, lido do registro gravado. */
export interface ApprovedRun {
  decisionId: string;
  planId: string;
  courierId: string;
  /** As paradas na ORDEM do plano (`plan.runs[0].stops`). */
  stopIds: string[];
  /** A versao de cada parada quando a decisao foi calculada. */
  versions: ReadonlyMap<string, number>;
  /** Quem ja estava ATRIBUIDO a este entregador (os pinos, PD5). */
  pinnedStopIds: ReadonlySet<string>;
  expiresAt: string;
}

export type ApprovedRunRead =
  | { ok: true; run: ApprovedRun }
  | {
      ok: false;
      code: 'SINAPSE_DECISION_NOT_SHOWN' | typeof SINAPSE_NOT_APPLICABLE;
      reason: string;
    };

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * A corrida aprovada pela decisao gravada — ou por que ela nao e aplicavel.
 * Registro anterior a 8.7 (sem as versoes das paradas) NAO e aplicavel: sem a
 * versao que o operador viu, a aplicacao nao tem como provar que a parada e a
 * mesma.
 */
export function readApprovedRun(
  decisionId: string,
  record: unknown,
): ApprovedRunRead {
  if (!isObject(record) || record.mode !== 'ASSIST') {
    return {
      ok: false,
      code: 'SINAPSE_DECISION_NOT_SHOWN',
      reason: 'decisao registrada fora do modo assistido',
    };
  }
  const recommendation = record.recommendation;
  if (!isObject(recommendation)) {
    return notApplicable('registro sem recomendacao');
  }
  const { plan, suggestion, stops } = recommendation as {
    plan?: unknown;
    suggestion?: unknown;
    stops?: unknown;
  };
  if (!isObject(plan) || !isObject(suggestion)) {
    return notApplicable('registro sem plano ou sugestao');
  }
  if (suggestion.kind !== 'DEPART_NOW' || suggestion.applicable !== true) {
    return notApplicable('a sugestao gravada nao e uma saida aplicavel');
  }
  const courierId = suggestion.courierId;
  const runs = plan.runs;
  if (
    typeof courierId !== 'string' ||
    typeof plan.id !== 'string' ||
    typeof plan.expiresAt !== 'string' ||
    !Array.isArray(runs) ||
    !isObject(runs[0]) ||
    runs[0].courierId !== courierId ||
    !Array.isArray(runs[0].stops)
  ) {
    return notApplicable('plano gravado sem a corrida sugerida');
  }
  const stopIds = (runs[0].stops as unknown[])
    .map((stop) => (isObject(stop) ? stop.id : null))
    .filter((id): id is string => typeof id === 'string');
  if (stopIds.length === 0 || stopIds.length !== runs[0].stops.length) {
    return notApplicable('corrida sugerida sem paradas legiveis');
  }
  if (!Array.isArray(stops)) {
    return notApplicable('registro anterior a 8.7: sem as versoes das paradas');
  }
  const versions = new Map<string, number>();
  const pinned = new Set<string>();
  for (const entry of stops) {
    if (!isObject(entry) || typeof entry.id !== 'string') continue;
    if (typeof entry.version === 'number' && Number.isInteger(entry.version)) {
      versions.set(entry.id, entry.version);
    }
    if (entry.pinnedCourierId === courierId) pinned.add(entry.id);
  }
  if (stopIds.some((id) => !versions.has(id))) {
    return notApplicable('parada da corrida sem versao gravada');
  }
  return {
    ok: true,
    run: {
      decisionId,
      planId: plan.id,
      courierId,
      stopIds,
      versions,
      pinnedStopIds: pinned,
      expiresAt: plan.expiresAt,
    },
  };
}

function notApplicable(reason: string): ApprovedRunRead {
  return { ok: false, code: SINAPSE_NOT_APPLICABLE, reason };
}

/**
 * O pedido do painel e EXATAMENTE o aprovado? Plano, entregador e a ordem das
 * paradas. Devolve os campos que divergem (vazio = igual).
 */
export function approvalMismatch(
  approved: Pick<ApprovedRun, 'planId' | 'courierId' | 'stopIds'>,
  body: { planId: string; courierId: string; stopIds: readonly string[] },
): Array<'planId' | 'courierId' | 'stopIds'> {
  const diff: Array<'planId' | 'courierId' | 'stopIds'> = [];
  if (body.planId !== approved.planId) diff.push('planId');
  if (body.courierId !== approved.courierId) diff.push('courierId');
  if (
    body.stopIds.length !== approved.stopIds.length ||
    body.stopIds.some((id, index) => id !== approved.stopIds[index])
  ) {
    diff.push('stopIds');
  }
  return diff;
}

/** Uma parada como a aplicacao a le sob a trava. */
export interface LockedStopFacts {
  id: string;
  /** `null`: a linha nao existe mais nesta filial. */
  row: { status: string; courierId: string | null; version: number } | null;
  /** O predicado unico do despacho (8.2), ja resolvido para esta parada. */
  eligibility:
    'PARTNER_LOGISTICS' | 'SCHEDULED_NOT_DUE' | 'ORDER_NOT_READY' | null;
  partnerDriverLive: boolean;
  /** Itens (aprox.) de agora, pela mesma conta do retrato. */
  units: number;
}

export interface LockedCourierFacts {
  courierId: string;
  exists: boolean;
  isActive: boolean;
  status: string;
  capacityUnits: number;
  maxStops: number;
  /** A corrida fisicamente ativa (5.1, `activeRunOf`), ou `null`. */
  activeRun: { runId: string; phase: string; openStops: number } | null;
  /** O que esta ATRIBUIDO a ele agora (a fila, lida sob a trava dele). */
  assignedStopIds: readonly string[];
}

/**
 * OS CONFLITOS DA APLICACAO, puros (V3-AI07). Recebe o aprovado e os fatos
 * lidos SOB as travas (entregas por id, depois o entregador) e devolve tudo o
 * que diverge — nunca so o primeiro, para a tela nomear cada um.
 */
export function applyConflicts(
  approved: Pick<ApprovedRun, 'courierId' | 'stopIds' | 'versions'>,
  stops: readonly LockedStopFacts[],
  courier: LockedCourierFacts,
): ApplyConflict[] {
  const conflicts: ApplyConflict[] = [];
  const byId = new Map(stops.map((stop) => [stop.id, stop]));
  let load = 0;
  for (const stopId of approved.stopIds) {
    const stop = byId.get(stopId);
    const row = stop?.row ?? null;
    if (!stop || !row) {
      conflicts.push({ code: 'STOP_TAKEN', stopId, current: { status: null } });
      continue;
    }
    load += stop.units;
    if (row.status === 'CANCELLED') {
      conflicts.push({
        code: 'STOP_CANCELLED',
        stopId,
        current: { status: row.status },
      });
      continue;
    }
    const mine =
      row.status === 'PENDING' ||
      (row.status === 'ASSIGNED' && row.courierId === approved.courierId);
    if (!mine) {
      conflicts.push({
        code: 'STOP_TAKEN',
        stopId,
        current: { status: row.status, courierId: row.courierId },
      });
      continue;
    }
    if (row.version !== approved.versions.get(stopId)) {
      conflicts.push({
        code: 'STOP_VERSION_CHANGED',
        stopId,
        current: { version: row.version },
      });
    }
    if (stop.eligibility) {
      conflicts.push({ code: stop.eligibility, stopId });
    }
    if (stop.partnerDriverLive) {
      conflicts.push({ code: 'PARTNER_DRIVER_LIVE', stopId });
    }
  }
  const courierId = approved.courierId;
  if (!courier.exists || !courier.isActive || courier.status === 'OFFLINE') {
    conflicts.push({
      code: 'COURIER_INACTIVE',
      courierId,
      current: { status: courier.exists ? courier.status : null },
    });
  }
  if (courier.activeRun) {
    conflicts.push({
      code: 'COURIER_NOT_PRESENT',
      courierId,
      current: {
        runId: courier.activeRun.runId,
        phase: courier.activeRun.phase,
        openStops: courier.activeRun.openStops,
      },
    });
  }
  const composition = new Set(approved.stopIds);
  const extra = courier.assignedStopIds.filter((id) => !composition.has(id));
  if (extra.length > 0) {
    // PD2: a fila dele ganhou parada depois da decisao. Nunca sair sem ela
    // em silencio, nunca leva-la junto sem ninguem ter aprovado.
    conflicts.push({
      code: 'COMPOSITION_CHANGED',
      courierId,
      current: { extraStopIds: [...extra].sort() },
    });
  }
  if (load > courier.capacityUnits) {
    conflicts.push({
      code: 'CAPACITY',
      courierId,
      current: { unit: 'ITEMS_APPROX', load, limit: courier.capacityUnits },
    });
  }
  if (approved.stopIds.length > courier.maxStops) {
    conflicts.push({
      code: 'MAX_STOPS',
      courierId,
      current: { stops: approved.stopIds.length, maxStops: courier.maxStops },
    });
  }
  return conflicts;
}

/** Uma perna medida na aplicacao, como entra no digest. */
export interface DigestLeg {
  source: string;
  geometry: unknown;
}

/**
 * O DIGEST DO PLANO APLICADO (V3-AI08): entregador, ordem, versoes
 * conferidas e a geometria de cada perna medida (hash de cada tracado) e da
 * volta. E o que a corrida grava em `planDigest` e o que a resposta devolve —
 * a prova de que a saida e o aprovado, e nao so um ACCEPTED.
 */
export function planApplicationDigest(input: {
  courierId: string;
  stopIds: readonly string[];
  versions: ReadonlyMap<string, number>;
  legs: readonly DigestLeg[];
  returnLeg: DigestLeg | null;
}): string {
  const legOf = (leg: DigestLeg | null) =>
    leg
      ? { source: leg.source, geometry: sha256Hex(canonicalJson(leg.geometry)) }
      : null;
  return sha256Hex(
    canonicalJson({
      courierId: input.courierId,
      stopIds: input.stopIds,
      versions: input.stopIds.map((id) => input.versions.get(id) ?? null),
      legs: input.legs.map(legOf),
      returnLeg: legOf(input.returnLeg),
    }),
  );
}

/** O que o registro ganha quando a decisao vira corrida. */
export interface DecisionApplication {
  runId: string;
  appliedAt: string;
  appliedBy: string | null;
  planDigest: string;
}

/**
 * O registro com a aplicacao: `ACCEPTED` (o gesto do operador sobre ESTA
 * decisao) e `application` com a corrida que ela virou. O original nao e
 * mutado; o resultado nunca deriva `followed` so do ACCEPTED (8.8).
 */
export function withApplication(
  record: DecisionRecord,
  application: DecisionApplication,
): DecisionRecord & { application: DecisionApplication } {
  return {
    ...record,
    operatorAction: 'ACCEPTED',
    overrideReason: null,
    application: { ...application },
  };
}
