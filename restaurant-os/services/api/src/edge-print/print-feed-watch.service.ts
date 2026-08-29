import {
  Injectable,
  Logger,
  Optional,
  type OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type Redis from 'ioredis';
import { RedisConnectionFactory } from '../config/redis-connection';
import { safeErrorDescriptor } from '../observability/safe-log';
import {
  PRINT_FEED_LAST_BEAT_TTL_MS,
  PRINT_FEED_WATCH_TTL_MS,
  parseWatcherBeat,
  printFeedLastBeatKey,
  printFeedWatchBeatsKey,
  serializeWatcherBeat,
  summarizePrintFeedWatch,
  type PrintFeedWatchStatus,
  type PrintFeedWatcherBeat,
} from './print-feed-watch';

const OPERATION_TIMEOUT_MS = 2_000;

class PrintFeedWatchTimeoutError extends Error {
  readonly code = 'PRINT_FEED_WATCH_TIMEOUT';

  constructor() {
    super('Print feed watch registry operation timed out.');
    this.name = 'PrintFeedWatchTimeoutError';
  }
}

/**
 * Registro dos navegadores que estao consumindo o feed de impressao.
 *
 * POR QUE NO REDIS. Em producao o batimento chega pela API e quem pergunta
 * "tem alguem imprimindo?" e o motor de alertas, que roda no WORKER — outro
 * processo. Um Map em memoria responderia "ninguem" para o motor com a loja
 * imprimindo o dia inteiro, e o alerta seria ruido garantido. Uma chave por
 * aparelho, com TTL, e o registro: aba fechada expira sozinha, sem depender de
 * um "adeus" que o navegador que caiu nunca manda.
 *
 * SEM REDIS (dev, teste) o registro degrada para memoria DESTE processo e a
 * leitura declara `configured: false` — quem le sabe que o retrato so vale
 * aqui, em vez de tomar "ninguem imprimindo" como fato da filial.
 *
 * A ESCRITA degrada calada (Redis fora nao pode derrubar a impressao que o
 * batimento observa). A LEITURA declara o erro: "ninguem vigiando" e "nao
 * consegui perguntar" levam a acoes opostas.
 */
@Injectable()
export class PrintFeedWatchService implements OnModuleDestroy {
  private readonly logger = new Logger(PrintFeedWatchService.name);
  private readonly redis: Redis | null;
  private readonly local = new Map<
    string,
    Map<string, PrintFeedWatcherBeat>
  >();
  private readonly localLastBeat = new Map<string, number>();
  private connecting: Promise<void> | null = null;

  constructor(@Optional() config?: ConfigService) {
    this.redis = config
      ? new RedisConnectionFactory(config).createClient({
          lazyConnect: true,
          connectTimeout: OPERATION_TIMEOUT_MS,
          commandTimeout: OPERATION_TIMEOUT_MS,
          maxRetriesPerRequest: 1,
          enableOfflineQueue: false,
        })
      : null;
    // Sem ouvinte o ioredis trata cada reconexao falha como erro nao tratado;
    // aqui Redis fora e degradacao esperada.
    this.redis?.on('error', () => undefined);
  }

  async onModuleDestroy() {
    if (!this.redis) return;
    try {
      await this.withDeadline(() => this.redis!.quit());
    } catch {
      this.redis.disconnect();
    }
  }

  /** Um navegador declara que esta consumindo o feed agora. */
  async beat(input: {
    tenantId: string;
    branchId: string;
    deviceId: string;
    watchingSinceMs?: number | null;
    nowMs?: number;
  }): Promise<PrintFeedWatchStatus> {
    const nowMs = input.nowMs ?? Date.now();
    const beat: PrintFeedWatcherBeat = {
      deviceId: input.deviceId,
      atMs: nowMs,
      watchingSinceMs: input.watchingSinceMs ?? null,
    };
    this.recordLocal(input.tenantId, input.branchId, beat);
    if (this.redis) {
      try {
        await this.withDeadline(async () => {
          await this.connected();
          const beatsKey = printFeedWatchBeatsKey(
            input.tenantId,
            input.branchId,
          );
          await this.redis!.hset(
            beatsKey,
            input.deviceId,
            serializeWatcherBeat(beat),
          );
          // O hash nao expira campo a campo: a poda e aqui, na escrita, e o
          // TTL da chave inteira e o que impede uma filial que parou de
          // imprimir de ficar guardada para sempre.
          await this.pruneStaleFields(beatsKey, input.deviceId, nowMs);
          await this.redis!.pexpire(beatsKey, PRINT_FEED_LAST_BEAT_TTL_MS);
          await this.redis!.set(
            printFeedLastBeatKey(input.tenantId, input.branchId),
            String(nowMs),
            'PX',
            PRINT_FEED_LAST_BEAT_TTL_MS,
          );
        });
      } catch (error) {
        this.logger.debug(
          JSON.stringify({
            event: 'print_feed_watch_beat_failed',
            ...safeErrorDescriptor(error),
          }),
        );
      }
    }
    return this.status(input.tenantId, input.branchId, nowMs);
  }

  /**
   * Retrato da filial. Une o que ESTE processo viu com o que os outros
   * gravaram: em producao a API que recebeu o batimento pode nao ser a que
   * responde a pergunta.
   */
  async status(
    tenantId: string,
    branchId: string,
    nowMs = Date.now(),
  ): Promise<PrintFeedWatchStatus> {
    const localBeats = [
      ...(this.local.get(branchScope(tenantId, branchId))?.values() ?? []),
    ];
    const localLast =
      this.localLastBeat.get(branchScope(tenantId, branchId)) ?? null;
    if (!this.redis) {
      return summarizePrintFeedWatch(
        { watchers: localBeats, lastBeatAtMs: localLast },
        nowMs,
        { configured: false },
      );
    }
    try {
      const mirrored = await this.withDeadline(() =>
        this.readBranch(tenantId, branchId),
      );
      const byDevice = new Map<string, PrintFeedWatcherBeat>();
      for (const beat of [...localBeats, ...mirrored.watchers]) {
        const previous = byDevice.get(beat.deviceId);
        if (!previous || beat.atMs > previous.atMs) {
          byDevice.set(beat.deviceId, beat);
        }
      }
      return summarizePrintFeedWatch(
        {
          watchers: [...byDevice.values()],
          lastBeatAtMs: maxOrNull(localLast, mirrored.lastBeatAtMs),
        },
        nowMs,
        { configured: true },
      );
    } catch (error) {
      return summarizePrintFeedWatch(
        { watchers: localBeats, lastBeatAtMs: localLast },
        nowMs,
        {
          configured: true,
          error:
            safeErrorDescriptor(error).errorCode ?? 'PRINT_FEED_WATCH_READ',
        },
      );
    }
  }

  private recordLocal(
    tenantId: string,
    branchId: string,
    beat: PrintFeedWatcherBeat,
  ) {
    const scope = branchScope(tenantId, branchId);
    const watchers = this.local.get(scope) ?? new Map();
    watchers.set(beat.deviceId, beat);
    // A memoria local e um espelho de cortesia: sem poda, um processo longo
    // acumularia um registro por aparelho que ja foi embora ha semanas.
    const floor = beat.atMs - PRINT_FEED_WATCH_TTL_MS;
    for (const [deviceId, existing] of watchers) {
      if (existing.atMs < floor) watchers.delete(deviceId);
    }
    this.local.set(scope, watchers);
    this.localLastBeat.set(scope, beat.atMs);
  }

  private async readBranch(
    tenantId: string,
    branchId: string,
  ): Promise<{ watchers: PrintFeedWatcherBeat[]; lastBeatAtMs: number | null }> {
    await this.connected();
    // Duas leituras de chave CONHECIDA. Nada de `SCAN MATCH`: o keyspace e
    // compartilhado com o BullMQ, e varre-lo a cada filial a cada varredura de
    // alertas custaria proporcional a fila de jobs, nao a quantidade de
    // impressoras.
    const entries = await this.redis!.hgetall(
      printFeedWatchBeatsKey(tenantId, branchId),
    );
    const watchers: PrintFeedWatcherBeat[] = [];
    for (const [deviceId, raw] of Object.entries(entries ?? {})) {
      const beat = parseWatcherBeat(deviceId, raw);
      if (beat) watchers.push(beat);
    }
    const last = await this.redis!.get(
      printFeedLastBeatKey(tenantId, branchId),
    );
    const lastBeatAtMs = last === null ? null : Number(last);
    return {
      watchers,
      lastBeatAtMs: Number.isFinite(lastBeatAtMs) ? lastBeatAtMs : null,
    };
  }

  /**
   * Remove os aparelhos que pararam de bater. Sem isto o hash da filial
   * cresceria com cada navegador que um dia imprimiu — e a leitura, que ja
   * descarta batimento vencido, carregaria esse peso para sempre.
   */
  private async pruneStaleFields(
    beatsKey: string,
    keepDeviceId: string,
    nowMs: number,
  ): Promise<void> {
    const entries = await this.redis!.hgetall(beatsKey);
    const stale: string[] = [];
    for (const [deviceId, raw] of Object.entries(entries ?? {})) {
      if (deviceId === keepDeviceId) continue;
      const beat = parseWatcherBeat(deviceId, raw);
      if (!beat || beat.atMs < nowMs - PRINT_FEED_WATCH_TTL_MS) {
        stale.push(deviceId);
      }
    }
    if (stale.length > 0) await this.redis!.hdel(beatsKey, ...stale);
  }

  private async connected() {
    if (!this.redis || this.redis.status === 'ready') return;
    this.connecting ??= this.openConnection().finally(() => {
      this.connecting = null;
    });
    await this.connecting;
  }

  private async openConnection(): Promise<void> {
    const redis = this.redis;
    if (!redis || redis.status === 'ready') return;
    if (redis.status === 'wait' || redis.status === 'end') {
      await redis.connect();
      return;
    }
    await new Promise<void>((resolve, reject) => {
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
            : new Error('Print feed watch Redis connection failed.'),
        );
      };
      const onEnd = () => {
        cleanup();
        reject(new Error('Print feed watch Redis connection ended.'));
      };
      redis.once('ready', onReady);
      redis.once('error', onError);
      redis.once('end', onEnd);
      const timer = setTimeout(
        () => {
          cleanup();
          reject(new PrintFeedWatchTimeoutError());
        },
        OPERATION_TIMEOUT_MS,
      );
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
            () => reject(new PrintFeedWatchTimeoutError()),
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

function branchScope(tenantId: string, branchId: string): string {
  return `${tenantId}:${branchId}`;
}

function maxOrNull(left: number | null, right: number | null): number | null {
  if (left === null) return right;
  if (right === null) return left;
  return Math.max(left, right);
}
