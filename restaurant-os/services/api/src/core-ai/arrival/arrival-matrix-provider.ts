import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { QuoteQuotaStore } from '../../common/quota-window.store';
import type { ProviderMatrixBlock } from '../routing/directional-matrix';
import type { LatLng } from '../routing/route-optimizer';

/**
 * A MATRIZ DO ROTEIRIZADOR, FORA DO CAMINHO DO GET (Entregas V3 8.6,
 * V3-AI01 e V3-AI02).
 *
 * Ate aqui a matriz de producao era estimativa geodesica simetrica: rua de
 * mao unica nunca chegava ao plano. Este adaptador pede ao Mapbox Matrix os
 * tempos DIRIGIDOS (perfil `driving`, de CARRO; para a moto e estimativa, e a
 * tela diz isso) e guarda cada celula em cache por filial. A doca nunca
 * espera o provedor:
 *  - `view()` e sincrona: devolve as celulas que o cache ja tem e o estado do
 *    provedor; o retrato completa o resto com estimativa ROTULADA;
 *  - `view()` dispara `refresh()` em segundo plano quando falta celula; a
 *    proxima consulta ve as celulas novas, o digest da matriz muda e uma
 *    decisao nova e gravada.
 *
 * O provedor cobra por ELEMENTO (origem x destino). Nada e chamado sem:
 *  - a filial ter pedido (`MAPBOX`) com orcamento diario > 0;
 *  - o teto global por minuto do ambiente > 0 (padrao 0 = desligado);
 *  - `MAPBOX_TOKEN`;
 *  - a RESERVA atomica dos elementos nos dois contadores, antes da chamada.
 *
 * Falha nunca vira numero. O `null` que o provedor respondeu e celula SEM
 * ROTA (o plano a trata como arco proibido); o que ninguem mediu e estimativa
 * rotulada; `fallback_speed` NUNCA e enviado (ele transformaria "sem rota" em
 * estimativa silenciosa). 429 abre o circuito pelo `Retry-After` (60 s a
 * 15 min); tres falhas seguidas abrem por 60 s, dobrando ate 15 min, e o
 * meio-aberto deixa passar UMA sonda. Rede e 5xx tem UMA retentativa com
 * espera sorteada; prazo estourado e 4xx nunca sao repetidos.
 */

export type MatrixProviderName = 'OFF' | 'MAPBOX';

export type MatrixProviderStatus =
  | 'DISABLED'
  | 'OK'
  | 'PARTIAL'
  | 'UNAVAILABLE'
  | 'QUOTA_EXHAUSTED'
  | 'CIRCUIT_OPEN';

export interface BranchMatrixSettings {
  provider: MatrixProviderName;
  dailyElementBudget: number;
}

export interface MatrixProviderState {
  status: MatrixProviderStatus;
  /** Por que esta desligado: a filial, o teto do ambiente ou o token. */
  disabledBy: 'BRANCH' | 'ENV' | 'TOKEN' | null;
  /** Ate quando o circuito ou a cota seguram as chamadas. */
  until: string | null;
  /** Idade da celula mais velha em uso, em segundos. */
  oldestCellAgeSec: number | null;
  /** O perfil pedido: carro. Para a moto e estimativa. */
  profile: 'driving';
}

export interface MatrixView {
  /** Uma celula por bloco, na numeracao da matriz (0 = loja). */
  blocks: ProviderMatrixBlock[];
  state: MatrixProviderState;
}

export interface MatrixHttpResponse {
  status: number;
  body: unknown;
  /** Chaves em minusculas. */
  headers: Record<string, string>;
}

/** Erro de transporte: `timeout` distingue o prazo estourado da rede. */
export class MatrixTransportError extends Error {
  constructor(readonly timeout: boolean) {
    super(timeout ? 'matrix: prazo estourado' : 'matrix: falha de rede');
  }
}

export interface MatrixHttpTransport {
  get(url: string, timeoutMs: number): Promise<MatrixHttpResponse>;
}

/** Relogio, espera e sorteio injetaveis (teste sem relogio de parede). */
export interface MatrixClock {
  now(): number;
  sleep(ms: number): Promise<void>;
  random(): number;
}

export const SINAPSE_MATRIX_TRANSPORT = Symbol('SINAPSE_MATRIX_TRANSPORT');
export const SINAPSE_MATRIX_QUOTA_STORE = Symbol('SINAPSE_MATRIX_QUOTA_STORE');
export const SINAPSE_MATRIX_CLOCK = Symbol('SINAPSE_MATRIX_CLOCK');
export const SINAPSE_MATRIX_MAX_ELEMENTS_PER_MINUTE_ENV =
  'SINAPSE_MATRIX_MAX_ELEMENTS_PER_MINUTE';

/** Limite de coordenadas por pedido do Matrix (perfil driving). */
export const MATRIX_COORDINATE_LIMIT = 25;
export const MATRIX_TIMEOUT_MS = 6_000;
export const MATRIX_CELL_TTL_MS = 60 * 60_000;
export const MATRIX_CIRCUIT_BASE_MS = 60_000;
export const MATRIX_CIRCUIT_MAX_MS = 15 * 60_000;
export const MATRIX_FAILURES_TO_OPEN = 3;
export const MATRIX_PROCESS_CONCURRENCY = 2;
const MATRIX_RETRY_JITTER_MS = [250, 750] as const;
const MATRIX_CACHE_MAX_CELLS = 50_000;
const DAY_MS = 24 * 60 * 60_000;
const MINUTE_MS = 60_000;
const MAPBOX_MATRIX_URL =
  'https://api.mapbox.com/directions-matrix/v1/mapbox/driving/';

const REAL_CLOCK: MatrixClock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  random: () => Math.random(),
};

class FetchMatrixTransport implements MatrixHttpTransport {
  async get(url: string, timeoutMs: number): Promise<MatrixHttpResponse> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, { signal: controller.signal });
      const text = await response.text();
      let body: unknown = null;
      try {
        body = JSON.parse(text);
      } catch {
        body = null;
      }
      const retryAfter = response.headers.get('retry-after');
      return {
        status: response.status,
        body,
        headers: retryAfter ? { 'retry-after': retryAfter } : {},
      };
    } catch {
      throw new MatrixTransportError(controller.signal.aborted);
    } finally {
      clearTimeout(timer);
    }
  }
}

interface CachedCell {
  durationSec: number | null;
  meters: number | null;
  atMs: number;
}

interface MatrixRequest {
  /** Indices (na matriz inteira) das coordenadas deste pedido. */
  points: number[];
  /** Posicoes, em `points`, das origens e dos destinos; `null` = todas. */
  sources: number[] | null;
  destinations: number[] | null;
  elements: number;
}

type RefreshOutcome = Exclude<MatrixProviderStatus, 'DISABLED' | 'PARTIAL'>;

function pointKey(point: LatLng): string {
  return `${point.lat.toFixed(4)},${point.lng.toFixed(4)}`;
}

/**
 * As celulas que o retrato quer do provedor: a matriz inteira ate o limite
 * de coordenadas; acima dele, so a linha e a coluna da loja.
 */
export function neededCells(size: number): Array<[number, number]> {
  const cells: Array<[number, number]> = [];
  if (size <= MATRIX_COORDINATE_LIMIT) {
    for (let i = 0; i < size; i++)
      for (let j = 0; j < size; j++) if (i !== j) cells.push([i, j]);
    return cells;
  }
  for (let j = 1; j < size; j++) cells.push([0, j], [j, 0]);
  return cells;
}

/** Os pedidos que cobrem as celulas acima, cada um dentro do limite. */
export function planRequests(size: number): MatrixRequest[] {
  if (size <= MATRIX_COORDINATE_LIMIT) {
    return [
      {
        points: Array.from({ length: size }, (_, i) => i),
        sources: null,
        destinations: null,
        elements: size * size,
      },
    ];
  }
  const requests: MatrixRequest[] = [];
  const chunk = MATRIX_COORDINATE_LIMIT - 1;
  for (let start = 1; start < size; start += chunk) {
    const others = Array.from(
      { length: Math.min(chunk, size - start) },
      (_, k) => start + k,
    );
    const points = [0, ...others];
    const rest = others.map((_, k) => k + 1);
    requests.push(
      { points, sources: [0], destinations: rest, elements: rest.length },
      { points, sources: rest, destinations: [0], elements: rest.length },
    );
  }
  return requests;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function isCellValue(value: unknown): value is number | null {
  return (
    value === null || (typeof value === 'number' && Number.isFinite(value))
  );
}

function matrixOf(
  value: unknown,
  rows: number,
  cols: number,
): (number | null)[][] | null {
  if (!Array.isArray(value) || value.length !== rows) return null;
  for (const row of value) {
    if (!Array.isArray(row) || row.length !== cols) return null;
    if (!row.every(isCellValue)) return null;
  }
  return value as (number | null)[][];
}

@Injectable()
export class ArrivalMatrixProvider {
  private readonly logger = new Logger(ArrivalMatrixProvider.name);
  private readonly transport: MatrixHttpTransport;
  private readonly clock: MatrixClock;
  private readonly cells = new Map<string, CachedCell>();
  private readonly branchOutcome = new Map<
    string,
    { status: RefreshOutcome; until: number | null }
  >();
  private readonly inFlight = new Map<string, Promise<MatrixProviderStatus>>();
  private circuit = {
    failures: 0,
    openUntil: 0,
    lastDelayMs: 0,
    probing: false,
  };
  private running = 0;
  private readonly waiting: Array<() => void> = [];
  private lastWarnAtMs = 0;

  constructor(
    private readonly config: ConfigService,
    @Inject(SINAPSE_MATRIX_QUOTA_STORE) private readonly quota: QuoteQuotaStore,
    @Optional()
    @Inject(SINAPSE_MATRIX_TRANSPORT)
    transport?: MatrixHttpTransport,
    @Optional() @Inject(SINAPSE_MATRIX_CLOCK) clock?: MatrixClock,
  ) {
    this.transport = transport ?? new FetchMatrixTransport();
    this.clock = clock ?? REAL_CLOCK;
  }

  /** O teto global por minuto (0 = desligado). */
  perMinuteCeiling(): number {
    const raw = Number(
      this.config.get<string | number>(
        SINAPSE_MATRIX_MAX_ELEMENTS_PER_MINUTE_ENV,
      ) ?? 0,
    );
    return Number.isInteger(raw) && raw > 0 ? raw : 0;
  }

  tokenConfigured(): boolean {
    return Boolean(this.config.get<string>('MAPBOX_TOKEN'));
  }

  disabledBy(
    settings: BranchMatrixSettings,
  ): 'BRANCH' | 'ENV' | 'TOKEN' | null {
    if (settings.provider !== 'MAPBOX' || settings.dailyElementBudget <= 0)
      return 'BRANCH';
    if (this.perMinuteCeiling() <= 0) return 'ENV';
    if (!this.tokenConfigured()) return 'TOKEN';
    return null;
  }

  /**
   * O que o cache tem para estes pontos, sem rede. Quando falta celula e o
   * provedor pode ser chamado, agenda `refresh()` e NAO espera por ele.
   */
  view(
    tenantId: string,
    branchId: string,
    points: readonly LatLng[],
    settings: BranchMatrixSettings,
  ): MatrixView {
    const disabledBy = this.disabledBy(settings);
    if (disabledBy) {
      return {
        blocks: [],
        state: this.state('DISABLED', disabledBy, null, null),
      };
    }
    const now = this.clock.now();
    const blocks: ProviderMatrixBlock[] = [];
    let oldest: number | null = null;
    let missing = 0;
    for (const [i, j] of neededCells(points.length)) {
      const cell = this.cell(tenantId, branchId, points[i], points[j], now);
      if (!cell) {
        missing += 1;
        continue;
      }
      blocks.push({
        sources: [i],
        destinations: [j],
        durations: [[cell.durationSec]],
        distances: [[cell.meters]],
        computedAt: new Date(cell.atMs).toISOString(),
      });
      oldest = oldest === null ? cell.atMs : Math.min(oldest, cell.atMs);
    }
    const ageSec =
      oldest === null ? null : Math.max(0, Math.round((now - oldest) / 1000));
    const held = this.heldBy(tenantId, branchId, now);
    if (missing > 0 && !held) {
      void this.refresh(tenantId, branchId, points, settings).catch(() => {
        // `refresh` nao lanca; a guarda e so para nenhuma rejeicao escapar.
      });
    }
    if (held)
      return {
        blocks,
        state: this.state(held.status, null, held.until, ageSec),
      };
    const last = this.branchOutcome.get(`${tenantId}|${branchId}`);
    if (missing > 0 && last?.status === 'UNAVAILABLE') {
      return { blocks, state: this.state('UNAVAILABLE', null, null, ageSec) };
    }
    return {
      blocks,
      state: this.state(missing === 0 ? 'OK' : 'PARTIAL', null, null, ageSec),
    };
  }

  /**
   * O estado da filial para a tela de configuracao: sem pontos, sem cache e
   * sem disparar busca. OK aqui quer dizer "a ultima busca deu certo".
   */
  status(
    tenantId: string,
    branchId: string,
    settings: BranchMatrixSettings,
  ): MatrixProviderState {
    const disabledBy = this.disabledBy(settings);
    if (disabledBy) return this.state('DISABLED', disabledBy, null, null);
    const held = this.heldBy(tenantId, branchId, this.clock.now());
    if (held) return this.state(held.status, null, held.until, null);
    const last = this.branchOutcome.get(`${tenantId}|${branchId}`);
    return this.state(
      last?.status === 'UNAVAILABLE'
        ? 'UNAVAILABLE'
        : last?.status === 'OK'
          ? 'OK'
          : 'PARTIAL',
      null,
      null,
      null,
    );
  }

  /**
   * Busca no provedor as celulas que faltam. Um voo por filial; ate
   * `MATRIX_PROCESS_CONCURRENCY` voos no processo. Nunca lanca.
   */
  refresh(
    tenantId: string,
    branchId: string,
    points: readonly LatLng[],
    settings: BranchMatrixSettings,
  ): Promise<MatrixProviderStatus> {
    const key = `${tenantId}|${branchId}`;
    const current = this.inFlight.get(key);
    if (current) return current;
    const started = this.runRefresh(tenantId, branchId, [...points], settings)
      .catch((error: unknown) => {
        this.warn(error);
        return 'UNAVAILABLE' as const;
      })
      .finally(() => {
        if (this.inFlight.get(key) === started) this.inFlight.delete(key);
      });
    this.inFlight.set(key, started);
    return started;
  }

  /** O voo em curso da filial (teste e painel esperam por ele). */
  pending(tenantId: string, branchId: string): Promise<unknown> {
    return this.inFlight.get(`${tenantId}|${branchId}`) ?? Promise.resolve();
  }

  /** Uso do dia da filial, so leitura (painel). */
  async usageToday(tenantId: string, branchId: string) {
    const snapshot = await this.quota.peek(this.dayKey(tenantId, branchId));
    return { used: snapshot.used, degraded: snapshot.degraded };
  }

  private async runRefresh(
    tenantId: string,
    branchId: string,
    points: LatLng[],
    settings: BranchMatrixSettings,
  ): Promise<MatrixProviderStatus> {
    if (this.disabledBy(settings)) return 'DISABLED';
    const key = `${tenantId}|${branchId}`;
    let now = this.clock.now();
    const stale = neededCells(points.length).filter(
      ([i, j]) => !this.cell(tenantId, branchId, points[i], points[j], now),
    );
    if (stale.length === 0) return 'OK';
    for (const request of planRequests(points.length)) {
      now = this.clock.now();
      const covered = this.coveredStale(
        request,
        points,
        tenantId,
        branchId,
        now,
      );
      if (!covered) continue;
      const result = await this.fetchRequest(
        tenantId,
        branchId,
        points,
        request,
        settings,
      );
      if (result.outcome !== 'OK') {
        this.branchOutcome.set(key, {
          status: result.outcome,
          until: result.until,
        });
        return result.outcome;
      }
    }
    this.branchOutcome.set(key, { status: 'OK', until: null });
    return 'OK';
  }

  private coveredStale(
    request: MatrixRequest,
    points: LatLng[],
    tenantId: string,
    branchId: string,
    now: number,
  ): boolean {
    const sources = request.sources ?? request.points.map((_, k) => k);
    const destinations =
      request.destinations ?? request.points.map((_, k) => k);
    for (const a of sources)
      for (const b of destinations) {
        const i = request.points[a];
        const j = request.points[b];
        if (
          i !== j &&
          !this.cell(tenantId, branchId, points[i], points[j], now)
        )
          return true;
      }
    return false;
  }

  private async fetchRequest(
    tenantId: string,
    branchId: string,
    points: LatLng[],
    request: MatrixRequest,
    settings: BranchMatrixSettings,
  ): Promise<{ outcome: RefreshOutcome; until: number | null }> {
    const now = this.clock.now();
    // Circuito: aberto segura; vencido deixa UMA sonda passar.
    let probe = false;
    if (this.circuit.openUntil > 0) {
      if (now < this.circuit.openUntil || this.circuit.probing) {
        return { outcome: 'CIRCUIT_OPEN', until: this.circuit.openUntil };
      }
      this.circuit.probing = true;
      probe = true;
    }
    // Reserva ANTES da chamada: primeiro o teto global (janela curta), depois
    // o orcamento do dia da filial.
    const global = await this.quota.reserve(
      `sinapse-matrix:global:${Math.floor(now / MINUTE_MS)}`,
      this.perMinuteCeiling(),
      MINUTE_MS,
      request.elements,
    );
    const branch = global.allowed
      ? await this.quota.reserve(
          this.dayKey(tenantId, branchId, now),
          settings.dailyElementBudget,
          DAY_MS,
          request.elements,
        )
      : null;
    if (!global.allowed || !branch?.allowed) {
      if (probe) this.circuit.probing = false;
      const refused = branch ?? global;
      return { outcome: 'QUOTA_EXHAUSTED', until: now + refused.resetInMs };
    }
    await this.acquire();
    try {
      const outcome = await this.callWithRetry(
        points,
        request,
        tenantId,
        branchId,
      );
      this.settleCircuit(outcome, probe);
      return outcome === 'RATE_LIMITED'
        ? { outcome: 'CIRCUIT_OPEN', until: this.circuit.openUntil }
        : { outcome, until: null };
    } finally {
      this.release();
    }
  }

  private async callWithRetry(
    points: LatLng[],
    request: MatrixRequest,
    tenantId: string,
    branchId: string,
  ): Promise<'OK' | 'UNAVAILABLE' | 'RATE_LIMITED'> {
    const url = this.url(points, request);
    for (let attempt = 1; attempt <= 2; attempt++) {
      let response: MatrixHttpResponse;
      try {
        response = await this.transport.get(url, MATRIX_TIMEOUT_MS);
      } catch (error) {
        const timeout =
          error instanceof MatrixTransportError ? error.timeout : false;
        // Prazo estourado nao repete: seriam mais 6 s de espera na fila.
        if (!timeout && attempt === 1) {
          await this.jitter();
          continue;
        }
        this.warn(error);
        return 'UNAVAILABLE';
      }
      if (response.status === 429) {
        this.openCircuitFor(this.retryAfterMs(response));
        return 'RATE_LIMITED';
      }
      if (response.status >= 500) {
        if (attempt === 1) {
          await this.jitter();
          continue;
        }
        return 'UNAVAILABLE';
      }
      if (response.status !== 200) return 'UNAVAILABLE';
      return this.store(response.body, points, request, tenantId, branchId)
        ? 'OK'
        : 'UNAVAILABLE';
    }
    return 'UNAVAILABLE';
  }

  /** Guarda as celulas da resposta; `false` quando o corpo nao tem a forma. */
  private store(
    body: unknown,
    points: LatLng[],
    request: MatrixRequest,
    tenantId: string,
    branchId: string,
  ): boolean {
    if (!body || typeof body !== 'object') return false;
    const payload = body as {
      code?: unknown;
      durations?: unknown;
      distances?: unknown;
    };
    if (payload.code !== 'Ok') return false;
    const sources = request.sources ?? request.points.map((_, k) => k);
    const destinations =
      request.destinations ?? request.points.map((_, k) => k);
    const durations = matrixOf(
      payload.durations,
      sources.length,
      destinations.length,
    );
    if (!durations) return false;
    const distances =
      payload.distances === undefined || payload.distances === null
        ? null
        : matrixOf(payload.distances, sources.length, destinations.length);
    if (payload.distances && !distances) return false;
    const atMs = this.clock.now();
    sources.forEach((a, row) => {
      destinations.forEach((b, col) => {
        const i = request.points[a];
        const j = request.points[b];
        if (i === j) return;
        const seconds = durations[row][col];
        const valid = typeof seconds === 'number' && seconds >= 0;
        this.remember(tenantId, branchId, points[i], points[j], {
          durationSec: valid ? seconds : null,
          meters: valid ? (distances?.[row][col] ?? null) : null,
          atMs,
        });
      });
    });
    return true;
  }

  private settleCircuit(
    outcome: 'OK' | 'UNAVAILABLE' | 'RATE_LIMITED',
    probe: boolean,
  ): void {
    if (outcome === 'OK') {
      this.circuit = {
        failures: 0,
        openUntil: 0,
        lastDelayMs: 0,
        probing: false,
      };
      return;
    }
    if (outcome === 'RATE_LIMITED') return; // ja aberto pelo Retry-After
    this.circuit.failures += 1;
    if (probe || this.circuit.failures >= MATRIX_FAILURES_TO_OPEN) {
      const delay = this.circuit.lastDelayMs
        ? Math.min(this.circuit.lastDelayMs * 2, MATRIX_CIRCUIT_MAX_MS)
        : MATRIX_CIRCUIT_BASE_MS;
      this.openCircuitFor(delay);
    }
  }

  private openCircuitFor(delayMs: number): void {
    this.circuit = {
      failures: 0,
      openUntil: this.clock.now() + delayMs,
      lastDelayMs: delayMs,
      probing: false,
    };
  }

  private retryAfterMs(response: MatrixHttpResponse): number {
    const raw = Number(response.headers['retry-after']);
    const ms = Number.isFinite(raw) && raw > 0 ? raw * 1000 : 0;
    return clamp(ms, MATRIX_CIRCUIT_BASE_MS, MATRIX_CIRCUIT_MAX_MS);
  }

  private heldBy(
    tenantId: string,
    branchId: string,
    now: number,
  ): { status: MatrixProviderStatus; until: string } | null {
    if (this.circuit.openUntil > now) {
      return {
        status: 'CIRCUIT_OPEN',
        until: new Date(this.circuit.openUntil).toISOString(),
      };
    }
    const last = this.branchOutcome.get(`${tenantId}|${branchId}`);
    if (last?.status === 'QUOTA_EXHAUSTED' && last.until && last.until > now) {
      return {
        status: 'QUOTA_EXHAUSTED',
        until: new Date(last.until).toISOString(),
      };
    }
    return null;
  }

  private state(
    status: MatrixProviderStatus,
    disabledBy: MatrixProviderState['disabledBy'],
    until: string | null,
    oldestCellAgeSec: number | null,
  ): MatrixProviderState {
    return { status, disabledBy, until, oldestCellAgeSec, profile: 'driving' };
  }

  private cell(
    tenantId: string,
    branchId: string,
    from: LatLng,
    to: LatLng,
    now: number,
  ): CachedCell | null {
    const key = `${tenantId}|${branchId}|${pointKey(from)}>${pointKey(to)}`;
    const cell = this.cells.get(key);
    if (!cell) return null;
    if (now - cell.atMs > MATRIX_CELL_TTL_MS) {
      this.cells.delete(key);
      return null;
    }
    return cell;
  }

  private remember(
    tenantId: string,
    branchId: string,
    from: LatLng,
    to: LatLng,
    cell: CachedCell,
  ): void {
    const key = `${tenantId}|${branchId}|${pointKey(from)}>${pointKey(to)}`;
    this.cells.delete(key);
    while (this.cells.size >= MATRIX_CACHE_MAX_CELLS) {
      const [oldest] = this.cells.keys();
      if (oldest === undefined) break;
      this.cells.delete(oldest);
    }
    this.cells.set(key, cell);
  }

  private url(points: LatLng[], request: MatrixRequest): string {
    const coordinates = request.points
      .map((i) => `${points[i].lng.toFixed(6)},${points[i].lat.toFixed(6)}`)
      .join(';');
    const params = new URLSearchParams({ annotations: 'duration,distance' });
    if (request.sources) params.set('sources', request.sources.join(';'));
    if (request.destinations)
      params.set('destinations', request.destinations.join(';'));
    // `fallback_speed` NUNCA: ele troca "sem rota" por estimativa sem dizer.
    params.set('access_token', this.config.get<string>('MAPBOX_TOKEN') ?? '');
    return `${MAPBOX_MATRIX_URL}${coordinates}?${params.toString()}`;
  }

  private dayKey(tenantId: string, branchId: string, now = this.clock.now()) {
    const day = new Date(now).toISOString().slice(0, 10);
    return `sinapse-matrix:${tenantId}:${branchId}:${day}`;
  }

  private async jitter(): Promise<void> {
    const [min, max] = MATRIX_RETRY_JITTER_MS;
    await this.clock.sleep(min + Math.round(this.clock.random() * (max - min)));
  }

  private async acquire(): Promise<void> {
    if (this.running < MATRIX_PROCESS_CONCURRENCY) {
      this.running += 1;
      return;
    }
    await new Promise<void>((resolve) => this.waiting.push(resolve));
    this.running += 1;
  }

  private release(): void {
    this.running -= 1;
    this.waiting.shift()?.();
  }

  /** Uma linha por minuto, sem URL (o token viaja nela). */
  private warn(error: unknown): void {
    const now = this.clock.now();
    if (now - this.lastWarnAtMs < MINUTE_MS) return;
    this.lastWarnAtMs = now;
    const kind =
      error instanceof MatrixTransportError
        ? error.timeout
          ? 'prazo'
          : 'rede'
        : 'resposta';
    this.logger.warn(`Sinapse matriz: roteirizador indisponivel (${kind})`);
  }
}
