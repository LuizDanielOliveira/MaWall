import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import type { PlannedRun, RunPlan } from '../routing/plan-contract';
import {
  PLAN_TTL_SEC,
  formatHhmm,
  planRuns,
  type PlanCourierInput,
  type PlanStopInput,
} from '../routing/run-planner';
import {
  ArrivalDataService,
  type ArrivalBranchSnapshot,
  type ArrivalCourierSnapshot,
  type ArrivalStopSnapshot,
} from './arrival-data.service';
import { riskIndicator, type QualityLevel } from './arrival-quality';
import {
  DEFAULT_PICKUP_SLACK_SEC,
  DEFAULT_SERVICE_SEC,
} from './capacity-evaluator';
import {
  buildDecisionRecord,
  withOperatorAction,
  type DecisionRecord,
  type OperatorAction,
} from './decision-log';
import type {
  SinapseArrivalMode,
  SinapseDecisionActionResponseDto,
  SinapseDepartureHintDto,
  SinapseDepartureHintsResponseDto,
  SinapseDeparturesResponseDto,
  SinapsePlanDto,
  SinapseStopDto,
  SinapseSuggestionDto,
} from './arrival.dto';

/**
 * SINAPSE CHEGADA LIGADA AO SISTEMA — modos observar e assistir, nunca
 * automatico.
 *
 * Este servico monta a entrada do nucleo a partir do retrato da filial
 * (`ArrivalDataService`), chama `planRuns`, deriva UMA sugestao legivel para o
 * operador, calcula o indicador de qualidade por parada e registra a decisao em
 * `AiDecisionLog` — em qualquer modo. A diferenca entre os modos e so o que
 * SAI para a tela: em OBSERVE a sugestao e `null` (a Sinapse mede e registra,
 * o operador nao ve); em ASSIST a sugestao aparece e o operador diz o que fez
 * com ela (`recordAction`). Nao existe modo em que este servico despache algo.
 *
 * ONDE O MODO SE LIGA: variavel de ambiente `SINAPSE_ARRIVAL_MODE`
 * (`OBSERVE` | `ASSIST`), lida via `ConfigService`; qualquer outro valor —
 * inclusive ausencia — e OBSERVE. Nao ha chave por filial hoje porque o
 * `FeatureFlagsService` so aceita as chaves tipadas em
 * `feature-flags.constants.ts`, que pertence a outra frente (ver FOLLOWUPS no
 * documento da Sinapse).
 *
 * REGRA DA SUGESTAO (fechada e testada em `arrival.service.spec.ts`):
 *  - a corrida sugerida e a PRIMEIRA do plano (`plan.runs[0]`);
 *  - DEPART_NOW quando toda parada dela tem `readyAt` observado ou previsto
 *    <= agora E a disponibilidade do entregador e FATO (`availableBasis`
 *    `now`: ele esta na loja). Um retorno previsto ja vencido NAO e fato
 *    (26/09/2026): o entregador continua na rua, e a sugestao e
 *    WAIT_FOR_READY com o motivo "retorno previsto (HH:MM) vencido";
 *  - WAIT_FOR_READY quando alguma parada ainda nao esta pronta (ou nao se sabe
 *    se esta: `readyAt` nulo entra em `waitingForStopIds`, porque nao se
 *    afirma "pronto" sem hora), ou quando o entregador so fica disponivel
 *    depois de agora (`waitingForStopIds` vazio, motivo nomeia o entregador);
 *  - NO_COURIER quando o plano nao tem corrida e ao menos uma parada ficou de
 *    fora por NO_COURIER;
 *  - sem corrida e sem NO_COURIER (tudo barrado por prontidao/capacidade):
 *    WAIT_FOR_READY sem entregador, com as paradas nao atribuidas.
 *
 * HORAS LEGIVEIS: no fuso da filial (`Branch.timezone`, via o retrato); sem
 * fuso reconhecido, UTC — e a nota no retrato diz isso.
 *
 * DEDUPE DO REGISTRO: o painel refaz a consulta a cada poucos segundos. Se o
 * ultimo registro da filial tem o mesmo `inputsDigest` e ainda nao expirou
 * (`PLAN_TTL_SEC`), ele e reutilizado; senao um novo e gravado. O digest sai
 * das entradas redigidas SEM o relogio: as previsoes de prontidao ja vem
 * arredondadas ao minuto pelo `ArrivalDataService`, entao a mesma pergunta,
 * dentro do mesmo minuto, tem o mesmo digest. AO REUTILIZAR, A RESPOSTA E O
 * REGISTRO (26/09/2026): `planRuns` com orcamento de tempo nao e
 * deterministico, e devolver o plano recem-calculado com o `decisionId`
 * antigo fazia o operador ver uma coisa e o registro guardar outra. O que
 * sai e o `recommendation` gravado (plano sem alternativas e sugestao).
 *
 * EM OBSERVE O `plan` CONTINUA NA RESPOSTA, decidido em 26/09/2026: o
 * contrato HTTP (`SinapsePlanDto`, fechado com o painel) nao tem `runs`
 * opcional; a doca nao monta cartao nenhum em OBSERVE (o operador nao ve); a
 * rota exige `delivery.view`; e o plano e exatamente o que a fase OBSERVE
 * existe para medir — quem audita pela API precisa ve-lo sem abrir o banco.
 * O que o operador NAO ve e a `suggestion` (`null`) e as dicas da cozinha.
 *
 * QUALIDADE: nao existe cadastro de perfis (limite de minutos apos pronto,
 * incompatibilidades) no schema. `riskIndicator` roda com `profiles: []` e
 * devolve UNKNOWN para toda parada; a nota fica registrada. Nada e inventado.
 */

/** Orcamento da busca local; 150 ms cabe numa requisicao de tela sem atrasa-la. */
export const PLAN_TIME_BUDGET_MS = 150;
/** Espera maxima na loja por prontidao antes de a parada ficar de fora (NOT_READY). */
export const WAIT_AT_STORE_MAX_SEC = 900;
export const SINAPSE_ARRIVAL_DECISION_TYPE = 'sinapse.arrival.run_plan';
export const SINAPSE_ARRIVAL_MODE_ENV = 'SINAPSE_ARRIVAL_MODE';
export const SINAPSE_ARRIVAL_ACTOR = 'sinapse.arrival';
/** Versao do formato das entradas digeridas; muda quando a forma muda. */
const INPUTS_VERSION = 'sinapse.arrival.run-plan.v1';
const QUALITY_NOTE =
  'qualidade na chegada: sem perfis cadastrados (profiles vazio) -> nivel UNKNOWN';

/** O plano como fica no registro: sem `alternatives` (elas vao a parte). */
type StoredPlan = Omit<RunPlan, 'alternatives'>;

interface Computation {
  mode: SinapseArrivalMode;
  now: Date;
  snapshot: ArrivalBranchSnapshot;
  plan: StoredPlan | null;
  suggestion: SinapseSuggestionDto | null;
  decisionId: string | null;
}

export interface DeriveSuggestionOptions {
  /** Fuso IANA para as horas legiveis dos motivos; ausente = UTC. */
  timeZone?: string | null;
}

/**
 * AS PARADAS QUE SEGURAM A SAIDA de uma corrida: sem `readyAt` (nao se afirma
 * "pronta" sem hora) ou com prontidao depois de agora. E UM conjunto so, lido
 * pela sugestao da doca (`waitingForStopIds`) e pelas dicas da cozinha
 * (`blocking`): ate 26/09/2026 cada uma tinha a sua regra, e a doca dizia
 * "esperando A" enquanto o KDS dizia que A nao segurava nada.
 */
export function waitingStopIds(
  run: PlannedRun,
  stopById: ReadonlyMap<string, ArrivalStopSnapshot>,
  nowMs: number,
): string[] {
  return run.stops
    .map((s) => stopById.get(s.id))
    .filter((s): s is ArrivalStopSnapshot => s !== undefined)
    .filter((s) => s.readyAt === null || Date.parse(s.readyAt) > nowMs)
    .map((s) => s.id);
}

/**
 * A regra da sugestao, pura, para o spec bater cada ramo. `couriers` sao os
 * que ENTRARAM no plano (com `availableAt`).
 */
export function deriveSuggestion(
  plan: StoredPlan,
  stops: readonly ArrivalStopSnapshot[],
  couriers: readonly ArrivalCourierSnapshot[],
  nowIso: string,
  options: DeriveSuggestionOptions = {},
): SinapseSuggestionDto | null {
  if (stops.length === 0) return null;
  const nowMs = Date.parse(nowIso);
  const stopById = new Map(stops.map((s) => [s.id, s]));

  const run: PlannedRun | undefined = plan.runs[0];
  if (run) {
    const waiting = waitingStopIds(run, stopById, nowMs);
    const courier = couriers.find((c) => c.id === run.courierId);
    const courierAvailableMs = courier?.availableAt
      ? Date.parse(courier.availableAt)
      : null;
    /*
     * DISPONIVEL AGORA E FATO, NAO PREVISAO (26/09/2026). So `availableBasis`
     * `now` (status AVAILABLE: a pessoa esta na loja) autoriza DEPART_NOW.
     * Um `returnDueAt` ja vencido de quem esta ON_ROUTE era lido como
     * "disponivel agora" — a sugestao mandava sair com alguem que nao estava
     * la, e a previsao tinha virado fato pelo decurso do tempo.
     */
    const courierNow = courier?.availableBasis === 'now';
    const forecastExpired =
      !courierNow && courierAvailableMs !== null && courierAvailableMs <= nowMs;
    const stopIds = run.stops.map((s) => s.id);

    if (waiting.length === 0 && courierNow) {
      return {
        kind: 'DEPART_NOW',
        courierId: run.courierId,
        stopIds,
        departAt: run.departAt,
        waitingForStopIds: [],
        reasons: [
          `${stopIds.length} parada(s) pronta(s) e entregador ${run.courierId} disponivel agora`,
          ...run.reasons,
        ],
      };
    }
    const reasons = [...run.reasons];
    for (const id of waiting) {
      const stop = stopById.get(id);
      reasons.push(
        stop?.readyAt
          ? `aguardando prontidao de ${id} (${stop.readyBasis}: ${stop.readyAt})`
          : `prontidao de ${id} desconhecida`,
      );
    }
    if (!courierNow) {
      reasons.push(
        forecastExpired && courierAvailableMs !== null
          ? `retorno previsto (${formatHhmm(courierAvailableMs, options.timeZone)}) vencido; entregador ${run.courierId} ainda em rota`
          : courier?.availableAt
            ? `entregador ${run.courierId} disponivel em ${courier.availableAt}`
            : `entregador ${run.courierId} sem hora de disponibilidade`,
      );
    }
    return {
      kind: 'WAIT_FOR_READY',
      courierId: run.courierId,
      stopIds,
      departAt: run.departAt,
      waitingForStopIds: waiting,
      reasons,
    };
  }

  const unassignedIds = plan.unassigned.map((u) => u.id);
  const noCourier = plan.violations.filter((v) => v.code === 'NO_COURIER');
  if (noCourier.length > 0) {
    return {
      kind: 'NO_COURIER',
      courierId: null,
      stopIds: unassignedIds,
      departAt: null,
      waitingForStopIds: [],
      reasons: [...new Set(noCourier.map((v) => v.detail))],
    };
  }
  return {
    kind: 'WAIT_FOR_READY',
    courierId: null,
    stopIds: unassignedIds,
    departAt: null,
    waitingForStopIds: unassignedIds,
    reasons: [...new Set(plan.violations.map((v) => v.detail))],
  };
}

function toPlanDto(plan: StoredPlan): SinapsePlanDto {
  return {
    id: plan.id,
    status: plan.status,
    runs: plan.runs.map((run) => ({
      courierId: run.courierId,
      departAt: run.departAt,
      returnAt: run.returnAt,
      totalTravelSec: run.totalTravelSec,
      totalLateSec: run.totalLateSec,
      loadUnits: run.loadUnits,
      reasons: [...run.reasons],
      stops: run.stops.map((stop) => ({
        id: stop.id,
        sequence: stop.sequence,
        arriveAt: stop.arriveAt,
        departAt: stop.departAt,
        waitSec: stop.waitSec,
        lateSec: stop.lateSec,
        travelSecFromPrev: stop.travelSecFromPrev,
        metersFromPrev: stop.metersFromPrev,
      })),
    })),
    unassigned: plan.unassigned.map((u) => ({ id: u.id, reason: u.reason })),
    violations: plan.violations.map((v) => ({
      code: v.code,
      detail: v.detail,
      ...(v.stopId ? { stopId: v.stopId } : {}),
      ...(v.courierId ? { courierId: v.courierId } : {}),
    })),
    dataQuality: { ...plan.dataQuality },
  };
}

function isoPlus(now: Date, seconds: number): string {
  return new Date(now.getTime() + seconds * 1000).toISOString();
}

/**
 * O `recommendation` gravado num registro reutilizado, se ele tem a forma
 * que este servico grava (`{ plan, suggestion }`, plano com `runs` e `id`).
 * Fora disso, `null`: o chamador fica com o recem-calculado.
 */
function storedRecommendation(
  record: DecisionRecord,
): { plan: StoredPlan; suggestion: SinapseSuggestionDto | null } | null {
  const rec = record.recommendation;
  if (!rec || typeof rec !== 'object') return null;
  const { plan, suggestion } = rec as {
    plan?: unknown;
    suggestion?: unknown;
  };
  if (!plan || typeof plan !== 'object') return null;
  const candidate = plan as Partial<StoredPlan>;
  if (
    typeof candidate.id !== 'string' ||
    !Array.isArray(candidate.runs) ||
    !Array.isArray(candidate.unassigned) ||
    !Array.isArray(candidate.violations) ||
    typeof candidate.expiresAt !== 'string' ||
    typeof candidate.computedAt !== 'string' ||
    !candidate.dataQuality
  ) {
    return null;
  }
  if (suggestion !== null && (!suggestion || typeof suggestion !== 'object'))
    return null;
  return {
    plan: candidate as StoredPlan,
    suggestion: (suggestion ?? null) as SinapseSuggestionDto | null,
  };
}

@Injectable()
export class ArrivalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly data: ArrivalDataService,
    private readonly config: ConfigService,
  ) {}

  /** OBSERVE salvo quando o ambiente diz exatamente `ASSIST`. Nunca AUTO. */
  resolveMode(): SinapseArrivalMode {
    const raw = this.config.get<string>(SINAPSE_ARRIVAL_MODE_ENV);
    return typeof raw === 'string' && raw.trim().toUpperCase() === 'ASSIST'
      ? 'ASSIST'
      : 'OBSERVE';
  }

  async departures(
    tenantId: string,
    branchId: string,
    now: Date = new Date(),
  ): Promise<SinapseDeparturesResponseDto> {
    const c = await this.compute(tenantId, branchId, now);
    const arriveById = new Map<string, string>();
    for (const run of c.plan?.runs ?? []) {
      for (const stop of run.stops) arriveById.set(stop.id, stop.arriveAt);
    }
    const stops: SinapseStopDto[] = c.snapshot.stops.map((stop) => ({
      id: stop.id,
      readyAt: stop.readyAt,
      readyBasis: stop.readyBasis,
      promisedAt: stop.promisedAt,
      quality: this.qualityOf(stop, arriveById.get(stop.id) ?? null),
    }));
    return {
      mode: c.mode,
      basedOnNow: now.toISOString(),
      computedAt: c.plan?.computedAt ?? now.toISOString(),
      expiresAt: c.plan?.expiresAt ?? isoPlus(now, PLAN_TTL_SEC),
      decisionId: c.decisionId,
      plan: c.plan ? toPlanDto(c.plan) : null,
      suggestion: c.mode === 'ASSIST' ? c.suggestion : null,
      stops,
      missing: [...c.snapshot.missing],
    };
  }

  /**
   * Dica para a cozinha, derivada do MESMO plano: por parada com pedido AINDA
   * NA COZINHA, a corrida em que ela sai, quando a corrida sai e ate quando a
   * cozinha precisa te-la pronta (saida menos a folga de coleta, nunca no
   * passado). `blocking` marca a parada que segura a saida — o MESMO conjunto
   * que a doca mostra em `waitingForStopIds` (`waitingStopIds`): sem hora de
   * prontidao, ou a de prontidao mais tardia da corrida quando ela e posterior
   * a disponibilidade do entregador (senao quem segura e o entregador). So em
   * ASSIST; em OBSERVE a cozinha nao ve nada, como a doca.
   *
   * Parada com prontidao OBSERVADA nao ganha dica (26/09/2026): ja esta
   * pronta, nao ha o que pedir a cozinha — e "pronta ate 11:58" as 12:00 era
   * um prazo vencido escrito num pedido que ja saiu do forno.
   */
  async departureHints(
    tenantId: string,
    branchId: string,
    now: Date = new Date(),
  ): Promise<SinapseDepartureHintsResponseDto> {
    const c = await this.compute(tenantId, branchId, now);
    const expiresAt = c.plan?.expiresAt ?? isoPlus(now, PLAN_TTL_SEC);
    if (c.mode !== 'ASSIST' || !c.plan) {
      return { basedOnNow: now.toISOString(), expiresAt, hints: [] };
    }
    const stopById = new Map(c.snapshot.stops.map((s) => [s.id, s]));
    const courierById = new Map(c.snapshot.couriers.map((k) => [k.id, k]));
    const nowMs = now.getTime();
    const hints: SinapseDepartureHintDto[] = [];
    for (const run of c.plan.runs) {
      const departMs = Date.parse(run.departAt);
      // A saida ja e agora: pedir "pronto ha dois minutos" nao ajuda ninguem.
      const readyBy = new Date(
        Math.max(nowMs, departMs - DEFAULT_PICKUP_SLACK_SEC * 1000),
      ).toISOString();
      const courier = courierById.get(run.courierId);
      const courierMs = courier?.availableAt
        ? Date.parse(courier.availableAt)
        : nowMs;
      const waiting = new Set(waitingStopIds(run, stopById, nowMs));
      const readyStamps = run.stops
        .map((s) => stopById.get(s.id)?.readyAt ?? null)
        .filter((r): r is string => r !== null)
        .map((r) => Date.parse(r));
      const latestReadyMs = readyStamps.length
        ? Math.max(...readyStamps)
        : null;
      for (const planned of run.stops) {
        const stop = stopById.get(planned.id);
        if (!stop || !stop.orderId) continue;
        if (stop.readyBasis === 'observed') continue;
        const readyMs = stop.readyAt === null ? null : Date.parse(stop.readyAt);
        // `blocking` e subconjunto de `waitingForStopIds`: nunca "segura a
        // saida" uma parada que a doca nao lista como esperada.
        const blocking =
          waiting.has(stop.id) &&
          (readyMs === null ||
            (readyMs === latestReadyMs && readyMs > courierMs));
        hints.push({
          orderId: stop.orderId,
          deliveryId: stop.id,
          courierId: run.courierId,
          departAt: run.departAt,
          readyBy,
          runStopCount: run.stops.length,
          blocking,
        });
      }
    }
    return { basedOnNow: now.toISOString(), expiresAt, hints };
  }

  /**
   * O operador diz o que fez com a sugestao. Grava em `decisionData` via
   * `withOperatorAction` e carimba `decidedBy`. Repetir a mesma acao produz o
   * mesmo estado; uma acao diferente depois e a ultima palavra do operador.
   */
  async recordAction(
    tenantId: string,
    branchId: string,
    decisionId: string,
    action: OperatorAction,
    overrideReason: string | undefined,
    userId: string,
  ): Promise<SinapseDecisionActionResponseDto> {
    const reason = overrideReason?.trim() ?? '';
    if (action === 'OVERRIDDEN' && reason.length === 0) {
      throw new BadRequestException(
        'overrideReason e obrigatorio quando a acao e OVERRIDDEN',
      );
    }
    const row = await this.prisma.aiDecisionLog.findFirst({
      where: {
        id: decisionId,
        tenantId,
        branchId,
        decisionType: SINAPSE_ARRIVAL_DECISION_TYPE,
      },
      select: { id: true, decisionData: true },
    });
    if (!row || !row.decisionData || typeof row.decisionData !== 'object') {
      throw new NotFoundException('Decisao nao encontrada nesta filial');
    }
    const record = row.decisionData as unknown as DecisionRecord;
    const next = withOperatorAction(
      record,
      action,
      action === 'OVERRIDDEN' ? reason : null,
    );
    await this.prisma.aiDecisionLog.updateMany({
      where: { id: row.id, tenantId, branchId },
      data: {
        decisionData: next as unknown as Prisma.InputJsonValue,
        decidedBy: userId,
      },
    });
    return {
      decisionId: row.id,
      operatorAction: next.operatorAction as OperatorAction,
      overrideReason: next.overrideReason,
    };
  }

  // ------------------------------------------------------------------ nucleo

  private async compute(
    tenantId: string,
    branchId: string,
    now: Date,
  ): Promise<Computation> {
    const mode = this.resolveMode();
    const snapshot = await this.data.loadBranchSnapshot(
      tenantId,
      branchId,
      now,
    );
    const nowIso = now.toISOString();

    // Sem parada nao ha decisao; sem origem nao ha matriz. Nos dois casos o
    // plano e `null` e nada e registrado — registrar "nada a decidir" a cada
    // consulta so encheria o log.
    if (snapshot.stops.length === 0 || !snapshot.origin || !snapshot.matrix) {
      return {
        mode,
        now,
        snapshot,
        plan: null,
        suggestion: null,
        decisionId: null,
      };
    }

    const stops: PlanStopInput[] = snapshot.stops.map((s) => ({
      id: s.id,
      readyAt: s.readyAt,
      promisedAt: s.promisedAt,
      serviceSec: DEFAULT_SERVICE_SEC,
      units: s.units,
    }));
    const planCouriers = snapshot.couriers.filter(
      (k): k is ArrivalCourierSnapshot & { availableAt: string } =>
        k.availableAt !== null,
    );
    const couriers: PlanCourierInput[] = planCouriers.map((k) => ({
      id: k.id,
      availableAt: k.availableAt,
      // Fato ou previsao: o planner diz quando uma previsao venceu, em vez
      // de tratar o decurso do tempo como presenca na loja.
      availableBasis: k.availableBasis === 'now' ? 'now' : 'returnDue',
      capacityUnits: k.capacityUnits,
      maxStops: k.maxStops,
    }));

    const plan = planRuns({
      now: nowIso,
      origin: snapshot.origin,
      stops,
      couriers,
      matrix: snapshot.matrix,
      config: {
        timeBudgetMs: PLAN_TIME_BUDGET_MS,
        waitAtStoreForReadyMaxSec: WAIT_AT_STORE_MAX_SEC,
        returnToStore: true,
        seed: 1,
        // Horas dos motivos no relogio da filial; sem fuso, UTC (com nota
        // no retrato).
        ...(snapshot.timeZone ? { timeZone: snapshot.timeZone } : {}),
      },
    });
    const suggestion = deriveSuggestion(
      plan,
      snapshot.stops,
      planCouriers,
      nowIso,
      { timeZone: snapshot.timeZone },
    );

    // Entradas digeridas: so ids, horas e numeros; sem `now` e sem
    // `computedAt` (o relogio nao e parte da pergunta). Coordenadas entram no
    // digest (mudam a resposta) mas nunca no registro — `inputs` nao e
    // guardado, so o hash dele.
    const inputs = {
      mode,
      stops: snapshot.stops.map((s) => ({
        id: s.id,
        readyAt: s.readyAt,
        readyBasis: s.readyBasis,
        promisedAt: s.promisedAt,
        units: s.units,
        lat: s.position.lat,
        lng: s.position.lng,
        providerLeg: s.providerLeg,
      })),
      // Entregador disponivel AGORA entra como 'now', nao como a hora do
      // relogio: a pergunta ("esta livre?") e a mesma a cada refetch, e a hora
      // literal mudaria o digest a cada segundo, matando o dedupe.
      couriers: snapshot.couriers.map((k) => ({
        id: k.id,
        availableAt: k.availableBasis === 'now' ? 'now' : k.availableAt,
        capacityUnits: k.capacityUnits,
        maxStops: k.maxStops,
      })),
      matrixSource: snapshot.matrix.source,
      config: {
        timeBudgetMs: PLAN_TIME_BUDGET_MS,
        waitAtStoreForReadyMaxSec: WAIT_AT_STORE_MAX_SEC,
        serviceSec: DEFAULT_SERVICE_SEC,
      },
    };
    const { alternatives, ...planWithoutAlternatives } = plan;
    const record = buildDecisionRecord({
      kind: 'RUN_PLAN',
      at: nowIso,
      tenantId,
      branchId,
      inputs,
      inputsVersion: INPUTS_VERSION,
      recommendation: { plan: planWithoutAlternatives, suggestion },
      alternatives,
      reasons: suggestion?.reasons ?? [],
      dataQuality: {
        ...plan.dataQuality,
        missing: snapshot.missing,
        notes: [...snapshot.notes, QUALITY_NOTE],
        couriersWithoutAvailableAt:
          snapshot.couriers.length - planCouriers.length,
        readyBasis: {
          observed: snapshot.stops.filter((s) => s.readyBasis === 'observed')
            .length,
          forecast: snapshot.stops.filter((s) => s.readyBasis === 'forecast')
            .length,
          unknown: snapshot.stops.filter((s) => s.readyBasis === 'unknown')
            .length,
        },
      },
      mode,
    });
    const persisted = await this.persist(tenantId, branchId, record, now);
    /*
     * REGISTRO REUTILIZADO = RESPOSTA DO REGISTRO (26/09/2026). A busca
     * local tem orcamento de tempo: a mesma pergunta pode dar uma ordem
     * diferente no segundo calculo. Devolver o plano novo com o
     * `decisionId` velho deixava o operador agir sobre um plano que o
     * registro nao contem. Se o gravado nao tem a forma esperada (registro
     * de outra versao), vale o recem-calculado — e o id continua o antigo,
     * como sempre foi.
     */
    const stored = persisted.reused
      ? storedRecommendation(persisted.reused)
      : null;
    return {
      mode,
      now,
      snapshot,
      plan: stored ? stored.plan : planWithoutAlternatives,
      suggestion: stored ? stored.suggestion : suggestion,
      decisionId: persisted.id,
    };
  }

  private async persist(
    tenantId: string,
    branchId: string,
    record: DecisionRecord,
    now: Date,
  ): Promise<{ id: string; reused: DecisionRecord | null }> {
    const last = await this.prisma.aiDecisionLog.findFirst({
      where: {
        tenantId,
        branchId,
        decisionType: SINAPSE_ARRIVAL_DECISION_TYPE,
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true, createdAt: true, decisionData: true },
    });
    if (last && last.decisionData && typeof last.decisionData === 'object') {
      const previous = last.decisionData as unknown as DecisionRecord;
      const fresh =
        last.createdAt.getTime() + PLAN_TTL_SEC * 1000 > now.getTime();
      if (fresh && previous.inputsDigest === record.inputsDigest) {
        return { id: last.id, reused: previous };
      }
    }
    const created = await this.prisma.aiDecisionLog.create({
      data: {
        tenantId,
        branchId,
        decisionType: SINAPSE_ARRIVAL_DECISION_TYPE,
        decisionData: record as unknown as Prisma.InputJsonValue,
        decidedBy: SINAPSE_ARRIVAL_ACTOR,
        createdAt: now,
      },
      select: { id: true },
    });
    return { id: created.id, reused: null };
  }

  private qualityOf(
    stop: ArrivalStopSnapshot,
    arriveAtP50: string | null,
  ): QualityLevel {
    return riskIndicator({
      stop: {
        readyAt: stop.readyAt,
        arriveAtP50,
        categoryIds: stop.categoryIds,
        packagingIds: [],
      },
      profiles: [],
      observed: [],
    }).level;
  }
}
