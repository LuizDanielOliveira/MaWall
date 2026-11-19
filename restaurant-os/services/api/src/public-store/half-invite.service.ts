import { randomInt } from 'node:crypto';
import {
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  type OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type Redis from 'ioredis';
import { RedisConnectionFactory } from '../config/redis-connection';
import { safeErrorDescriptor } from '../observability/safe-log';

/** O convite vive 30 minutos, contados UMA vez, na criacao. */
export const HALF_INVITE_TTL_MS = 30 * 60_000;

/**
 * Alfabeto sem ambiguidade de leitura (sem 0/O, 1/I/L): o codigo pode ser
 * ditado por telefone ou digitado de um print. 32 simbolos, 8 posicoes =
 * 2^40 combinacoes por filial, e cada uma vive so 30 minutos atras de teto
 * por IP — adivinhar um convite vivo nao compensa.
 */
export const HALF_INVITE_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
export const HALF_INVITE_CODE_LENGTH = 8;
const HALF_INVITE_CODE_PATTERN = /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/;

/** Tentativas de codigo novo quando o `SET NX` acha a chave ocupada. */
const CREATE_ATTEMPTS = 3;
const OPERATION_TIMEOUT_MS = 2_000;
/**
 * Teto do espelho em memoria (dev/teste). Sem Redis nao ha frota, e o teto so
 * impede um processo longo de dev de crescer sem fim.
 */
const MEMORY_MAX_ENTRIES = 10_000;

/**
 * Costura de teste: o relogio e um cliente Redis falso. Token sem provider no
 * modulo de proposito — em producao resolve `undefined` e vale o padrao.
 */
export const HALF_INVITE_TEST_SEAM = Symbol('HALF_INVITE_TEST_SEAM');

/** O minimo do ioredis que o convite usa: `call` com o comando cru. */
export interface HalfInviteRedisClient {
  call(command: string, ...args: (string | number)[]): Promise<unknown>;
}

export interface HalfInviteTestSeam {
  /** `null` = Redis nao configurado (memoria); ausente = segue o ConfigService. */
  redis?: HalfInviteRedisClient | null;
  now?: () => number;
}

export interface HalfInviteScope {
  tenantId: string;
  branchId: string;
}

export interface HalfInviteView {
  code: string;
  productId: string;
  firstOptionId: string;
  secondOptionId: string | null;
  expiresAt: string;
}

interface StoredHalfInvite {
  productId: string;
  firstOptionId: string;
  secondOptionId: string | null;
  expiresAtMs: number;
}

class HalfInviteStorageTimeoutError extends Error {
  readonly code = 'HALF_INVITE_STORAGE_TIMEOUT';

  constructor() {
    super('Half invite storage operation timed out.');
    this.name = 'HalfInviteStorageTimeoutError';
  }
}

/**
 * O CONVITE DO MEIO A MEIO A DOIS (loja publica 2.0, prototipo v7).
 *
 * A pessoa A monta a pizza meio a meio, escolhe a primeira metade e gera um
 * codigo; a pessoa B abre o link e escolhe a segunda; o celular de A pergunta
 * de 3 em 3 segundos e ve a escolha chegar. Nada disso e pedido: e um rascunho
 * de 30 minutos entre duas telas, por isso NAO mora no banco.
 *
 * POR QUE NO REDIS. A frota tem mais de uma API: o POST de A pode cair numa
 * instancia e o PUT de B noutra. Um Map por processo faria A esperar para
 * sempre uma resposta gravada no vizinho. Com Redis configurado, Redis e a
 * unica verdade — se ele falhar, a resposta e 503, nunca a memoria local (duas
 * instancias discordariam do mesmo codigo).
 *
 * SEM REDIS (dev, teste) o convite vive na memoria deste processo, que e o
 * unico processo que existe nesse cenario.
 *
 * ISOLAMENTO. A chave carrega tenant e filial da loja resolvida pelo
 * `PublicStoreGuard`: o mesmo codigo noutra loja e outra chave, e o 404 e o
 * mesmo de codigo inexistente.
 */
@Injectable()
export class HalfInviteService implements OnModuleDestroy {
  private readonly logger = new Logger(HalfInviteService.name);
  private readonly redis: HalfInviteRedisClient | null;
  /** So o cliente que ESTE servico abriu; o falso do teste nao e fechado aqui. */
  private readonly ownedRedis: Redis | null;
  private readonly now: () => number;
  private readonly local = new Map<string, StoredHalfInvite>();
  private connecting: Promise<void> | null = null;

  constructor(
    @Optional() config?: ConfigService,
    @Optional() @Inject(HALF_INVITE_TEST_SEAM) seam?: HalfInviteTestSeam,
  ) {
    this.now = seam?.now ?? (() => Date.now());
    if (seam && seam.redis !== undefined) {
      this.redis = seam.redis;
      this.ownedRedis = null;
      return;
    }
    this.ownedRedis = config
      ? new RedisConnectionFactory(config).createClient({
          lazyConnect: true,
          connectTimeout: OPERATION_TIMEOUT_MS,
          commandTimeout: OPERATION_TIMEOUT_MS,
          maxRetriesPerRequest: 1,
          enableOfflineQueue: false,
        })
      : null;
    // Sem ouvinte o ioredis trata cada reconexao falha como erro nao tratado;
    // aqui a falha ja vira 503 na propria requisicao.
    this.ownedRedis?.on('error', () => undefined);
    this.redis = this.ownedRedis;
  }

  async onModuleDestroy() {
    if (!this.ownedRedis) return;
    try {
      await this.withDeadline(() => this.ownedRedis!.quit());
    } catch {
      this.ownedRedis.disconnect();
    }
  }

  /** A pessoa A abre o convite com a primeira metade escolhida. */
  async create(
    scope: HalfInviteScope,
    input: { productId: string; firstOptionId: string },
  ): Promise<HalfInviteView> {
    const stored: StoredHalfInvite = {
      productId: input.productId,
      firstOptionId: input.firstOptionId,
      secondOptionId: null,
      expiresAtMs: this.now() + HALF_INVITE_TTL_MS,
    };
    for (let attempt = 0; attempt < CREATE_ATTEMPTS; attempt += 1) {
      const code = generateHalfInviteCode();
      const key = halfInviteKey(scope, code);
      const created = this.redis
        ? await this.guarded('create', () =>
            this.redisSetNew(key, stored, HALF_INVITE_TTL_MS),
          )
        : this.localSetNew(key, stored);
      if (created) return projectHalfInvite(code, stored);
    }
    // Tres colisoes seguidas num espaco de 2^40 nao e azar: e o armazenamento
    // respondendo errado. Melhor recusar do que entregar um codigo alheio.
    this.logger.warn(
      JSON.stringify({ event: 'half_invite_code_collision_exhausted' }),
    );
    throw storageUnavailable();
  }

  /** O celular de A pergunta; o link de B le a primeira metade. */
  async get(scope: HalfInviteScope, code: string): Promise<HalfInviteView> {
    const normalized = requireValidCode(code);
    const stored = await this.read(halfInviteKey(scope, normalized));
    if (!stored) throw halfInviteNotFound();
    return projectHalfInvite(normalized, stored);
  }

  /**
   * B escolhe a segunda metade. Escrever de novo vale (a ultima escolha
   * vence) e NUNCA estica o prazo: o TTL restante e preservado (`KEEPTTL`), e
   * chave vencida ou inexistente e 404 (`XX`), nunca recriacao.
   */
  async answer(
    scope: HalfInviteScope,
    code: string,
    input: { secondOptionId: string },
  ): Promise<HalfInviteView> {
    const normalized = requireValidCode(code);
    const key = halfInviteKey(scope, normalized);
    const current = await this.read(key);
    if (!current) throw halfInviteNotFound();
    const next: StoredHalfInvite = {
      ...current,
      secondOptionId: input.secondOptionId,
    };
    if (this.redis) {
      const written = await this.guarded('answer', () =>
        this.redisSetExisting(key, next),
      );
      if (!written) throw halfInviteNotFound();
    } else {
      this.local.set(key, next);
    }
    return projectHalfInvite(normalized, next);
  }

  private async read(key: string): Promise<StoredHalfInvite | null> {
    const stored = this.redis
      ? await this.guarded('read', () => this.redisGet(key))
      : (this.local.get(key) ?? null);
    if (!stored) return null;
    // O prazo gravado e conferido mesmo com o TTL do Redis: a chave pode viver
    // alguns milissegundos alem dele, e a memoria nao expira sozinha.
    if (stored.expiresAtMs <= this.now()) {
      if (!this.redis) this.local.delete(key);
      return null;
    }
    return stored;
  }

  private async redisSetNew(
    key: string,
    stored: StoredHalfInvite,
    ttlMs: number,
  ): Promise<boolean> {
    await this.connected();
    const reply = await this.redis!.call(
      'SET',
      key,
      JSON.stringify(stored),
      'PX',
      ttlMs,
      'NX',
    );
    return reply === 'OK';
  }

  private async redisSetExisting(
    key: string,
    stored: StoredHalfInvite,
  ): Promise<boolean> {
    await this.connected();
    const reply = await this.redis!.call(
      'SET',
      key,
      JSON.stringify(stored),
      'XX',
      'KEEPTTL',
    );
    return reply === 'OK';
  }

  private async redisGet(key: string): Promise<StoredHalfInvite | null> {
    await this.connected();
    const raw = await this.redis!.call('GET', key);
    if (raw === null || raw === undefined) return null;
    if (typeof raw === 'string') return parseStoredHalfInvite(raw);
    if (Buffer.isBuffer(raw))
      return parseStoredHalfInvite(raw.toString('utf8'));
    return null;
  }

  private localSetNew(key: string, stored: StoredHalfInvite): boolean {
    this.pruneLocal();
    const existing = this.local.get(key);
    if (existing && existing.expiresAtMs > this.now()) return false;
    this.local.set(key, stored);
    return true;
  }

  private pruneLocal() {
    const nowMs = this.now();
    for (const [key, value] of this.local) {
      if (value.expiresAtMs <= nowMs) this.local.delete(key);
    }
    // Ainda cheio depois da poda: sai o mais antigo (o Map guarda a ordem).
    for (const key of this.local.keys()) {
      if (this.local.size < MEMORY_MAX_ENTRIES) break;
      this.local.delete(key);
    }
  }

  /**
   * Toda ida ao Redis passa por aqui: prazo curto e 503 na falha. Nunca cai
   * na memoria local — com Redis configurado existe frota, e a memoria de UMA
   * instancia responderia diferente da outra.
   */
  private async guarded<T>(
    operation: 'create' | 'read' | 'answer',
    run: () => Promise<T>,
  ): Promise<T> {
    try {
      return await this.withDeadline(run);
    } catch (error) {
      this.logger.warn(
        JSON.stringify({
          event: 'half_invite_storage_failed',
          operation,
          ...safeErrorDescriptor(error),
        }),
      );
      throw storageUnavailable();
    }
  }

  private async connected() {
    const redis = this.ownedRedis;
    if (!redis || redis.status === 'ready') return;
    this.connecting ??= this.openConnection(redis).finally(() => {
      this.connecting = null;
    });
    await this.connecting;
  }

  private async openConnection(redis: Redis): Promise<void> {
    if (redis.status === 'ready') return;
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
            : new Error('Half invite Redis connection failed.'),
        );
      };
      const onEnd = () => {
        cleanup();
        reject(new Error('Half invite Redis connection ended.'));
      };
      redis.once('ready', onReady);
      redis.once('error', onError);
      redis.once('end', onEnd);
      const timer = setTimeout(() => {
        cleanup();
        reject(new HalfInviteStorageTimeoutError());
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
            () => reject(new HalfInviteStorageTimeoutError()),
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

export function halfInviteKey(scope: HalfInviteScope, code: string): string {
  return `half-invite:${scope.tenantId}:${scope.branchId}:${code}`;
}

export function generateHalfInviteCode(): string {
  let code = '';
  for (let index = 0; index < HALF_INVITE_CODE_LENGTH; index += 1) {
    code +=
      HALF_INVITE_CODE_ALPHABET[randomInt(HALF_INVITE_CODE_ALPHABET.length)];
  }
  return code;
}

export function isHalfInviteCode(code: unknown): code is string {
  return typeof code === 'string' && HALF_INVITE_CODE_PATTERN.test(code);
}

/**
 * O codigo e conferido ANTES de tocar o armazenamento: nada que nao seja as 8
 * letras do alfabeto chega a virar chave. Maiusculas por cortesia (B pode
 * digitar em minuscula); qualquer outra coisa e o mesmo 404 do inexistente.
 */
function requireValidCode(code: unknown): string {
  const normalized = typeof code === 'string' ? code.toUpperCase() : code;
  if (!isHalfInviteCode(normalized)) throw halfInviteNotFound();
  return normalized;
}

function parseStoredHalfInvite(raw: string): StoredHalfInvite | null {
  try {
    const value = JSON.parse(raw) as Partial<StoredHalfInvite> | null;
    if (
      !value ||
      typeof value.productId !== 'string' ||
      typeof value.firstOptionId !== 'string' ||
      (value.secondOptionId !== null &&
        typeof value.secondOptionId !== 'string') ||
      typeof value.expiresAtMs !== 'number' ||
      !Number.isFinite(value.expiresAtMs)
    ) {
      return null;
    }
    return {
      productId: value.productId,
      firstOptionId: value.firstOptionId,
      secondOptionId: value.secondOptionId ?? null,
      expiresAtMs: value.expiresAtMs,
    };
  } catch {
    return null;
  }
}

function projectHalfInvite(
  code: string,
  stored: StoredHalfInvite,
): HalfInviteView {
  return {
    code,
    productId: stored.productId,
    firstOptionId: stored.firstOptionId,
    secondOptionId: stored.secondOptionId,
    expiresAt: new Date(stored.expiresAtMs).toISOString(),
  };
}

/** O MESMO 404 para inexistente, vencido, de outra loja e malformado. */
function halfInviteNotFound() {
  return new NotFoundException('Convite não encontrado');
}

function storageUnavailable() {
  return new ServiceUnavailableException({
    code: 'HALF_INVITE_STORAGE_UNAVAILABLE',
    message: 'Não foi possível abrir o convite agora. Tente de novo.',
  });
}
