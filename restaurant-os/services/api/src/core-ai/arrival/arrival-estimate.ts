import { isoFromMs, parseIsoMs, type PrepForecast } from './prep-forecast';

/**
 * ESTIMATIVA DE CHEGADA — nucleo PURO da Sinapse Chegada.
 *
 * Encadeia, nesta ordem e sem repetir nenhum trecho: pronto na cozinha ->
 * entregador disponivel -> folga de coleta -> deslocamento -> atendimento na
 * porta. O resultado e uma linha do tempo com duas trilhas (mediana e P80) e
 * a decomposicao em componentes, para o painel explicar "chega 18:40 porque
 * a cozinha libera 18:20, o entregador volta 18:25 e o trajeto leva 12".
 *
 * `holdSec` e DERIVADO (`departAt - readyAt`): e quanto o alimento espera
 * depois de pronto. Ele nunca entra na soma da chegada — a chegada e
 * `departAt + travelSec + serviceSec`, e `departAt` ja contem a espera. Somar
 * `holdSec` de novo contaria a mesma espera duas vezes; o spec guarda isso.
 *
 * AUSENCIA NAO VIRA ZERO. Sem entregador com hora de disponibilidade, sem
 * trajeto ou sem prontidao, o campo derivado fica `null` e o nome do que
 * faltou vai para `missing`. Um "chega em 12 min" calculado com trajeto zero
 * porque a matriz nao respondeu e uma mentira que o operador repete ao
 * telefone.
 *
 * `readyAt` (override) e um FATO — o pedido ja esta pronto — e vence a
 * previsao. Uma prontidao no passado nao gera preparo negativo: o que falta
 * preparar e 0 e a saida nunca e estimada para antes de `now`.
 */

export type TravelSource = 'matrix' | 'estimate' | null;

export interface ArrivalEstimateInput {
  now: string;
  /** Saida de `forecastPrep`; `null` quando nao ha previsao de cozinha. */
  prep: PrepForecast | null;
  /** Fato: pedido ja pronto (hora real). Quando presente, vence `prep`. */
  readyAt?: string | null;
  collectWindow: {
    /** Agora, ou o `returnDueAt` da corrida atual; `null` = ninguem com hora conhecida. */
    courierAvailableAt: string | null;
    /** Folga de coleta configurada (conferir, embalar, sair). */
    pickupSlackSec: number;
  };
  /** `null` = trajeto desconhecido (matriz sem resposta); nunca 0 por ausencia. */
  travelSec: number | null;
  travelSource?: TravelSource;
  /** Tempo parado na porta (estacionar, entregar, cobrar). */
  serviceSec: number;
}

export interface ArrivalComponents {
  /** Segundos de `now` ate pronto (mediana); 0 quando ja esta pronto. */
  prepSec: number | null;
  /** Segundos que o alimento pronto espera pelo entregador (0 quando ele ja esta la). */
  waitForCourierSec: number | null;
  pickupSlackSec: number | null;
  travelSec: number | null;
  serviceSec: number | null;
}

export interface ArrivalEstimate {
  readyAtP50: string | null;
  readyAtP80: string | null;
  /** Saida da loja pela mediana: max(pronto, entregador, agora) + folga. */
  departAt: string | null;
  departAtP80: string | null;
  arriveAtP50: string | null;
  arriveAtP80: string | null;
  /** `departAt - readyAtP50` (mediana). Inclui espera ja decorrida quando o pedido esta pronto ha tempo. */
  holdSec: number | null;
  components: ArrivalComponents;
  /** Origem de cada trecho ("prep:observed", "readyAt:observed", "travel:matrix"...). */
  basis: string[];
  /** Nomes dos campos indispensaveis que faltaram. */
  missing: string[];
}

function finiteNonNegative(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

export function estimateArrival(input: ArrivalEstimateInput): ArrivalEstimate {
  const nowMs = parseIsoMs(input.now, 'now');
  const basis: string[] = [];
  const missing: string[] = [];

  // Prontidao: fato (override) vence previsao.
  let readyP50Ms: number | null = null;
  let readyP80Ms: number | null = null;
  if (input.readyAt) {
    readyP50Ms = parseIsoMs(input.readyAt, 'readyAt');
    readyP80Ms = readyP50Ms;
    basis.push(readyP50Ms <= nowMs ? 'readyAt:observed' : 'readyAt:scheduled');
  } else if (input.prep) {
    readyP50Ms = parseIsoMs(input.prep.readyAtP50, 'prep.readyAtP50');
    readyP80Ms = Math.max(
      readyP50Ms,
      parseIsoMs(input.prep.readyAtP80, 'prep.readyAtP80'),
    );
    basis.push(`prep:${input.prep.basis}`);
  } else {
    missing.push('readyAt');
  }

  const courierMs =
    input.collectWindow.courierAvailableAt !== null
      ? parseIsoMs(
          input.collectWindow.courierAvailableAt,
          'collectWindow.courierAvailableAt',
        )
      : null;
  if (courierMs === null) missing.push('courierAvailableAt');
  else basis.push('courier:availableAt');

  const slackSec = finiteNonNegative(input.collectWindow.pickupSlackSec)
    ? input.collectWindow.pickupSlackSec
    : null;
  if (slackSec === null) missing.push('pickupSlackSec');

  const travelSec = finiteNonNegative(input.travelSec) ? input.travelSec : null;
  if (travelSec === null) missing.push('travelSec');
  else basis.push(`travel:${input.travelSource ?? 'unknown'}`);

  const serviceSec = finiteNonNegative(input.serviceSec)
    ? input.serviceSec
    : null;
  if (serviceSec === null) missing.push('serviceSec');
  else basis.push('service:configured');

  const prepSec =
    readyP50Ms === null
      ? null
      : Math.max(0, Math.round((readyP50Ms - nowMs) / 1000));

  // Saida: ninguem sai antes de estar pronto, antes do entregador chegar ou
  // antes de agora. A folga de coleta entra UMA vez, depois desse maximo.
  let departP50Ms: number | null = null;
  let departP80Ms: number | null = null;
  let waitForCourierSec: number | null = null;
  if (readyP50Ms !== null && readyP80Ms !== null && courierMs !== null) {
    const courierEffectiveMs = Math.max(courierMs, nowMs);
    const readyEffectiveP50Ms = Math.max(readyP50Ms, nowMs);
    const readyEffectiveP80Ms = Math.max(readyP80Ms, nowMs);
    waitForCourierSec = Math.max(
      0,
      Math.round((courierEffectiveMs - readyEffectiveP50Ms) / 1000),
    );
    if (slackSec !== null) {
      departP50Ms =
        Math.max(readyEffectiveP50Ms, courierEffectiveMs) + slackSec * 1000;
      departP80Ms =
        Math.max(readyEffectiveP80Ms, courierEffectiveMs) + slackSec * 1000;
    }
  }

  const holdSec =
    departP50Ms !== null && readyP50Ms !== null
      ? Math.round((departP50Ms - readyP50Ms) / 1000)
      : null;

  const legSec =
    travelSec !== null && serviceSec !== null ? travelSec + serviceSec : null;
  const arriveP50Ms =
    departP50Ms !== null && legSec !== null
      ? departP50Ms + legSec * 1000
      : null;
  const arriveP80Ms =
    departP80Ms !== null && legSec !== null
      ? departP80Ms + legSec * 1000
      : null;

  return {
    readyAtP50: readyP50Ms === null ? null : isoFromMs(readyP50Ms),
    readyAtP80: readyP80Ms === null ? null : isoFromMs(readyP80Ms),
    departAt: departP50Ms === null ? null : isoFromMs(departP50Ms),
    departAtP80: departP80Ms === null ? null : isoFromMs(departP80Ms),
    arriveAtP50: arriveP50Ms === null ? null : isoFromMs(arriveP50Ms),
    arriveAtP80: arriveP80Ms === null ? null : isoFromMs(arriveP80Ms),
    holdSec,
    components: {
      prepSec,
      waitForCourierSec,
      pickupSlackSec: slackSec,
      travelSec,
      serviceSec,
    },
    basis,
    missing,
  };
}
