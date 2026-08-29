import {
  Injectable,
  Logger,
  Optional,
  type OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type Redis from 'ioredis';
import { randomUUID } from 'node:crypto';
import { RedisConnectionFactory } from '../config/redis-connection';
import { safeErrorDescriptor } from '../observability/safe-log';
import {
  computeIfoodApplicationSnapshot,
  computeIfoodMisuseSnapshot,
  IFOOD_MISUSE_THRESHOLDS,
  IfoodMisuseMetricsRecorder,
  packIfoodRequestSamples,
  unpackIfoodRequestSamples,
  type IfoodApplicationMisuseSnapshot,
  type IfoodMisuseSnapshot,
  type IfoodRequestObservation,
  type IfoodRequestSample,
} from './ifood-misuse-metrics';

/**
 * Retrato pronto para quem le (rota, metrica, alerta): o snapshot puro mais
 * a proveniencia — de quantos processos as amostras vieram.
 *
 * `mirror.configured: false` NAO e erro: e "este ambiente nao tem Redis"
 * (o `pnpm dev`, os testes), e o retrato vale so para ESTE processo.
 */
export type IfoodMisuseReport = IfoodMisuseSnapshot & {
  mirror: {
    configured: boolean;
    /** Processos cujas amostras entraram (este incluso quando tem amostra). */
    processes: number;
    error: string | null;
  };
};

/**
 * O mesmo retrato, na unidade que o parceiro pune: a APLICACAO (Client ID).
 * Ver o cabecalho de `ifood-misuse-metrics.ts` — cada conexao pode estar em
 * 0,8% enquanto a soma que o iFood ve esta em 1,6%.
 */
export type IfoodApplicationMisuseReport = IfoodApplicationMisuseSnapshot & {
  mirror: {
    configured: boolean;
    processes: number;
    error: string | null;
  };
};

export const IFOOD_MISUSE_KEY_PREFIX = 'restaurant-os:ifood-misuse:';
/** Janela de 24 h mais folga: a chave morre sozinha com o processo. */
const MIRROR_TTL_SECONDS = 25 * 60 * 60;
/** Debounce do flush: um polling a cada 30 s nao precisa de escrita por chamada. */
const FLUSH_DEBOUNCE_MS = 10_000;
const OPERATION_TIMEOUT_MS = 2_000;

class IfoodMisuseMirrorTimeoutError extends Error {
  readonly code = 'IFOOD_MISUSE_MIRROR_TIMEOUT';

  constructor() {
    super('iFood misuse mirror operation timed out.');
    this.name = 'IfoodMisuseMirrorTimeoutError';
  }
}

/**
 * O gravador com efeito colateral: guarda as amostras DESTE processo e as
 * espelha no Redis para que a API (que serve a rota e o /metrics) enxergue o
 * que o WORKER (que faz o polling) mediu.
 *
 * POR QUE O ESPELHO EXISTE. Em producao o polling do iFood roda na lane
 * Outbound do worker e a rota `GET .../misuse` e servida pela API: um
 * gravador em memoria no worker seria invisivel a tela, e a tela diria "sem
 * amostra" com a loja polando o dia inteiro. Cada processo escreve a PROPRIA
 * lista (chave por processo, TTL de 25 h) e quem le mescla todas — nao ha
 * contador compartilhado a disputar, so leitura de uniao.
 *
 * DEGRADA CALADO NA ESCRITA, como o registro de frota: Redis fora nao pode
 * derrubar o polling que o gravador observa. A LEITURA diz que degradou
 * (`mirror.error`), porque "sem amostra" e "nao consegui ler" sao
 * diagnosticos opostos.
 */
@Injectable()
export class IfoodMisuseMetricsService implements OnModuleDestroy {
  private readonly logger = new Logger(IfoodMisuseMetricsService.name);
  private readonly recorder = new IfoodMisuseMetricsRecorder();
  private readonly redis: Redis | null;
  private readonly processKey: string;
  private readonly dirty = new Set<string>();
  private flushTimer: NodeJS.Timeout | null = null;
  private flushing: Promise<void> | null = null;
  private connecting: Promise<void> | null = null;

  constructor(@Optional() config?: ConfigService) {
    this.processKey = `${process.env.FLEET_PROCESS_ROLE?.trim() || 'api'}:${
      process.env.RAILWAY_REPLICA_ID?.trim() || randomUUID().slice(0, 8)
    }`;
    this.redis = config
      ? new RedisConnectionFactory(config).createClient({
          lazyConnect: true,
          connectTimeout: OPERATION_TIMEOUT_MS,
          commandTimeout: OPERATION_TIMEOUT_MS,
          maxRetriesPerRequest: 1,
          enableOfflineQueue: false,
        })
      : null;
    // Sem ouvinte, o ioredis imprime cada reconexao falha como erro nao
    // tratado; aqui o Redis fora e degradacao esperada, nao evento.
    this.redis?.on('error', () => undefined);
  }

  async onModuleDestroy() {
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = null;
    if (!this.redis) return;
    // So descarrega se a conexao JA esta de pe: abrir uma conexao nova no
    // shutdown para salvar amostras que o TTL e a proxima subida resolvem
    // atrasaria o encerramento por nada.
    if (this.redis.status === 'ready') {
      try {
        await this.flushNow();
      } catch {
        // O TTL e a proxima subida resolvem.
      }
    }
    try {
      await this.withDeadline(() => this.redis!.quit());
    } catch {
      this.redis.disconnect();
    }
  }

  /** Chamado pelo transporte do adapter a cada resposta do parceiro. */
  record(observation: IfoodRequestObservation, nowMs = Date.now()) {
    this.recorder.record(observation, nowMs);
    if (!this.redis || !observation.connectionId) return;
    this.dirty.add(observation.connectionId);
    if (!this.flushTimer) {
      this.flushTimer = setTimeout(() => {
        this.flushTimer = null;
        void this.flushNow();
      }, FLUSH_DEBOUNCE_MS);
      this.flushTimer.unref?.();
    }
  }

  /** So o que ESTE processo viu. Sincrono; e o que o spec do adapter le. */
  snapshotLocal(connectionId: string, nowMs = Date.now()): IfoodMisuseSnapshot {
    return this.recorder.snapshot(connectionId, nowMs);
  }

  localConnectionIds(): string[] {
    return this.recorder.connectionIds();
  }

  /** Este processo + os espelhados. */
  async snapshot(
    connectionId: string,
    nowMs = Date.now(),
  ): Promise<IfoodMisuseReport> {
    const local = this.recorder.exportSamples(connectionId, nowMs);
    if (!this.redis) {
      return {
        ...computeIfoodMisuseSnapshot(connectionId, local, nowMs),
        mirror: {
          configured: false,
          processes: local.length > 0 ? 1 : 0,
          error: null,
        },
      };
    }
    try {
      const peers = await this.withDeadline(() =>
        this.readPeers(`${IFOOD_MISUSE_KEY_PREFIX}${connectionId}:*`),
      );
      const merged = mergeSamples(local, peers.samples, nowMs);
      return {
        ...computeIfoodMisuseSnapshot(connectionId, merged, nowMs),
        mirror: {
          configured: true,
          processes: peers.processes + (local.length > 0 ? 1 : 0),
          error: null,
        },
      };
    } catch (error) {
      return {
        ...computeIfoodMisuseSnapshot(connectionId, local, nowMs),
        mirror: {
          configured: true,
          processes: local.length > 0 ? 1 : 0,
          error:
            safeErrorDescriptor(error).errorCode ?? 'IFOOD_MISUSE_MIRROR_READ',
        },
      };
    }
  }

  /**
   * O RETRATO DA APLICACAO: a uniao das amostras das conexoes que
   * compartilham o Client ID, avaliada com os MESMOS limiares.
   *
   * Quem sabe quais conexoes formam a aplicacao e quem tem banco (a rota e o
   * motor de alertas): este servico nunca resolve credencial, e a
   * `applicationRef` que chega aqui ja e a impressao digital publicavel —
   * nenhum clientId entra neste arquivo.
   *
   * Um erro de espelho em UMA conexao nao esconde as outras: as amostras
   * locais valem, e `mirror.error` conta que o retrato esta incompleto.
   */
  async snapshotApplication(
    applicationRef: string,
    connectionIds: readonly string[],
    nowMs = Date.now(),
  ): Promise<IfoodApplicationMisuseReport> {
    const samples: IfoodRequestSample[] = [];
    let processes = 0;
    let error: string | null = null;
    for (const connectionId of connectionIds) {
      const local = this.recorder.exportSamples(connectionId, nowMs);
      samples.push(...local);
      if (local.length > 0) processes += 1;
      if (!this.redis) continue;
      try {
        const peers = await this.withDeadline(() =>
          this.readPeers(`${IFOOD_MISUSE_KEY_PREFIX}${connectionId}:*`),
        );
        samples.push(...peers.samples);
        processes += peers.processes;
      } catch (readError) {
        error ??=
          safeErrorDescriptor(readError).errorCode ??
          'IFOOD_MISUSE_MIRROR_READ';
      }
    }
    const merged = mergeSamples(samples, [], nowMs);
    return {
      ...computeIfoodApplicationSnapshot(
        applicationRef,
        connectionIds,
        merged,
        nowMs,
      ),
      mirror: { configured: Boolean(this.redis), processes, error },
    };
  }

  /**
   * Todas as conexoes com amostra (aqui ou em qualquer processo). E o que a
   * sonda de metricas publica; por isso o custo importa: um SCAN com padrao
   * e um MGET, nunca KEYS.
   */
  async snapshotAll(nowMs = Date.now()): Promise<IfoodMisuseReport[]> {
    const ids = new Set(this.recorder.connectionIds());
    if (this.redis) {
      try {
        const keys = await this.withDeadline(() =>
          this.scanKeys(`${IFOOD_MISUSE_KEY_PREFIX}*`),
        );
        for (const key of keys) {
          const id = connectionIdOfKey(key);
          if (id) ids.add(id);
        }
      } catch {
        // As locais seguem; o erro por conexao aparece no `snapshot`.
      }
    }
    const reports: IfoodMisuseReport[] = [];
    for (const id of [...ids].sort()) {
      reports.push(await this.snapshot(id, nowMs));
    }
    return reports;
  }

  async flushNow() {
    if (!this.redis || this.dirty.size === 0) return;
    if (!this.flushing) {
      const operation = this.flush().finally(() => {
        if (this.flushing === operation) this.flushing = null;
      });
      this.flushing = operation;
    }
    await this.flushing;
  }

  private async flush() {
    const ids = [...this.dirty];
    this.dirty.clear();
    const nowMs = Date.now();
    try {
      await this.withDeadline(async () => {
        await this.connected();
        for (const id of ids) {
          const samples = this.recorder.exportSamples(id, nowMs);
          if (samples.length === 0) continue;
          await this.redis!.set(
            `${IFOOD_MISUSE_KEY_PREFIX}${id}:${this.processKey}`,
            packIfoodRequestSamples(samples),
            'EX',
            MIRROR_TTL_SECONDS,
          );
        }
      });
    } catch (error) {
      // A proxima amostra reagenda; debug porque Redis piscando nao e
      // incidente deste servico.
      for (const id of ids) this.dirty.add(id);
      this.logger.debug(
        JSON.stringify({
          event: 'ifood_misuse_mirror_flush_failed',
          ...safeErrorDescriptor(error),
        }),
      );
    }
  }

  private async readPeers(pattern: string): Promise<{
    samples: IfoodRequestSample[];
    processes: number;
  }> {
    await this.connected();
    const ownSuffix = `:${this.processKey}`;
    const keys = (await this.scanKeys(pattern)).filter(
      (key) => !key.endsWith(ownSuffix),
    );
    if (keys.length === 0) return { samples: [], processes: 0 };
    const raw = await this.redis!.mget(keys);
    const samples: IfoodRequestSample[] = [];
    let processes = 0;
    for (const value of raw) {
      if (!value) continue;
      const parsed = unpackIfoodRequestSamples(value);
      if (parsed.length === 0) continue;
      processes += 1;
      samples.push(...parsed);
    }
    return { samples, processes };
  }

  private async scanKeys(pattern: string): Promise<string[]> {
    if (!this.redis) return [];
    await this.connected();
    const found = new Set<string>();
    let cursor = '0';
    // Mesmo teto do registro de frota: o keyspace e compartilhado com o
    // BullMQ e um cursor que nao fecha nao pode segurar a rota.
    for (let round = 0; round < 200; round += 1) {
      const [next, keys] = await this.redis.scan(
        cursor,
        'MATCH',
        pattern,
        'COUNT',
        1000,
      );
      for (const key of keys) found.add(key);
      cursor = next;
      if (cursor === '0') break;
    }
    return [...found].sort();
  }

  private async connected() {
    if (!this.redis || this.redis.status === 'ready') return;
    this.connecting ??= this.openConnection().finally(() => {
      this.connecting = null;
    });
    await this.connecting;
  }

  private async openConnection(): Promise<void> {
    if (!this.redis || this.redis.status === 'ready') return;
    if (this.redis.status === 'wait' || this.redis.status === 'end') {
      await this.redis.connect();
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const redis = this.redis!;
      const cleanup = () => {
        clearTimeout(timer);
        redis.off('ready', onReady);
        redis.off('error', onError);
        redis.off('end', onEnd);
      };
      const onReady = () => {
        cleanup();
        resolve();
      };
      const onError = (error: unknown) => {
        cleanup();
        reject(
          error instanceof Error
            ? error
            : new Error('iFood misuse mirror Redis connection failed.'),
        );
      };
      const onEnd = () => {
        cleanup();
        reject(new Error('iFood misuse mirror Redis connection ended.'));
      };
      redis.once('ready', onReady);
      redis.once('error', onError);
      redis.once('end', onEnd);
      const timer = setTimeout(() => {
        cleanup();
        reject(new IfoodMisuseMirrorTimeoutError());
      }, OPERATION_TIMEOUT_MS);
      timer.unref?.();
    });
  }

  private async withDeadline<T>(operation: () => Promise<T>): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        operation(),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new IfoodMisuseMirrorTimeoutError()),
            OPERATION_TIMEOUT_MS,
          );
          timer.unref?.();
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}

/** Uniao em ordem de tempo, so o que esta dentro da janela. */
function mergeSamples(
  local: readonly IfoodRequestSample[],
  peers: readonly IfoodRequestSample[],
  nowMs: number,
): IfoodRequestSample[] {
  const floor = nowMs - IFOOD_MISUSE_THRESHOLDS.windowMs;
  return [...local, ...peers]
    .filter((sample) => sample.atMs >= floor)
    .sort((left, right) => left.atMs - right.atMs);
}

function connectionIdOfKey(key: string): string | null {
  if (!key.startsWith(IFOOD_MISUSE_KEY_PREFIX)) return null;
  const rest = key.slice(IFOOD_MISUSE_KEY_PREFIX.length);
  const separator = rest.indexOf(':');
  return separator > 0 ? rest.slice(0, separator) : null;
}
