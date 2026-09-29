import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import {
  arcSource,
  type DirectionalMatrix,
} from '../routing/directional-matrix';
import {
  uniqueReasonCodes,
  type PlannedRun,
  type PlanViolation,
  type ReasonCode,
  type RunPlan,
} from '../routing/plan-contract';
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
import { QUALITY_DEFAULT_MIN_SAMPLES, riskIndicator } from './arrival-quality';
import { loadClash, toQualityProfiles } from './arrival-quality-profile';
import {
  SINAPSE_ARRIVAL_MODE_ENV,
  arrivalModeFromEnv,
  loadArrivalMode,
} from './arrival-mode';
import {
  DEFAULT_ARRIVAL_RULES,
  arrivalRulesOf,
  type ArrivalRules,
} from './arrival-config';
import { SINAPSE_ARRIVAL_DECISION_TYPE } from './arrival-plan-application';
import {
  buildDecisionRecord,
  digestInputs,
  withOperatorAction,
  type DecisionRecord,
  type OperatorAction,
} from './decision-log';
import type {
  SinapseArrivalMode,
  SinapseDecisionActionResponseDto,
  SinapseDepartureHintDto,
  SinapseDepartureHintsResponseDto,
  SinapseHintBlockedBy,
  SinapseDeparturesResponseDto,
  SinapsePlanDto,
  SinapseQualityDetailDto,
  SinapseRunCapacityDto,
  SinapseStopDto,
  SinapseSuggestionBlockerDto,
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
 *  - DEPART_NOW quando toda parada dela tem prontidao OBSERVADA (toda
 *    comanda pronta) com `readyAt` <= agora E a disponibilidade do
 *    entregador e FATO (`availableBasis` `now`: ele esta na loja). PREVISAO
 *    NUNCA AUTORIZA SAIR (8.1, 27/09/2026): a regra era "observado ou
 *    previsto <= agora", e o retrato prende a previsao vencida em
 *    `ceilToMinute(max(previsao, agora))` — com `agora` na virada do minuto,
 *    `readyAt == agora` e a comanda ainda em preparo virava DEPART_NOW. Um
 *    retorno previsto ja vencido tambem NAO e fato (26/09/2026): o
 *    entregador continua na rua, e a sugestao e WAIT_FOR_READY com o motivo
 *    "retorno previsto (HH:MM) vencido";
 *  - WAIT_FOR_READY quando alguma parada ainda nao esta pronta por
 *    observacao (prevista — inclusive vencida —, ou sem hora: `readyAt` nulo
 *    entra em `waitingForStopIds`, porque nao se afirma "pronto" sem hora),
 *    ou quando o entregador so fica disponivel depois de agora
 *    (`waitingForStopIds` vazio, motivo nomeia o entregador);
 *  - `blockers` (8.1) diz, por fonte, o que segura a corrida sugerida
 *    (cozinha prevista / previsao vencida / sem hora; retorno previsto /
 *    vencido / sem hora); `applicable` so e `true` em DEPART_NOW, no modo
 *    ASSIST, com o plano na validade. Presenca pelo retorno registrado
 *    (`returned`) e o sinal `forecastExpired` do retrato sao 8.2;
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
 * QUALIDADE (8.5, V3-AI05/AI06): as regras da filial (produto, senao
 * categoria, com o perfil de embalagem) chegam ao retrato como perfis
 * efetivos, e daqui vao ao indicador (`riskIndicator`, com `profiles` e
 * `packagingIds` de verdade) e ao planejador (limite e marcas por parada).
 * WARN (padrao) anota a corrida (`QUALITY_LIMIT_WARN`,
 * `LOAD_INCOMPATIBLE_WARN`); ENFORCE e SEPARATE viram restricao do plano.
 * Sem regra, o nivel continua UNKNOWN, dito — nada e inventado, e nao ha
 * taxa observada (sem fonte de ocorrencias).
 *
 * COMPUTACAO COMPARTILHADA (R3-M7, 27/09/2026). A doca (`departures`) e o
 * KDS (`departureHints`) pollam a mesma filial. (1) Chamadas simultaneas da
 * mesma filial e do mesmo modo compartilham a MESMA computacao em voo (um
 * retrato, um plano, uma decisao). (2) O registro reutilizavel e procurado
 * ANTES de planejar: o digest das entradas nao depende do plano, e quando o
 * ultimo registro da filial tem o mesmo digest e nao expirou a resposta ja
 * era o plano gravado (B5) — calcular outro so para joga-lo fora era o custo
 * de toda chamada dentro do TTL. As respostas nao mudam.
 *
 * MOTIVOS COMO CODIGO (R2-B6, 27/09/2026): `suggestion.reasonCodes` e
 * `runs[].reasonCodes` ao lado das frases (`reasons`), para o painel
 * traduzir. Catalogo em `plan-contract.ts`.
 *
 * ACEITAR E USAR O PLANO (E05, 27/09/2026). `ACCEPTED` sobre decisao cujo
 * plano expirou (`createdAt + PLAN_TTL_SEC` no passado) e 409
 * `SINAPSE_PLAN_EXPIRED`, sem gravar: aceitar um plano velho e agir sobre
 * ele. `OVERRIDDEN` e `IGNORED` continuam aceitos (sao registro, nao uso).
 * RESERVA DO ROTEIRO: aceitar nao aloca entregador, mas duas sugestoes
 * aceitas nao disputam a mesma parada — `ACCEPTED` de uma decisao cuja
 * corrida sugerida tem parada que ja consta na corrida sugerida de outra
 * decisao ACEITA e ainda valida da mesma filial e 409
 * `SINAPSE_STOPS_ALREADY_ACCEPTED`. Sugestao sem entregador (NO_COURIER, ou
 * espera sem corrida) nao reserva parada: nao ha corrida para disputar.
 * Repetir `ACCEPTED` na mesma decisao devolve o mesmo resultado. A leitura e
 * a escrita correm sob trava consultiva por filial, na transacao: duas
 * aceitacoes simultaneas sao vistas em sequencia.
 */

/** Orcamento da busca local; 150 ms cabe numa requisicao de tela sem atrasa-la. */
export const PLAN_TIME_BUDGET_MS = 150;
/** Espera maxima na loja por prontidao antes de a parada ficar de fora (NOT_READY). */
export const WAIT_AT_STORE_MAX_SEC =
  DEFAULT_ARRIVAL_RULES.waitAtStoreForReadyMaxSec;
// O tipo da decisao mora no modulo puro da aplicacao (8.7): a aplicacao, em
// `delivery/`, le a decisao sem importar este servico.
export { SINAPSE_ARRIVAL_DECISION_TYPE };
export { SINAPSE_ARRIVAL_MODE_ENV };
export const SINAPSE_ARRIVAL_ACTOR = 'sinapse.arrival';
/** 409: `ACCEPTED` sobre decisao cujo plano ja expirou. */
export const SINAPSE_PLAN_EXPIRED = 'SINAPSE_PLAN_EXPIRED';
/** 409: parada da corrida sugerida ja consta em outra decisao aceita e valida. */
export const SINAPSE_STOPS_ALREADY_ACCEPTED = 'SINAPSE_STOPS_ALREADY_ACCEPTED';
/** 409 (8.3): a Sinapse esta desligada (OFF) nesta filial; nada e registrado. */
export const SINAPSE_MODE_OFF = 'SINAPSE_MODE_OFF';
/**
 * 409 (8.3): a decisao nasceu fora do ASSIST — o operador nunca a viu, e uma
 * resposta a ela seria registro de algo que nao foi mostrado (e, em ACCEPTED,
 * uma reserva de paradas feita por uma decisao invisivel).
 */
export const SINAPSE_DECISION_NOT_SHOWN = 'SINAPSE_DECISION_NOT_SHOWN';
/** Versao do formato das entradas digeridas; muda quando a forma muda. */
/**
 * v2 (8.2): as paradas levam `forecastExpired` e o entregador de volta
 * registrada (`returned`) entra como `now`.
 * v3 (8.5): as paradas levam os perfis de qualidade efetivos (`quality`, os
 * ids de conteudo), e as politicas de qualidade entram com as regras.
 * v4 (8.6): a matriz entra pelo digest das celulas (`matrix`) e pelo estado
 * do roteirizador (`matrixProvider`): quando as celulas chegam, ou o
 * provedor cai, a pergunta muda e uma decisao nova e gravada; o roteirizador
 * da filial entra com as regras.
 * v5 (8.7): cada parada leva a `version` da linha e o entregador a que esta
 * atribuida (`pinnedCourierId`, PD5). Uma atribuicao manual ou qualquer
 * escrita na parada muda a pergunta — e o registro guarda, em
 * `recommendation.stops`, exatamente as versoes que a aplicacao vai conferir.
 */
const INPUTS_VERSION = 'sinapse.arrival.run-plan.v5';

/** O plano como fica no registro: sem `alternatives` (elas vao a parte). */
type StoredPlan = Omit<RunPlan, 'alternatives'>;

interface Computation {
  mode: SinapseArrivalMode;
  /** As regras da filial usadas nesta computacao (8.3). */
  rules: ArrivalRules;
  now: Date;
  snapshot: ArrivalBranchSnapshot;
  plan: StoredPlan | null;
  suggestion: SinapseSuggestionDto | null;
  decisionId: string | null;
}

export interface DeriveSuggestionOptions {
  /** Fuso IANA para as horas legiveis dos motivos; ausente = UTC. */
  timeZone?: string | null;
  /**
   * Modo em que a sugestao nasce. So ASSIST torna um DEPART_NOW
   * `applicable`; ausente conta como nao-ASSIST (a sugestao pura, sem modo,
   * nao autoriza aplicar nada).
   */
  mode?: SinapseArrivalMode;
}

/**
 * A parada ESTA PRONTA: prontidao OBSERVADA (toda comanda pronta) com hora
 * ate agora. Previsao nunca e prontidao — nem a vencida, nem a que o retrato
 * prende exatamente em `agora` na virada do minuto (8.1, V3-AI04).
 */
function isObservedReady(stop: ArrivalStopSnapshot, nowMs: number): boolean {
  return (
    stop.readyBasis === 'observed' &&
    stop.readyAt !== null &&
    Date.parse(stop.readyAt) <= nowMs
  );
}

/**
 * Previsao de prontidao ja vencida (sem a comanda vista pronta). O retrato
 * prende a previsao vencida em `ceilToMinute(max(previsao, agora))`: fora da
 * virada do minuto ela aparece como o PROXIMO minuto, e so o retrato sabe que
 * venceu — o sinal `forecastExpired` dele (8.2). A hora ate agora continua
 * valendo para o retrato gravado antes do sinal (registro reutilizado).
 */
function isExpiredForecast(stop: ArrivalStopSnapshot, nowMs: number): boolean {
  if (stop.readyBasis === 'observed') return false;
  if (stop.forecastExpired === true) return true;
  return stop.readyAt !== null && Date.parse(stop.readyAt) <= nowMs;
}

/**
 * O ENTREGADOR ESTA NA LOJA, por fato: AVAILABLE (`now`) ou a volta
 * registrada pelo Recolher sem outra ida na rua (`returned`, 8.2). Retorno
 * PREVISTO — vencido ou nao — nunca e presenca.
 */
export function isCourierPresent(
  courier: Pick<ArrivalCourierSnapshot, 'availableBasis'> | undefined,
): boolean {
  return (
    courier?.availableBasis === 'now' || courier?.availableBasis === 'returned'
  );
}

/**
 * AS PARADAS QUE SEGURAM A SAIDA de uma corrida: toda parada que NAO esta
 * pronta por observacao — sem `readyAt` (nao se afirma "pronta" sem hora),
 * com prontidao depois de agora, ou PREVISTA (8.1: previsao, ate a vencida,
 * nao e fato). E UM conjunto so, lido pela sugestao da doca
 * (`waitingForStopIds`) e pelas dicas da cozinha (`blocking`): ate
 * 26/09/2026 cada uma tinha a sua regra, e a doca dizia "esperando A"
 * enquanto o KDS dizia que A nao segurava nada.
 */
export function waitingStopIds(
  run: PlannedRun,
  stopById: ReadonlyMap<string, ArrivalStopSnapshot>,
  nowMs: number,
): string[] {
  return run.stops
    .map((s) => stopById.get(s.id))
    .filter((s): s is ArrivalStopSnapshot => s !== undefined)
    .filter((s) => !isObservedReady(s, nowMs))
    .map((s) => s.id);
}

/**
 * QUEM SEGURA A SAIDA DA CORRIDA (8.2; desenho §3.6, `blockedBy` da dica da
 * cozinha). Pura, para o spec bater cada ramo:
 *  - entregador ausente com retorno VENCIDO ou sem hora -> `COURIER` (a
 *    cozinha nao adianta a saida de quem nao esta la);
 *  - entregador ausente e nenhuma parada esperando a cozinha -> `COURIER`;
 *  - entregador presente e alguma parada esperando -> `KITCHEN`;
 *  - entregador ausente com retorno PREVISTO e cozinha esperando: compara a
 *    volta com a prontidao mais tardia das esperadas; sem hora comparavel da
 *    cozinha (sem hora, ou previsao vencida) -> `UNKNOWN`.
 */
export function runBlockedBy(
  run: PlannedRun,
  stopById: ReadonlyMap<string, ArrivalStopSnapshot>,
  courier: ArrivalCourierSnapshot | undefined,
  waiting: ReadonlySet<string>,
  nowMs: number,
): SinapseHintBlockedBy {
  const present = isCourierPresent(courier);
  const courierMs = courier?.availableAt
    ? Date.parse(courier.availableAt)
    : null;
  if (!present && (courierMs === null || courierMs <= nowMs)) return 'COURIER';
  if (waiting.size === 0) return present ? 'UNKNOWN' : 'COURIER';
  if (present) return 'KITCHEN';
  let kitchenMs: number | null = 0;
  for (const planned of run.stops) {
    if (!waiting.has(planned.id)) continue;
    const stop = stopById.get(planned.id);
    if (!stop || stop.readyAt === null || isExpiredForecast(stop, nowMs)) {
      kitchenMs = null;
      break;
    }
    kitchenMs = Math.max(kitchenMs, Date.parse(stop.readyAt));
  }
  if (kitchenMs === null || courierMs === null) return 'UNKNOWN';
  return courierMs >= kitchenMs ? 'COURIER' : 'KITCHEN';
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
    const courierNow = isCourierPresent(courier);
    const forecastExpired =
      !courierNow && courierAvailableMs !== null && courierAvailableMs <= nowMs;
    const stopIds = run.stops.map((s) => s.id);

    // Registro gravado antes dos codigos nao tem `reasonCodes` na corrida.
    const runCodes: ReasonCode[] = run.reasonCodes ?? [];
    /*
     * A FILA DELE FORA DA CORRIDA (8.7, PD2/PD5). A parada ATRIBUIDA a este
     * entregador que o plano deixou de fora (nao cabe, nao fica pronta a
     * tempo) faria a saida aplicada partir sem ela — e a aplicacao recusa
     * essa composicao. A sugestao continua dizendo "sair agora com estas",
     * mas nao e aplicavel, e diz por que.
     */
    const inRun = new Set(stopIds);
    const outsideRun = stops
      .filter((s) => s.pinnedCourierId === run.courierId && !inRun.has(s.id))
      .map((s) => s.id);
    if (waiting.length === 0 && courierNow) {
      if (outsideRun.length > 0) {
        return {
          kind: 'DEPART_NOW',
          courierId: run.courierId,
          stopIds,
          departAt: run.departAt,
          waitingForStopIds: [],
          reasons: [
            `${stopIds.length} parada(s) pronta(s), mas ${run.courierId} tem ${outsideRun.join(', ')} atribuida(s) fora desta corrida`,
            ...run.reasons,
          ],
          reasonCodes: uniqueReasonCodes([
            {
              code: 'DEPART_NOW',
              params: { courierId: run.courierId, count: stopIds.length },
            },
            ...outsideRun.map((stopId): ReasonCode => ({
              code: 'QUEUE_OUTSIDE_RUN',
              params: { courierId: run.courierId, stopId },
            })),
            ...runCodes,
          ]),
          applicable: false,
          blockers: outsideRun.map((stopId) => ({
            kind: 'QUEUE_OUTSIDE_RUN' as const,
            stopId,
            courierId: run.courierId,
          })),
        };
      }
      return {
        kind: 'DEPART_NOW',
        courierId: run.courierId,
        stopIds,
        departAt: run.departAt,
        waitingForStopIds: [],
        reasons: [
          courier?.availableBasis === 'returned'
            ? `${stopIds.length} parada(s) pronta(s) e entregador ${run.courierId} de volta (retorno registrado)`
            : `${stopIds.length} parada(s) pronta(s) e entregador ${run.courierId} disponivel agora`,
          ...run.reasons,
        ],
        reasonCodes: uniqueReasonCodes([
          {
            code: 'DEPART_NOW',
            params: { courierId: run.courierId, count: stopIds.length },
          },
          ...runCodes,
        ]),
        applicable:
          options.mode === 'ASSIST' && Date.parse(plan.expiresAt) > nowMs,
        blockers: [],
      };
    }
    const reasons = [...run.reasons];
    const codes: ReasonCode[] = [...runCodes];
    const blockers: SinapseSuggestionBlockerDto[] = [];
    for (const id of waiting) {
      const stop = stopById.get(id);
      const readyAt = stop?.readyAt ? normalizeIso(stop.readyAt) : null;
      const expired = stop ? isExpiredForecast(stop, nowMs) : false;
      reasons.push(
        readyAt === null
          ? `prontidao de ${id} desconhecida`
          : expired
            ? `previsao de prontidao de ${id} vencida (${readyAt}); comanda ainda nao vista pronta`
            : `aguardando prontidao de ${id} (${stop?.readyBasis}: ${stop?.readyAt})`,
      );
      // Codigo do catalogo que a doca ja traduz (8.1 nao cria codigo novo):
      // a previsao vencida segue WAIT_READY com a hora que o retrato deu; o
      // FATO de que venceu vai em `blockers`.
      codes.push(
        readyAt === null
          ? { code: 'READY_UNKNOWN', params: { stopId: id } }
          : { code: 'WAIT_READY', params: { stopId: id, readyAt } },
      );
      blockers.push(
        readyAt === null
          ? { kind: 'KITCHEN_UNKNOWN', stopId: id }
          : {
              kind: expired ? 'KITCHEN_FORECAST_EXPIRED' : 'KITCHEN_FORECAST',
              stopId: id,
              at: readyAt,
            },
      );
    }
    if (!courierNow) {
      blockers.push(
        courierAvailableMs === null
          ? { kind: 'COURIER_UNKNOWN', courierId: run.courierId }
          : {
              kind: forecastExpired
                ? 'COURIER_RETURN_OVERDUE'
                : 'COURIER_RETURN_FORECAST',
              courierId: run.courierId,
              at: new Date(courierAvailableMs).toISOString(),
            },
      );
      reasons.push(
        forecastExpired && courierAvailableMs !== null
          ? `retorno previsto (${formatHhmm(courierAvailableMs, options.timeZone)}) vencido; entregador ${run.courierId} ainda em rota`
          : courier?.availableAt
            ? `entregador ${run.courierId} disponivel em ${courier.availableAt}`
            : `entregador ${run.courierId} sem hora de disponibilidade`,
      );
      codes.push(
        forecastExpired && courierAvailableMs !== null
          ? {
              code: 'COURIER_RETURN_OVERDUE',
              params: {
                courierId: run.courierId,
                returnDueAt: new Date(courierAvailableMs).toISOString(),
              },
            }
          : courier?.availableAt
            ? {
                code: 'WAIT_COURIER',
                params: {
                  courierId: run.courierId,
                  availableAt: normalizeIso(courier.availableAt),
                },
              }
            : {
                code: 'COURIER_AVAILABILITY_UNKNOWN',
                params: { courierId: run.courierId },
              },
      );
    }
    return {
      kind: 'WAIT_FOR_READY',
      courierId: run.courierId,
      stopIds,
      departAt: run.departAt,
      waitingForStopIds: waiting,
      reasons,
      reasonCodes: uniqueReasonCodes(codes),
      applicable: false,
      blockers,
    };
  }

  const unassignedIds = plan.unassigned.map((u) => u.id);
  const capacity = capacityContext(stops, couriers);
  const noCourier = plan.violations.filter((v) => v.code === 'NO_COURIER');
  if (noCourier.length > 0) {
    return {
      kind: 'NO_COURIER',
      courierId: null,
      stopIds: unassignedIds,
      departAt: null,
      waitingForStopIds: [],
      reasons: [...new Set(noCourier.map((v) => v.detail))],
      reasonCodes: uniqueReasonCodes(
        noCourier.map((v) => violationReasonCode(v, capacity)),
      ),
      applicable: false,
      blockers: [],
    };
  }
  return {
    kind: 'WAIT_FOR_READY',
    courierId: null,
    stopIds: unassignedIds,
    departAt: null,
    waitingForStopIds: unassignedIds,
    reasons: [...new Set(plan.violations.map((v) => v.detail))],
    reasonCodes: uniqueReasonCodes(
      plan.violations.map((v) => violationReasonCode(v, capacity)),
    ),
    applicable: false,
    blockers: [],
  };
}

/**
 * PROVENIENCIA DOS TRECHOS (V3-AI01, 8.1; desenho §4.1): depois de planejar,
 * conta por corrida os trechos cujo tempo veio de ESTIMATIVA (rotulo
 * `estimate` na matriz, de `mergeProviderBlocks`) — loja -> 1a parada, entre
 * paradas e a volta, quando ha volta — e acrescenta `ARC_ESTIMATED {count}`
 * nas duas listas paralelas (`reasons` e `reasonCodes`). O planejador nao e
 * tocado. Matriz sem rotulo por celula (a de producao ate 8.6) devolve o
 * plano como veio: sem rotulo, nao se afirma "estimado" nem "medido".
 *
 * `stopIds` e a ordem em que as paradas entraram na matriz (indice 1..n) —
 * a mesma que o planejador recebeu. Vale para corridas de `planRuns`, que
 * partem da loja.
 */
export function withArcProvenance<P extends StoredPlan>(
  plan: P,
  matrix: DirectionalMatrix,
  stopIds: readonly string[],
): P {
  if (!matrix.cellSource) return plan;
  const indexById = new Map(stopIds.map((id, i) => [id, i + 1] as const));
  return {
    ...plan,
    runs: plan.runs.map((run) => {
      let count = 0;
      let prev = 0;
      for (const stop of run.stops) {
        const index = indexById.get(stop.id);
        if (index === undefined) return run;
        if (arcSource(matrix, prev, index) === 'estimate') count += 1;
        prev = index;
      }
      if (run.returnSec !== null && arcSource(matrix, prev, 0) === 'estimate') {
        count += 1;
      }
      if (count === 0) return run;
      return {
        ...run,
        reasons: [
          ...run.reasons,
          `${count} trecho(s) desta corrida com tempo estimado (linha reta x sinuosidade), nao medido pelo provedor`,
        ],
        reasonCodes: [
          ...run.reasonCodes,
          { code: 'ARC_ESTIMATED', params: { count } },
        ],
      };
    }),
  };
}

/**
 * OS AVISOS DE QUALIDADE (V3-AI05, 8.5; PD9): depois de planejar, com a
 * politica WARN (o padrao), a corrida ganha nas duas listas paralelas
 *  - `QUALITY_LIMIT_WARN {stopId, minutesAfterReady, limitMinutes}` quando a
 *    parada chegaria depois do limite de minutos depois de pronta que a loja
 *    declarou;
 *  - `LOAD_INCOMPATIBLE_WARN {stopId, otherStopId, tags}` quando duas paradas
 *    da corrida tem marcas de carga declaradas incompativeis.
 * Com ENFORCE / SEPARATE o planejador ja recusa essas combinacoes (restricao
 * dura), e nao ha o que avisar. Sem limite, sem prontidao ou sem chegada
 * (arco ausente), nao se mede — e nao se acusa nada.
 */
export function withQualityWarnings<P extends StoredPlan>(
  plan: P,
  stops: readonly ArrivalStopSnapshot[],
  rules: Pick<ArrivalRules, 'qualityLimitPolicy' | 'loadCompatibilityPolicy'>,
): P {
  const warnLimit = rules.qualityLimitPolicy === 'WARN';
  const warnLoad = rules.loadCompatibilityPolicy === 'WARN';
  if (!warnLimit && !warnLoad) return plan;
  const byId = new Map(stops.map((s) => [s.id, s]));
  return {
    ...plan,
    runs: plan.runs.map((run) => {
      const reasons: string[] = [];
      const codes: ReasonCode[] = [];
      if (warnLimit) {
        for (const planned of run.stops) {
          const stop = byId.get(planned.id);
          const limitSec = stop?.quality.qualityLimitSec ?? null;
          if (!stop || limitSec === null || !stop.readyAt || !planned.arriveAt)
            continue;
          const sinceSec =
            (Date.parse(planned.arriveAt) - Date.parse(stop.readyAt)) / 1000;
          if (!(sinceSec > limitSec + 1e-9)) continue;
          const minutesAfterReady = Math.ceil(sinceSec / 60);
          const limitMinutes = Math.round(limitSec / 60);
          reasons.push(
            `${stop.id} chegaria ~${minutesAfterReady} min depois de pronta, acima do limite de ${limitMinutes} min declarado pela loja (aviso; o plano nao muda)`,
          );
          codes.push({
            code: 'QUALITY_LIMIT_WARN',
            params: { stopId: stop.id, minutesAfterReady, limitMinutes },
          });
        }
      }
      if (warnLoad) {
        for (let a = 0; a < run.stops.length; a++) {
          for (let b = a + 1; b < run.stops.length; b++) {
            const first = byId.get(run.stops[a].id);
            const second = byId.get(run.stops[b].id);
            if (!first || !second) continue;
            const clash = loadClash(first.quality, second.quality);
            if (clash.length === 0) continue;
            reasons.push(
              `${first.id} e ${second.id} na mesma corrida com carga declarada incompativel (${clash.join(', ')}); aviso, o plano nao muda`,
            );
            codes.push({
              code: 'LOAD_INCOMPATIBLE_WARN',
              params: {
                stopId: second.id,
                otherStopId: first.id,
                tags: clash.join(','),
              },
            });
          }
        }
      }
      if (codes.length === 0) return run;
      return {
        ...run,
        reasons: [...run.reasons, ...reasons],
        reasonCodes: [...run.reasonCodes, ...codes],
      };
    }),
  };
}

/**
 * O DIGEST DA MATRIZ ROTULADA (8.6): tempos e rotulo de cada celula. So a
 * matriz com rotulo por celula (a que passou pelo roteirizador) o tem; a de
 * antes devolve `null`, e a pergunta continua a mesma de sempre para ela.
 */
export function matrixDigestOf(matrix: DirectionalMatrix): string | null {
  if (!matrix.cellSource) return null;
  return createHash('sha256')
    .update(JSON.stringify([matrix.durationsSec, matrix.cellSource]))
    .digest('hex');
}

/**
 * A QUALIDADE DA MATRIZ NO PLANO (8.6): os arcos por fonte (do rotulo) e o
 * estado do roteirizador, para a tela dizer POR QUE a matriz saiu estimada
 * (desligado, cota, circuito, provedor fora).
 */
export function withMatrixQuality<P extends StoredPlan>(
  plan: P,
  snapshot: Pick<ArrivalBranchSnapshot, 'matrix' | 'matrixProvider'>,
): P {
  const matrix = snapshot.matrix;
  const counts = { providerArcs: 0, estimatedArcs: 0, unreachableArcs: 0 };
  for (const row of matrix?.cellSource ?? []) {
    for (const label of row) {
      if (label === 'provider') counts.providerArcs += 1;
      else if (label === 'estimate') counts.estimatedArcs += 1;
      else if (label === 'unreachable') counts.unreachableArcs += 1;
    }
  }
  const state = snapshot.matrixProvider;
  return {
    ...plan,
    dataQuality: {
      ...plan.dataQuality,
      ...(matrix?.cellSource ? counts : {}),
      matrixProvider: {
        status: state.status,
        disabledBy: state.disabledBy,
        until: state.until,
        oldestCellAgeSec: state.oldestCellAgeSec,
      },
    },
  };
}

/** ISO normalizado (`toISOString`), para o mesmo instante dar o mesmo codigo. */
function normalizeIso(value: string): string {
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : value;
}

/**
 * Os numeros da carga que uma violacao de capacidade precisa dizer (8.4):
 * quanto a parada ocupa e o MAIOR limite da frota que entrou no plano — "nao
 * cabe" sem numero nao diz ao operador se falta um entregador maior ou se a
 * parada e grande demais para qualquer um.
 */
interface CapacityContext {
  unitsByStop: ReadonlyMap<string, number>;
  largestCapacity: number | null;
  largestMaxStops: number | null;
  /** Limite de qualidade (min) por parada, para o QUALITY_LIMIT (8.5). */
  limitMinutesByStop: ReadonlyMap<string, number>;
}

function capacityContext(
  stops: readonly ArrivalStopSnapshot[],
  couriers: readonly ArrivalCourierSnapshot[],
): CapacityContext {
  return {
    unitsByStop: new Map(stops.map((s) => [s.id, s.units])),
    largestCapacity: couriers.length
      ? Math.max(...couriers.map((k) => k.capacityUnits))
      : null,
    largestMaxStops: couriers.length
      ? Math.max(...couriers.map((k) => k.maxStops))
      : null,
    limitMinutesByStop: new Map(
      stops
        .filter((s) => s.quality.qualityLimitSec !== null)
        .map((s) => [s.id, Math.round((s.quality.qualityLimitSec ?? 0) / 60)]),
    ),
  };
}

/**
 * Codigo de uma violacao do plano sem corrida: orcamento e falta de
 * entregador tem codigo proprio; o resto e parada fora do plano pela
 * restricao nomeada (`violation`). CAPACITY leva `units` (a parada) e
 * `limit` (o maior limite da frota), em itens (aprox.); MAX_STOPS leva
 * `maxStops` (o maior da frota) — 8.4. QUALITY_LIMIT (politica ENFORCE)
 * leva `limitMinutes`, o limite declarado da parada — 8.5.
 */
function violationReasonCode(
  violation: PlanViolation,
  context?: CapacityContext,
): ReasonCode {
  if (violation.code === 'TIME_BUDGET') {
    return { code: 'TIME_BUDGET', params: {} };
  }
  if (violation.code === 'NO_COURIER') {
    return { code: 'NO_COURIER', params: {} };
  }
  const units = violation.stopId
    ? context?.unitsByStop.get(violation.stopId)
    : undefined;
  const limitMinutes = violation.stopId
    ? context?.limitMinutesByStop.get(violation.stopId)
    : undefined;
  return {
    code: 'STOP_UNPLACED',
    params: {
      violation: violation.code,
      ...(violation.stopId ? { stopId: violation.stopId } : {}),
      ...(violation.code === 'CAPACITY' &&
      units !== undefined &&
      context?.largestCapacity != null
        ? { unit: 'ITEMS_APPROX', units, limit: context.largestCapacity }
        : {}),
      ...(violation.code === 'MAX_STOPS' && context?.largestMaxStops != null
        ? { maxStops: context.largestMaxStops }
        : {}),
      ...(violation.code === 'QUALITY_LIMIT' && limitMinutes !== undefined
        ? { limitMinutes }
        : {}),
    },
  };
}

/**
 * Paradas que a decisao reserva quando aceita: as da corrida sugerida. Sem
 * entregador na sugestao nao ha corrida, e nada e reservado.
 */
function reservedStopIds(record: unknown): string[] {
  if (!record || typeof record !== 'object') return [];
  const recommendation = (record as { recommendation?: unknown })
    .recommendation;
  if (!recommendation || typeof recommendation !== 'object') return [];
  const suggestion = (recommendation as { suggestion?: unknown }).suggestion;
  if (!suggestion || typeof suggestion !== 'object') return [];
  const { courierId, stopIds } = suggestion as {
    courierId?: unknown;
    stopIds?: unknown;
  };
  if (typeof courierId !== 'string' || !Array.isArray(stopIds)) return [];
  return stopIds.filter((id): id is string => typeof id === 'string');
}

function isAccepted(record: unknown): boolean {
  return (
    !!record &&
    typeof record === 'object' &&
    (record as { operatorAction?: unknown }).operatorAction === 'ACCEPTED'
  );
}

function toPlanDto(
  plan: StoredPlan,
  couriers: readonly ArrivalCourierSnapshot[],
): SinapsePlanDto {
  const courierById = new Map(couriers.map((k) => [k.id, k]));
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
      capacity: runCapacity(run, courierById.get(run.courierId)),
      reasons: [...run.reasons],
      reasonCodes: (run.reasonCodes ?? []).map((reason) => ({
        code: reason.code,
        params: { ...reason.params },
      })),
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

/** A carga da corrida contra o limite do entregador dela (8.4). */
function runCapacity(
  run: Pick<PlannedRun, 'loadUnits' | 'stops'>,
  courier: ArrivalCourierSnapshot | undefined,
): SinapseRunCapacityDto | null {
  if (!courier) return null;
  return {
    unit: 'ITEMS_APPROX',
    load: run.loadUnits,
    limit: courier.capacityUnits,
    limitSource: courier.capacitySource,
    stops: run.stops.length,
    maxStops: courier.maxStops,
    maxStopsSource: courier.maxStopsSource,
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
  const stored = (suggestion ?? null) as SinapseSuggestionDto | null;
  return {
    plan: candidate as StoredPlan,
    // Registro gravado antes dos codigos (R2-B6): sem codigo, lista vazia —
    // o painel cai para `reasons`. Antes de 8.1 nao havia `applicable` nem
    // `blockers`: a regra antiga aceitava previsao como prontidao, entao o
    // registro velho nao prova que pode ser aplicado (`false`), e o que o
    // segurava nao foi gravado (lista vazia, nunca inventada).
    suggestion: stored
      ? {
          ...stored,
          reasonCodes: Array.isArray(stored.reasonCodes)
            ? stored.reasonCodes
            : [],
          applicable: stored.applicable === true,
          blockers: Array.isArray(stored.blockers) ? stored.blockers : [],
        }
      : null,
  };
}

/**
 * AS PARADAS COMO A DECISAO AS VIU (8.7/8.8; desenho §2.6): so ids, versoes,
 * horas e numeros — o que a aplicacao confere (`version`, `pinnedCourierId`)
 * e o que o resultado compara (`readyAt` e a base dela, `units`). A P80 da
 * prontidao nao entra: o retrato so usa a mediana, e o registro nao inventa
 * uma faixa que ninguem calculou.
 */
export interface RecordedStop {
  id: string;
  status: 'PENDING' | 'ASSIGNED' | null;
  version: number | null;
  pinnedCourierId: string | null;
  readyAt: string | null;
  readyBasis: ArrivalStopSnapshot['readyBasis'];
  forecastExpired: boolean;
  /** A faixa P80 da previsao (8.8); `null` fora de `forecast`. */
  readyAtP80: string | null;
  units: number;
}

export function recordedStops(
  stops: readonly ArrivalStopSnapshot[],
): RecordedStop[] {
  return stops.map((s) => ({
    id: s.id,
    status: s.status ?? null,
    version: s.version ?? null,
    pinnedCourierId: s.pinnedCourierId ?? null,
    readyAt: s.readyAt,
    readyBasis: s.readyBasis,
    forecastExpired: s.forecastExpired,
    readyAtP80: s.readyAtP80 ?? null,
    units: s.units,
  }));
}

/** O retrato vazio do modo OFF: nada foi lido. */
const EMPTY_SNAPSHOT: ArrivalBranchSnapshot = {
  origin: null,
  timeZone: null,
  stops: [],
  couriers: [],
  matrix: null,
  qualityProfiles: [],
  matrixProvider: {
    status: 'DISABLED',
    disabledBy: null,
    until: null,
    oldestCellAgeSec: null,
    profile: 'driving',
  },
  missing: [],
  notes: [],
};

@Injectable()
export class ArrivalService {
  /** Computacao em voo por filial e modo: chamadas simultaneas a compartilham. */
  private readonly inFlight = new Map<string, Promise<Computation>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly data: ArrivalDataService,
    private readonly config: ConfigService,
  ) {}

  /**
   * O TETO do ambiente (`SINAPSE_ARRIVAL_MODE`): OFF, OBSERVE ou ASSIST; o
   * resto vale OBSERVE. Nunca AUTO. O modo efetivo de uma filial e o menor
   * das tres camadas (`loadArrivalMode`, 8.3).
   */
  resolveMode(): SinapseArrivalMode {
    return arrivalModeFromEnv(
      this.config.get<string>(SINAPSE_ARRIVAL_MODE_ENV),
    );
  }

  async departures(
    tenantId: string,
    branchId: string,
    now: Date = new Date(),
  ): Promise<SinapseDeparturesResponseDto> {
    const c = await this.compute(tenantId, branchId, now);
    if (c.mode === 'OFF') {
      // Desligada: nada lido alem do modo, nada gravado, nada a mostrar.
      return {
        mode: 'OFF',
        basedOnNow: now.toISOString(),
        computedAt: now.toISOString(),
        expiresAt: isoPlus(now, PLAN_TTL_SEC),
        decisionId: null,
        plan: null,
        suggestion: null,
        stops: [],
        missing: ['sinapse:off'],
      };
    }
    // `null` depois de um arco ausente (8.1): a qualidade fica sem chegada.
    const arriveById = new Map<string, string | null>();
    for (const run of c.plan?.runs ?? []) {
      for (const stop of run.stops) arriveById.set(stop.id, stop.arriveAt);
    }
    const stops: SinapseStopDto[] = c.snapshot.stops.map((stop) => {
      const qualityDetail = qualityDetailOf(
        stop,
        arriveById.get(stop.id) ?? null,
        c.snapshot,
      );
      return {
        id: stop.id,
        readyAt: stop.readyAt,
        readyBasis: stop.readyBasis,
        forecastExpired: isExpiredForecast(stop, now.getTime()),
        promisedAt: stop.promisedAt,
        quality: qualityDetail.level,
        qualityDetail,
      };
    });
    return {
      mode: c.mode,
      basedOnNow: now.toISOString(),
      computedAt: c.plan?.computedAt ?? now.toISOString(),
      expiresAt: c.plan?.expiresAt ?? isoPlus(now, PLAN_TTL_SEC),
      decisionId: c.decisionId,
      plan: c.plan ? toPlanDto(c.plan, c.snapshot.couriers) : null,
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
        Math.max(nowMs, departMs - c.rules.pickupSlackSec * 1000),
      ).toISOString();
      const courier = courierById.get(run.courierId);
      const courierMs = courier?.availableAt
        ? Date.parse(courier.availableAt)
        : nowMs;
      const waiting = new Set(waitingStopIds(run, stopById, nowMs));
      const blockedBy = runBlockedBy(run, stopById, courier, waiting, nowMs);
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
        // saida" uma parada que a doca nao lista como esperada. Previsao ja
        // vencida (8.1) conta como hora desconhecida: a doca espera por ela,
        // e a cozinha ouve o mesmo — na virada do minuto a previsao presa em
        // "agora" empatava com o entregador e saia como "nao segura nada".
        const blocking =
          waiting.has(stop.id) &&
          (readyMs === null ||
            isExpiredForecast(stop, nowMs) ||
            (readyMs === latestReadyMs && readyMs > courierMs));
        hints.push({
          orderId: stop.orderId,
          deliveryId: stop.id,
          courierId: run.courierId,
          departAt: run.departAt,
          readyBy,
          runStopCount: run.stops.length,
          blocking,
          blockedBy,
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
    now: Date = new Date(),
  ): Promise<SinapseDecisionActionResponseDto> {
    const reason = overrideReason?.trim() ?? '';
    if (action === 'OVERRIDDEN' && reason.length === 0) {
      throw new BadRequestException(
        'overrideReason e obrigatorio quando a acao e OVERRIDDEN',
      );
    }
    const current = await loadArrivalMode(
      this.prisma,
      tenantId,
      branchId,
      this.config.get<string>(SINAPSE_ARRIVAL_MODE_ENV),
    );
    if (current.mode === 'OFF') {
      throw new ConflictException({
        code: SINAPSE_MODE_OFF,
        message:
          'A Sinapse esta desligada nesta filial; nenhuma resposta a sugestao e registrada.',
        limitedBy: current.limitedBy,
      });
    }
    return this.prisma.$transaction(async (tx) => {
      // Trava por filial: a leitura das aceitas e a escrita desta sao vistas
      // em sequencia por outra acao simultanea da mesma filial.
      const lockIdentity = JSON.stringify([
        'sinapse-arrival-decision-action-v1',
        tenantId,
        branchId,
      ]);
      await tx.$queryRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockIdentity}, 0)) IS NULL AS "locked"`,
      );
      const row = await tx.aiDecisionLog.findFirst({
        where: {
          id: decisionId,
          tenantId,
          branchId,
          decisionType: SINAPSE_ARRIVAL_DECISION_TYPE,
        },
        select: { id: true, createdAt: true, decisionData: true },
      });
      if (!row || !row.decisionData || typeof row.decisionData !== 'object') {
        throw new NotFoundException('Decisao nao encontrada nesta filial');
      }
      const record = row.decisionData as unknown as DecisionRecord;
      if (record.mode !== 'ASSIST') {
        throw new ConflictException({
          code: SINAPSE_DECISION_NOT_SHOWN,
          message:
            'Esta decisao foi registrada fora do modo assistido: ninguem a viu, e nao ha o que responder a ela.',
          decisionId: row.id,
          mode: record.mode ?? null,
        });
      }

      if (action === 'ACCEPTED') {
        // A mesma aceitacao de novo e o mesmo resultado, sem regravar: quem
        // aceitou primeiro continua sendo quem aceitou.
        if (record.operatorAction === 'ACCEPTED') {
          return {
            decisionId: row.id,
            operatorAction: 'ACCEPTED' as const,
            overrideReason: null,
          };
        }
        const expiresAtMs = row.createdAt.getTime() + PLAN_TTL_SEC * 1000;
        if (expiresAtMs <= now.getTime()) {
          throw new ConflictException({
            code: SINAPSE_PLAN_EXPIRED,
            message:
              'O plano desta decisao expirou; aceitar agora seria agir sobre um plano velho. Consulte as saidas de novo.',
            decisionId: row.id,
            expiredAt: new Date(expiresAtMs).toISOString(),
          });
        }
        const mine = reservedStopIds(record);
        if (mine.length > 0) {
          const accepted = await tx.aiDecisionLog.findMany({
            where: {
              tenantId,
              branchId,
              decisionType: SINAPSE_ARRIVAL_DECISION_TYPE,
              id: { not: row.id },
              createdAt: { gt: new Date(now.getTime() - PLAN_TTL_SEC * 1000) },
              decisionData: { path: ['operatorAction'], equals: 'ACCEPTED' },
            },
            select: { id: true, decisionData: true },
            orderBy: { createdAt: 'desc' },
          });
          for (const other of accepted) {
            if (!isAccepted(other.decisionData)) continue;
            const theirs = new Set(reservedStopIds(other.decisionData));
            const shared = mine.filter((id) => theirs.has(id));
            if (shared.length > 0) {
              throw new ConflictException({
                code: SINAPSE_STOPS_ALREADY_ACCEPTED,
                message:
                  'Parada desta sugestao ja esta numa sugestao aceita e ainda valida desta filial.',
                decisionId: row.id,
                acceptedDecisionId: other.id,
                stopIds: shared,
              });
            }
          }
        }
      }

      const next = withOperatorAction(
        record,
        action,
        action === 'OVERRIDDEN' ? reason : null,
      );
      await tx.aiDecisionLog.updateMany({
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
    });
  }

  // ------------------------------------------------------------------ nucleo

  /**
   * A computacao da filial, compartilhada com a chamada simultanea da mesma
   * filial e modo (doca e KDS no mesmo refetch). O `now` e o da primeira
   * chamada; a diferenca e o tempo de uma computacao em voo.
   */
  private compute(
    tenantId: string,
    branchId: string,
    now: Date,
  ): Promise<Computation> {
    // O modo e lido DENTRO da computacao compartilhada: doca e cozinha no
    // mesmo refetch fazem uma leitura de modo, um retrato e um plano.
    const key = `${tenantId}\u0000${branchId}`;
    const running = this.inFlight.get(key);
    if (running) return running;
    const started = this.computeFresh(tenantId, branchId, now);
    this.inFlight.set(key, started);
    const release = () => {
      if (this.inFlight.get(key) === started) this.inFlight.delete(key);
    };
    started.then(release, release);
    return started;
  }

  private async computeFresh(
    tenantId: string,
    branchId: string,
    now: Date,
  ): Promise<Computation> {
    const loaded = await loadArrivalMode(
      this.prisma,
      tenantId,
      branchId,
      this.config.get<string>(SINAPSE_ARRIVAL_MODE_ENV),
    );
    const mode: SinapseArrivalMode = loaded.mode;
    const rules = arrivalRulesOf(loaded.config);
    if (mode === 'OFF') {
      // O interruptor: nenhum retrato lido, nenhum plano, nenhum registro.
      return {
        mode,
        rules,
        now,
        snapshot: EMPTY_SNAPSHOT,
        plan: null,
        suggestion: null,
        decisionId: null,
      };
    }
    const snapshot = await this.data.loadBranchSnapshot(
      tenantId,
      branchId,
      now,
      {
        ...rules,
        defaultsSource: loaded.config ? 'BRANCH' : 'SYSTEM',
      },
    );
    const nowIso = now.toISOString();

    // Sem parada nao ha decisao; sem origem nao ha matriz. Nos dois casos o
    // plano e `null` e nada e registrado — registrar "nada a decidir" a cada
    // consulta so encheria o log.
    if (snapshot.stops.length === 0 || !snapshot.origin || !snapshot.matrix) {
      return {
        mode,
        rules,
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
      serviceSec: rules.serviceSec,
      units: s.units,
      // Qualidade (8.5): so restringe com ENFORCE / SEPARATE; com WARN o
      // servico anota depois de planejar (`withQualityWarnings`).
      qualityLimitSec: s.quality.qualityLimitSec,
      loadTags: s.quality.loadTags,
      incompatibleLoadTags: s.quality.incompatibleLoadTags,
      // A ATRIBUICAO MANUAL VALE (8.7, PD5): a parada ASSIGNED so sai com quem
      // a tem. Entregador fixado fora do plano (sem hora): NO_COURIER, dito.
      ...(s.pinnedCourierId ? { pinnedCourierId: s.pinnedCourierId } : {}),
    }));
    const planCouriers = snapshot.couriers.filter(
      (k): k is ArrivalCourierSnapshot & { availableAt: string } =>
        k.availableAt !== null,
    );
    const couriers: PlanCourierInput[] = planCouriers.map((k) => ({
      id: k.id,
      availableAt: k.availableAt,
      // Fato ou previsao: o planner diz quando uma previsao venceu, em vez
      // de tratar o decurso do tempo como presenca na loja. A volta
      // registrada (`returned`, 8.2) e fato.
      availableBasis: isCourierPresent(k) ? 'now' : 'returnDue',
      capacityUnits: k.capacityUnits,
      maxStops: k.maxStops,
    }));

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
        forecastExpired: s.forecastExpired,
        promisedAt: s.promisedAt,
        units: s.units,
        lat: s.position.lat,
        lng: s.position.lng,
        providerLeg: s.providerLeg,
        // Os ids de CONTEUDO dos perfis (limite, marcas, incompatibilidades):
        // a regra que muda, muda a pergunta (8.5).
        quality: s.quality.packagingIds,
        // A linha e quem a tem (8.7): a versao que a aplicacao confere e o
        // pino da atribuicao manual.
        version: s.version ?? null,
        pinnedCourierId: s.pinnedCourierId ?? null,
      })),
      // Entregador disponivel AGORA entra como 'now', nao como a hora do
      // relogio: a pergunta ("esta livre?") e a mesma a cada refetch, e a hora
      // literal mudaria o digest a cada segundo, matando o dedupe.
      // A volta registrada (`returned`) e presenca como `now`: a mesma
      // pergunta, o mesmo digest.
      couriers: snapshot.couriers.map((k) => ({
        id: k.id,
        availableAt: isCourierPresent(k) ? 'now' : k.availableAt,
        capacityUnits: k.capacityUnits,
        maxStops: k.maxStops,
      })),
      matrixSource: snapshot.matrix.source,
      // As celulas e o rotulo delas (8.6): tempos que chegaram do
      // roteirizador mudam a resposta. Matriz sem rotulo (a de antes) nao
      // tem digest proprio: coordenadas e fonte ja estao na pergunta.
      matrix: matrixDigestOf(snapshot.matrix),
      // O ESTADO do roteirizador tambem (PARTIAL, UNAVAILABLE, cota...): ele
      // vai no `dataQuality` do plano, e o registro reutilizado e a resposta
      // — sem ele na pergunta, a doca diria "buscando" com o provedor fora.
      matrixProvider: snapshot.matrixProvider.status,
      // As regras da filial (8.3) mudam a resposta: entram na pergunta.
      config: {
        timeBudgetMs: PLAN_TIME_BUDGET_MS,
        ...rules,
      },
    };

    /*
     * REGISTRO REUTILIZADO = RESPOSTA DO REGISTRO (26/09/2026). A busca
     * local tem orcamento de tempo: a mesma pergunta pode dar uma ordem
     * diferente no segundo calculo. Devolver o plano novo com o
     * `decisionId` velho deixava o operador agir sobre um plano que o
     * registro nao contem. Desde 27/09/2026 (R3-M7) o registro e procurado
     * ANTES de planejar — o digest nao depende do plano — e, quando ele
     * serve, nao se planeja. Se o gravado nao tem a forma esperada (registro
     * de outra versao), vale um plano recem-calculado — e o id continua o
     * antigo, como sempre foi.
     */
    const reusable = await this.findReusable(
      tenantId,
      branchId,
      digestInputs(inputs),
      now,
    );
    const stored = reusable ? storedRecommendation(reusable.record) : null;
    if (reusable && stored) {
      return {
        mode,
        rules,
        now,
        snapshot,
        plan: stored.plan,
        suggestion: stored.suggestion,
        decisionId: reusable.id,
      };
    }

    const planned = planRuns({
      now: nowIso,
      origin: snapshot.origin,
      stops,
      couriers,
      matrix: snapshot.matrix,
      config: {
        timeBudgetMs: PLAN_TIME_BUDGET_MS,
        waitAtStoreForReadyMaxSec: rules.waitAtStoreForReadyMaxSec,
        returnToStore: rules.returnToStore,
        seed: 1,
        // As politicas da filial (8.5, PD9): WARN nao restringe.
        enforceQualityLimit: rules.qualityLimitPolicy === 'ENFORCE',
        separateIncompatibleLoads: rules.loadCompatibilityPolicy === 'SEPARATE',
        // Horas dos motivos no relogio da filial; sem fuso, UTC (com nota
        // no retrato).
        ...(snapshot.timeZone ? { timeZone: snapshot.timeZone } : {}),
      },
    });
    // ARC_ESTIMATED por corrida, do rotulo por celula (8.1). A matriz de hoje
    // nao tem rotulo, e o plano volta como veio.
    const plan = withMatrixQuality(
      withQualityWarnings(
        withArcProvenance(
          planned,
          snapshot.matrix,
          snapshot.stops.map((s) => s.id),
        ),
        snapshot.stops,
        rules,
      ),
      snapshot,
    );
    const suggestion = deriveSuggestion(
      plan,
      snapshot.stops,
      planCouriers,
      nowIso,
      { timeZone: snapshot.timeZone, mode },
    );
    const { alternatives, ...planWithoutAlternatives } = plan;
    if (reusable) {
      return {
        mode,
        rules,
        now,
        snapshot,
        plan: planWithoutAlternatives,
        suggestion,
        decisionId: reusable.id,
      };
    }
    const record = buildDecisionRecord({
      kind: 'RUN_PLAN',
      at: nowIso,
      tenantId,
      branchId,
      inputs,
      inputsVersion: INPUTS_VERSION,
      recommendation: {
        plan: planWithoutAlternatives,
        suggestion,
        stops: recordedStops(snapshot.stops),
      },
      alternatives,
      reasons: suggestion?.reasons ?? [],
      dataQuality: {
        ...plan.dataQuality,
        missing: snapshot.missing,
        notes: [...snapshot.notes],
        quality: {
          profiles: snapshot.qualityProfiles.length,
          stopsWithProfile: snapshot.stops.filter(
            (s) => s.quality.packagingIds.length > 0,
          ).length,
          limitPolicy: rules.qualityLimitPolicy,
          loadPolicy: rules.loadCompatibilityPolicy,
        },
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
    return {
      mode,
      rules,
      now,
      snapshot,
      plan: planWithoutAlternatives,
      suggestion,
      decisionId: created.id,
    };
  }

  /**
   * O ultimo registro da filial, se tem o mesmo digest e ainda nao expirou
   * (`PLAN_TTL_SEC` contados do `createdAt`); senao `null`.
   */
  private async findReusable(
    tenantId: string,
    branchId: string,
    inputsDigest: string,
    now: Date,
  ): Promise<{ id: string; record: DecisionRecord } | null> {
    const last = await this.prisma.aiDecisionLog.findFirst({
      where: {
        tenantId,
        branchId,
        decisionType: SINAPSE_ARRIVAL_DECISION_TYPE,
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true, createdAt: true, decisionData: true },
    });
    if (!last || !last.decisionData || typeof last.decisionData !== 'object') {
      return null;
    }
    const previous = last.decisionData as unknown as DecisionRecord;
    const fresh =
      last.createdAt.getTime() + PLAN_TTL_SEC * 1000 > now.getTime();
    if (!fresh || previous.inputsDigest !== inputsDigest) return null;
    return { id: last.id, record: previous };
  }
}

/**
 * O RISCO NA CHEGADA DE UMA PARADA (8.5): o indicador puro com os perfis
 * efetivos do retrato e os ids da parada. Sem fonte de ocorrencias, a lista
 * observada e vazia — nenhuma taxa, `sampleSize` 0.
 */
export function qualityDetailOf(
  stop: ArrivalStopSnapshot,
  arriveAtP50: string | null,
  snapshot: Pick<ArrivalBranchSnapshot, 'qualityProfiles'>,
): SinapseQualityDetailDto {
  const risk = riskIndicator({
    stop: {
      readyAt: stop.readyAt,
      arriveAtP50,
      categoryIds: stop.categoryIds,
      packagingIds: stop.quality.packagingIds,
    },
    profiles: toQualityProfiles(snapshot.qualityProfiles),
    observed: [],
  });
  return {
    level: risk.level,
    source: risk.source,
    confidence: risk.confidence,
    limitMinutes: risk.limitMinutes,
    minutesAfterReady: risk.minutesAfterReady,
    sampleSize: risk.sampleSize,
    minSamples: QUALITY_DEFAULT_MIN_SAMPLES,
    observedIssueRate: risk.observedIssueRate,
    incompatibleTags: [...stop.quality.incompatibleInStop],
  };
}
