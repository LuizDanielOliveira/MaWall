import studioMaterialTokens from './studio-materials/operational-marker.json';
import type { SalonSceneObjectSignal, SalonTableTelemetry } from './SalonLiveScene';
import type { SalonViewMode } from './salon-view-model';
import { normalizeFloorObjectType } from './floor-object-types';

/** Three materials accept concrete colors, never the DOM telemetry's CSS vars. */
const STATE_HEX: Record<SalonTableTelemetry['stateKey'], string> = {
  free: studioMaterialTokens.stateHexFree, occupied: studioMaterialTokens.stateHexOccupied, waiting: studioMaterialTokens.stateHexWaiting, producing: studioMaterialTokens.stateHexProducing,
  ready: studioMaterialTokens.stateHexReady, payment: studioMaterialTokens.stateHexPayment, cleaning: studioMaterialTokens.stateHexCleaning, blocked: studioMaterialTokens.stateHexBlocked, attention: studioMaterialTokens.stateHexAttention,
};

export function studioOperationalTone(info: SalonTableTelemetry | undefined, mode: SalonViewMode | undefined, fallback = studioMaterialTokens.studioOperationalTone): string {
  if (!info) return fallback;
  if (mode === 'xray' && info.riskLevel !== 'calm') return info.riskLevel === 'attention' ? studioMaterialTokens.studioOperationalTone2 : studioMaterialTokens.stateHexAttention;
  if (mode === 'heatmap') {
    const heat = Number.isFinite(info.heat) ? Math.min(1, Math.max(0, info.heat)) : 0;
    const from = heat < .5 ? [83, 202, 154] : [233, 174, 70];
    const to = heat < .5 ? [233, 174, 70] : [243, 106, 103];
    const mix = heat < .5 ? heat * 2 : (heat - .5) * 2;
    return '#' + from.map((channel, index) => Math.round(channel + (to[index] - channel) * mix).toString(16).padStart(2, '0')).join('');
  }
  return STATE_HEX[info.stateKey] ?? fallback;
}

/**
 * UM SINAL POR AREA, ANCORADO NA PECA CERTA.
 *
 * O texto que aparece no rotulo de estacao NAO e daquela peca: e o agregado do
 * salao inteiro por familia, calculado uma vez em `buildAreaSignals`. O mapa
 * por objeto (`byObject`) e montado a partir do MESMO agregado, so que com a
 * chave de cada movel — ou seja, tambem nao e atribuicao individual.
 *
 * Enquanto todo movel de uma familia recebia esse texto, a captura do Luiz
 * mostrava a pia, a geladeira, a bancada e a cozinha de pizzaria repetindo
 * "1 · 1 em preparo, 0 pronto(s)" byte a byte, e uma porta de vidro anunciando
 * "28 lugares livres no salao". A quantidade de texto na tela passava a
 * depender de quantos moveis de cozinha o dono desenhou, nao do que esta
 * acontecendo no restaurante.
 *
 * Regra atual: por SALA e por FAMILIA, no maximo UMA peca — a ancora — carrega
 * o agregado. Porta e entrada saem da lista: uma porta nao tem lotacao, o
 * salao tem, e esse numero continua na faixa de sinais do cockpit.
 */
export type StationSignalFamily = 'bar' | 'kitchen' | 'cashier';
const STATION_SIGNAL_FAMILIES: ReadonlySet<string> = new Set<StationSignalFamily>(['bar', 'kitchen', 'cashier']);

/** As quatro chaves que `buildAreaSignals` produz; `entrance` nunca e lida aqui. */
type StationSignalSource = Readonly<Partial<Record<StationSignalFamily | 'entrance', SalonSceneObjectSignal>>>;

/**
 * O minimo que a regra precisa saber de um movel. Deliberadamente um formato
 * proprio, e nao `StudioObject`: assim a decisao e testavel sem three, sem
 * React e sem montar um documento inteiro.
 */
export type StationSignalCandidate = Readonly<{
  id: string;
  /** Familia visual do movel (`appearance.kind`). */
  kind: string;
  /** Tipo canonico da planta. `reception` tambem chega com kind 'cashier'. */
  type?: string | null;
  /** Pegada no piso em cm: largura x profundidade. */
  width: number;
  height: number;
  /** Salas diferentes nunca disputam a mesma ancora. */
  roomId?: string;
}>;

function signalFamily(object: StationSignalCandidate): StationSignalFamily | undefined {
  if (!STATION_SIGNAL_FAMILIES.has(object.kind)) return undefined;
  // `reception` e `cashier` compartilham o kind (kindFor, em
  // salon-studio-model.ts). Quem fala pelo caixa e o caixa: a recepcao nao
  // recebe pagamento, e area maior nao a transforma num.
  if (object.kind === 'cashier' && normalizeFloorObjectType(object.type ?? 'cashier').type !== 'cashier') return undefined;
  return object.kind as StationSignalFamily;
}

/**
 * Escolhe, por sala e por familia, o unico movel que carrega o agregado.
 *
 * A ancora e a peca de MAIOR pegada no chao: numa cozinha desenhada com pia,
 * geladeira, bancada e fogao, quem o operador procura com os olhos e o volume
 * grande. Empate de area desempata por id — nao por ordem de leitura — para a
 * tela nao dancar entre dois quadros iguais.
 *
 * Sala sem nenhum movel daquela familia simplesmente nao aparece no mapa: um
 * '0' ou um '—' flutuando no vazio seria dado inventado.
 */
export function studioStationSignalAnchors(objects: readonly StationSignalCandidate[]): ReadonlyMap<string, StationSignalFamily> {
  const best = new Map<string, StationSignalCandidate>();
  for (const object of objects) {
    const family = signalFamily(object);
    if (!family) continue;
    const key = `${object.roomId ?? ''}\u0000${family}`;
    const current = best.get(key);
    if (!current) { best.set(key, object); continue; }
    const area = object.width * object.height, currentArea = current.width * current.height;
    if (area > currentArea || (area === currentArea && object.id < current.id)) best.set(key, object);
  }
  const anchors = new Map<string, StationSignalFamily>();
  for (const object of best.values()) anchors.set(object.id, signalFamily(object)!);
  return anchors;
}

/**
 * O sinal que este movel deve mostrar, ou nada.
 *
 * `anchors` vem de `studioStationSignalAnchors`. Sem ele a funcao ainda
 * responde pela familia — e o que mantem o rotulo de pe enquanto a cena nao
 * passa a lista da sala —, mas porta e entrada ja calam em qualquer caso.
 */
export function studioOperationalStationSignal(
  id: string,
  kind: string,
  byObject?: ReadonlyMap<string, SalonSceneObjectSignal>,
  byStation?: StationSignalSource,
  anchors?: ReadonlyMap<string, StationSignalFamily>,
): SalonSceneObjectSignal | undefined {
  if (!STATION_SIGNAL_FAMILIES.has(kind)) return undefined;
  const family = anchors ? anchors.get(id) : kind as StationSignalFamily;
  if (!family) return undefined;
  return byObject?.get(id) ?? byStation?.[family];
}
