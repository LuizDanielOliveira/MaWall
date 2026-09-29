import { haversineMeters, type LatLng } from './route-optimizer';

/**
 * MATRIZ DIRECIONAL DE TEMPOS — nucleo PURO da Sinapse Chegada.
 *
 * O planejador de corridas (`run-planner.ts`) nao le coordenadas: le esta
 * matriz. Indice 0 e a origem (a loja); 1..n sao as paradas na ordem em que o
 * chamador as entregou. `durationsSec[i][j]` e o tempo estimado para ir de i
 * ate j, `metersByArc[i][j]` a distancia do mesmo arco.
 *
 * Por que DIRECIONAL, e nao um triangulo simetrico como o `route-optimizer`:
 * rua de mao unica, contorno de canteiro, retorno proibido. A->B em 2 minutos
 * e B->A em 12 sao observacoes normais numa cidade, e um otimizador que
 * assume simetria escolhe a ordem errada com confianca. Toda celula existe
 * nas duas direcoes e nada aqui espelha `[i][j]` em `[j][i]`.
 *
 * Por que a celula pode ser `null`: o provedor (Mapbox Matrix API) devolve
 * `null` quando nao encontra rota entre dois pontos (coordenada fora da rede
 * viaria, limite de servico). Zero seria "chega instantaneo" e infinito
 * seria "impossivel" — os dois inventam um fato. A ausencia fica ausente,
 * contada em `quality.missingArcs`, e quem consome decide (o planejador trata
 * como arco proibido e reporta MISSING_ARC; `mergeWithEstimates` preenche com
 * estimativa MARCADA como tal; `mergeProviderBlocks` so preenche o que o
 * provedor NAO cobriu — o `null` que ele respondeu fica `null`, rotulado
 * `unreachable`).
 */

export type MatrixSource = 'provider' | 'estimate' | 'mixed';

/*
 * PROVENIENCIA POR CELULA (V3-AI01, 27/09/2026).
 *
 * "Ausente" tinha um sentido so, e dois fatos cabiam nele: o provedor MEDIU e
 * disse que nao ha rota (evidencia: rua fechada, mao unica, ponto fora da
 * malha) ou ninguem perguntou (lacuna). `mergeWithEstimates` preenchia os
 * dois com a linha reta — a evidencia de "nao ha rota" virava um numero
 * inventado. O rotulo separa:
 *  - `provider`: o provedor respondeu com um tempo;
 *  - `unreachable`: o provedor cobriu a celula e respondeu `null`. Fica
 *    `null` (o planejador a trata como arco proibido, MISSING_ARC) e NUNCA e
 *    preenchida por estimativa;
 *  - `estimate`: ninguem mediu; entrou a estimativa geodesica, marcada;
 *  - `null` no rotulo: a diagonal (nao e arco) ou celula sem fonte nenhuma.
 */
export type CellSource = 'provider' | 'estimate' | 'unreachable';

export interface DirectionalMatrix {
  /** Numero de pontos (origem + paradas). As duas matrizes sao size x size. */
  size: number;
  durationsSec: (number | null)[][];
  metersByArc: (number | null)[][];
  source: MatrixSource;
  /** ISO de quando a matriz foi calculada; entra na versao das entradas do plano. */
  computedAt: string;
  /**
   * Rotulo de cada celula (`CellSource`), size x size. OPCIONAL: so
   * `mergeProviderBlocks` o preenche; as fabricas anteriores
   * (`fromProviderMatrix`, `fromHaversineEstimate`, `mergeWithEstimates`)
   * continuam sem ele, e quem le trata a ausencia como "sem proveniencia por
   * celula" — nunca como "tudo do provedor".
   */
  cellSource?: (CellSource | null)[][];
  quality: {
    /** Arcos (fora da diagonal) sem tempo de viagem. */
    missingArcs: number;
    /** Arcos cujo tempo veio de estimativa geodesica, nao do provedor. */
    estimatedArcs: number;
    /**
     * Arcos que o provedor COBRIU e declarou sem rota. Subconjunto de
     * `missingArcs`; opcional como `cellSource` (so existe com rotulo).
     */
    unreachableArcs?: number;
  };
}

/**
 * Um bloco de resposta do provedor (a Matrix API aceita `sources` e
 * `destinations` para pedir so um recorte). Os indices sao os da matriz
 * COMPLETA (0 = origem). `durations[a][b]` e o tempo de `sources[a]` ate
 * `destinations[b]`; `null` ali e o provedor dizendo "sem rota" — a celula
 * esta COBERTA.
 */
export interface ProviderMatrixBlock {
  sources: number[];
  destinations: number[];
  durations: (number | null)[][];
  distances?: (number | null)[][] | null;
  computedAt?: string;
}

/** Forma devolvida pela Matrix API: `durations` em segundos, `distances` em metros. */
export interface ProviderMatrixPayload {
  durations: (number | null)[][];
  distances?: (number | null)[][] | null;
  computedAt?: string;
}

export interface HaversineEstimateOptions {
  /** Velocidade media efetiva (km/h). */
  speedKmh: number;
  /** Sinuosidade: rua real ~ fator x linha reta. */
  detourFactor: number;
  computedAt?: string;
}

/**
 * Normaliza uma celula vinda de fora. Aceita apenas numero finito e nao
 * negativo; qualquer outra coisa (null, undefined, NaN, Infinity, negativo,
 * string) vira `null`. Um provedor que mandasse `-1` como sentinela de "nao
 * ha rota" nao pode entrar como um minuto negativo de viagem.
 */
function normalizeCell(value: unknown): number | null {
  if (typeof value !== 'number') return null;
  if (!Number.isFinite(value) || value < 0) return null;
  return value;
}

function assertSquare(rows: unknown[][], label: string): number {
  const size = rows.length;
  for (let i = 0; i < size; i++) {
    const row = rows[i];
    if (!Array.isArray(row) || row.length !== size) {
      throw new Error(
        `directional-matrix: ${label} precisa ser quadrada (${size} x ${size}); linha ${i} tem ${
          Array.isArray(row) ? row.length : 'nada'
        }`,
      );
    }
  }
  return size;
}

function countMissing(cells: (number | null)[][]): number {
  let missing = 0;
  const size = cells.length;
  for (let i = 0; i < size; i++) {
    for (let j = 0; j < size; j++) {
      if (i !== j && cells[i][j] === null) missing += 1;
    }
  }
  return missing;
}

/**
 * Matriz a partir da resposta do provedor. Celula invalida vira `null` e e
 * contada; a diagonal nao conta (nao existe viagem de um ponto para ele
 * mesmo). `distances` e opcional na API (so vem com `annotations=distance`):
 * sem ela, `metersByArc` e todo `null` — o plano continua, so nao mostra
 * metros.
 */
export function fromProviderMatrix(
  payload: ProviderMatrixPayload,
): DirectionalMatrix {
  const size = assertSquare(payload.durations, 'durations');
  const durationsSec = payload.durations.map((row) => row.map(normalizeCell));
  let metersByArc: (number | null)[][];
  if (payload.distances) {
    const distanceSize = assertSquare(payload.distances, 'distances');
    if (distanceSize !== size) {
      throw new Error(
        `directional-matrix: distances (${distanceSize}) e durations (${size}) com tamanhos diferentes`,
      );
    }
    metersByArc = payload.distances.map((row) => row.map(normalizeCell));
  } else {
    metersByArc = durationsSec.map((row) => row.map(() => null));
  }
  return {
    size,
    durationsSec,
    metersByArc,
    source: 'provider',
    computedAt: payload.computedAt ?? new Date().toISOString(),
    quality: { missingArcs: countMissing(durationsSec), estimatedArcs: 0 },
  };
}

/**
 * Estimativa geodesica completa (haversine x sinuosidade / velocidade). E
 * SIMETRICA por construcao — a linha reta nao sabe de mao unica — e por isso
 * e marcada `estimate`: serve de piso quando o provedor nao respondeu, nunca
 * como se fosse observacao de rua. Sem arco ausente: todo par tem um numero.
 */
export function fromHaversineEstimate(
  points: LatLng[],
  options: HaversineEstimateOptions,
): DirectionalMatrix {
  if (!(options.speedKmh > 0) || !(options.detourFactor > 0)) {
    throw new Error(
      'directional-matrix: speedKmh e detourFactor precisam ser positivos',
    );
  }
  const size = points.length;
  const metersPerSec = (options.speedKmh * 1000) / 3600;
  const durationsSec: (number | null)[][] = [];
  const metersByArc: (number | null)[][] = [];
  for (let i = 0; i < size; i++) {
    const durationRow: (number | null)[] = [];
    const meterRow: (number | null)[] = [];
    for (let j = 0; j < size; j++) {
      if (i === j) {
        durationRow.push(0);
        meterRow.push(0);
        continue;
      }
      const roadMeters =
        haversineMeters(points[i], points[j]) * options.detourFactor;
      meterRow.push(roadMeters);
      durationRow.push(roadMeters / metersPerSec);
    }
    durationsSec.push(durationRow);
    metersByArc.push(meterRow);
  }
  return {
    size,
    durationsSec,
    metersByArc,
    source: 'estimate',
    computedAt: options.computedAt ?? new Date().toISOString(),
    quality: { missingArcs: 0, estimatedArcs: size * (size - 1) },
  };
}

/**
 * Preenche as celulas ausentes do provedor com a estimativa. Cada celula
 * preenchida e contada em `estimatedArcs`; a fonte vira `mixed` se ao menos
 * uma foi preenchida. Se nada faltava, a matriz volta como veio (dizer
 * `mixed` sem nenhuma estimativa dentro seria rotulo falso). Celula ausente
 * nas duas fontes continua ausente — nao ha de onde tirar um numero.
 *
 * `computedAt` e o do provedor: e ele que envelhece (transito), a geodesia
 * nao muda.
 */
export function mergeWithEstimates(
  provider: DirectionalMatrix,
  estimate: DirectionalMatrix,
): DirectionalMatrix {
  if (provider.size !== estimate.size) {
    throw new Error(
      `directional-matrix: provedor (${provider.size}) e estimativa (${estimate.size}) com tamanhos diferentes`,
    );
  }
  const size = provider.size;
  let estimatedArcs = provider.quality.estimatedArcs;
  const durationsSec: (number | null)[][] = [];
  const metersByArc: (number | null)[][] = [];
  for (let i = 0; i < size; i++) {
    const durationRow: (number | null)[] = [];
    const meterRow: (number | null)[] = [];
    for (let j = 0; j < size; j++) {
      const own = provider.durationsSec[i][j];
      if (own !== null || i === j) {
        durationRow.push(own);
        meterRow.push(provider.metersByArc[i][j]);
        continue;
      }
      const filled = estimate.durationsSec[i][j];
      durationRow.push(filled);
      // Metros seguem a mesma fonte do tempo: misturar metros do provedor com
      // tempo estimado daria um arco com duas historias.
      meterRow.push(filled === null ? null : estimate.metersByArc[i][j]);
      if (filled !== null) estimatedArcs += 1;
    }
    durationsSec.push(durationRow);
    metersByArc.push(meterRow);
  }
  const filledAny = estimatedArcs > provider.quality.estimatedArcs;
  return {
    size,
    durationsSec,
    metersByArc,
    source: filledAny ? 'mixed' : provider.source,
    computedAt: provider.computedAt,
    quality: { missingArcs: countMissing(durationsSec), estimatedArcs },
  };
}

function assertBlockIndex(index: unknown, size: number, label: string): void {
  if (
    typeof index !== 'number' ||
    !Number.isInteger(index) ||
    index < 0 ||
    index >= size
  ) {
    throw new Error(
      `directional-matrix: bloco do provedor com ${label} ${String(index)} fora da matriz (${size} pontos)`,
    );
  }
}

function assertBlockShape(
  rows: unknown,
  sources: number,
  destinations: number,
  label: string,
): (number | null)[][] {
  if (
    !Array.isArray(rows) ||
    rows.length !== sources ||
    rows.some((row) => !Array.isArray(row) || row.length !== destinations)
  ) {
    throw new Error(
      `directional-matrix: ${label} do bloco precisa ser ${sources} x ${destinations} (sources x destinations)`,
    );
  }
  return rows as (number | null)[][];
}

/**
 * Junta blocos de resposta do provedor sobre a estimativa geodesica, SEM
 * transformar evidencia em estimativa (V3-AI01):
 *  - celula COBERTA por um bloco com numero -> `provider` (tempo e metros do
 *    bloco; sem `distances`, metros `null` — nunca os da estimativa);
 *  - celula COBERTA com `null` (ou valor invalido) -> continua `null` e vira
 *    `unreachable`. A estimativa NAO a preenche: o provedor disse que nao ha
 *    rota, e a linha reta nao sabe disso;
 *  - celula NAO coberta -> a estimativa, rotulada `estimate` (ou `null` sem
 *    rotulo, se nem a estimativa tem numero);
 *  - diagonal: 0, rotulo `null` (nao e arco).
 * Duas coberturas da mesma celula: vale o bloco POSTERIOR na lista (o
 * chamador passa do mais antigo para o mais novo). As contagens saem das
 * celulas finais, cada uma contada uma vez.
 *
 * `computedAt`: o mais recente entre os blocos (a matriz mudou quando o
 * ultimo bloco chegou — e isso que precisa mudar a versao das entradas do
 * plano); sem bloco datado, o da estimativa. A base PRECISA ser estimativa
 * (`source: 'estimate'`): uma matriz do provedor passada aqui sairia com as
 * celulas dela rotuladas como estimativa, que e o rotulo falso que esta
 * funcao existe para impedir. `mergeWithEstimates` continua existindo para
 * quem ja o usa.
 */
export function mergeProviderBlocks(
  estimate: DirectionalMatrix,
  blocks: readonly ProviderMatrixBlock[],
): DirectionalMatrix {
  if (estimate.source !== 'estimate') {
    throw new Error(
      `directional-matrix: mergeProviderBlocks precisa de uma base estimada (source 'estimate'), recebeu '${estimate.source}'`,
    );
  }
  const size = estimate.size;
  const durationsSec: (number | null)[][] = [];
  const metersByArc: (number | null)[][] = [];
  const cellSource: (CellSource | null)[][] = [];
  for (let i = 0; i < size; i++) {
    const durationRow: (number | null)[] = [];
    const meterRow: (number | null)[] = [];
    const sourceRow: (CellSource | null)[] = [];
    for (let j = 0; j < size; j++) {
      if (i === j) {
        durationRow.push(0);
        meterRow.push(0);
        sourceRow.push(null);
        continue;
      }
      const filled = normalizeCell(estimate.durationsSec[i]?.[j]);
      durationRow.push(filled);
      meterRow.push(
        filled === null ? null : normalizeCell(estimate.metersByArc[i]?.[j]),
      );
      sourceRow.push(filled === null ? null : 'estimate');
    }
    durationsSec.push(durationRow);
    metersByArc.push(meterRow);
    cellSource.push(sourceRow);
  }

  let computedAt: string | null = null;
  let computedAtMs = Number.NEGATIVE_INFINITY;
  for (const block of blocks) {
    for (const index of block.sources) assertBlockIndex(index, size, 'source');
    for (const index of block.destinations) {
      assertBlockIndex(index, size, 'destination');
    }
    const durations = assertBlockShape(
      block.durations,
      block.sources.length,
      block.destinations.length,
      'durations',
    );
    const distances = block.distances
      ? assertBlockShape(
          block.distances,
          block.sources.length,
          block.destinations.length,
          'distances',
        )
      : null;
    block.sources.forEach((i, a) => {
      block.destinations.forEach((j, b) => {
        if (i === j) return;
        const seconds = normalizeCell(durations[a][b]);
        durationsSec[i][j] = seconds;
        metersByArc[i][j] =
          seconds === null || !distances
            ? null
            : normalizeCell(distances[a][b]);
        cellSource[i][j] = seconds === null ? 'unreachable' : 'provider';
      });
    });
    const blockMs =
      typeof block.computedAt === 'string'
        ? Date.parse(block.computedAt)
        : Number.NaN;
    if (Number.isFinite(blockMs) && blockMs > computedAtMs) {
      computedAtMs = blockMs;
      computedAt = block.computedAt ?? null;
    }
  }

  let providerArcs = 0;
  let estimatedArcs = 0;
  let unreachableArcs = 0;
  for (const row of cellSource) {
    for (const label of row) {
      if (label === 'provider') providerArcs += 1;
      else if (label === 'estimate') estimatedArcs += 1;
      else if (label === 'unreachable') unreachableArcs += 1;
    }
  }
  const answered = providerArcs + unreachableArcs;
  const source: MatrixSource =
    answered === 0 ? 'estimate' : estimatedArcs === 0 ? 'provider' : 'mixed';
  return {
    size,
    durationsSec,
    metersByArc,
    source,
    computedAt: computedAt ?? estimate.computedAt,
    cellSource,
    quality: {
      missingArcs: countMissing(durationsSec),
      estimatedArcs,
      unreachableArcs,
    },
  };
}

/**
 * Leitura segura de um arco: `null` quando ausente ou fora da matriz. O
 * planejador so le por aqui — nunca indexa `durationsSec` direto — para que
 * um indice errado seja arco ausente (reportado) e nao `undefined` somado
 * como NaN.
 */
export function arcDurationSec(
  matrix: DirectionalMatrix,
  from: number,
  to: number,
): number | null {
  if (from === to) return 0;
  const row = matrix.durationsSec[from];
  if (!row) return null;
  const cell = row[to];
  return typeof cell === 'number' ? cell : null;
}

export function arcMeters(
  matrix: DirectionalMatrix,
  from: number,
  to: number,
): number | null {
  if (from === to) return 0;
  const row = matrix.metersByArc[from];
  if (!row) return null;
  const cell = row[to];
  return typeof cell === 'number' ? cell : null;
}

/**
 * O rotulo de um arco, ou `null` quando a matriz nao tem rotulo por celula,
 * quando e a diagonal, quando o indice esta fora, ou quando a celula nao tem
 * fonte. Quem conta proveniencia so conta o que esta rotulado: matriz sem
 * `cellSource` nao vira "tudo estimado" nem "tudo do provedor".
 */
export function arcSource(
  matrix: DirectionalMatrix,
  from: number,
  to: number,
): CellSource | null {
  if (from === to || !matrix.cellSource) return null;
  const row = matrix.cellSource[from];
  if (!row) return null;
  const label = row[to];
  return label === 'provider' || label === 'estimate' || label === 'unreachable'
    ? label
    : null;
}
