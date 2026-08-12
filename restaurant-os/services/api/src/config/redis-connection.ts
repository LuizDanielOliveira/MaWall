import Redis, { type RedisOptions } from 'ioredis';

export type RedisConfigurationErrorCode =
  | 'REDIS_URL_INVALID'
  | 'REDIS_HOST_PORT_PARTIAL'
  | 'REDIS_HOST_INVALID'
  | 'REDIS_PORT_INVALID'
  | 'REDIS_ENDPOINT_CONFLICT'
  | 'REDIS_NOT_CONFIGURED';

/** Erro sanitizado: identifica as variaveis, nunca repete endpoint ou segredo. */
export class RedisConfigurationError extends Error {
  constructor(
    readonly code: RedisConfigurationErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'RedisConfigurationError';
  }
}

export interface ResolvedRedisConnection {
  source: 'url' | 'host-port';
  host: string;
  port: number;
  username?: string;
  password?: string;
  db?: number;
  tls?: Record<string, never>;
}

export interface RedisConfigReader {
  get<T = unknown>(key: string): T | undefined;
}

const REDIS_DEFAULT_PORT = 6379;

/**
 * Resolve o unico contrato de endpoint Redis do processo.
 *
 * `null` significa realmente ausente. Configuracao parcial, invalida ou duas
 * fontes que apontam para alvos diferentes lancam erro em vez de degradar para
 * um comportamento local diferente em cada consumidor.
 */
export function resolveRedisConnection(
  config: RedisConfigReader,
): ResolvedRedisConnection | null {
  const rawUrl = config.get<unknown>('REDIS_URL');
  const rawHost = config.get<unknown>('REDIS_HOST');
  const rawPort = config.get<unknown>('REDIS_PORT');
  const url = optionalString(rawUrl, 'REDIS_URL');
  const host = optionalString(rawHost, 'REDIS_HOST');
  const hasPort = rawPort !== undefined && rawPort !== null && rawPort !== '';

  if (!url && !host && !hasPort) return null;

  const hasHost = Boolean(host);
  if (hasHost !== hasPort) {
    throw new RedisConfigurationError(
      'REDIS_HOST_PORT_PARTIAL',
      'REDIS_HOST e REDIS_PORT devem ser definidos juntos.',
    );
  }

  const hostPort = hasHost
    ? {
        host: validateHost(host as string),
        port: validatePort(rawPort),
      }
    : null;

  if (!url) {
    if (!hostPort) {
      throw new RedisConfigurationError(
        'REDIS_HOST_PORT_PARTIAL',
        'REDIS_HOST e REDIS_PORT devem ser definidos juntos.',
      );
    }
    return {
      source: 'host-port',
      host: hostPort.host,
      port: hostPort.port,
    };
  }

  const fromUrl = parseRedisUrl(url);
  if (
    hostPort &&
    (normalizeHost(hostPort.host) !== normalizeHost(fromUrl.host) ||
      hostPort.port !== fromUrl.port)
  ) {
    throw new RedisConfigurationError(
      'REDIS_ENDPOINT_CONFLICT',
      'REDIS_URL e REDIS_HOST/REDIS_PORT divergem.',
    );
  }
  return fromUrl;
}

/** Ausencia retorna false; configuracao invalida lanca e falha fechado. */
export function redisConfigured(config: RedisConfigReader): boolean {
  return resolveRedisConnection(config) !== null;
}

/**
 * Factory compartilhada por BullMQ, throttler e demais clientes Redis.
 * Instancias/sockets continuam separados porque workers BullMQ exigem politica
 * propria (`maxRetriesPerRequest=null`), mas todos recebem o mesmo endpoint.
 */
export class RedisConnectionFactory {
  constructor(private readonly config: RedisConfigReader) {}

  isConfigured(): boolean {
    return redisConfigured(this.config);
  }

  resolve(): ResolvedRedisConnection | null {
    return resolveRedisConnection(this.config);
  }

  connectionOptions(overrides: RedisOptions = {}): RedisOptions | null {
    const resolved = this.resolve();
    if (!resolved) return null;
    const mergedTls = resolved.tls
      ? { ...(overrides.tls ?? {}) }
      : overrides.tls;
    return {
      ...overrides,
      host: resolved.host,
      port: resolved.port,
      ...(resolved.username ? { username: resolved.username } : {}),
      ...(resolved.password ? { password: resolved.password } : {}),
      ...(resolved.db !== undefined ? { db: resolved.db } : {}),
      ...(mergedTls ? { tls: mergedTls } : {}),
    };
  }

  requireConnectionOptions(overrides: RedisOptions = {}): RedisOptions {
    const options = this.connectionOptions(overrides);
    if (!options) {
      throw new RedisConfigurationError(
        'REDIS_NOT_CONFIGURED',
        'Redis nao configurado: defina REDIS_URL ou REDIS_HOST e REDIS_PORT.',
      );
    }
    return options;
  }

  createClient(overrides: RedisOptions = {}): Redis | null {
    const options = this.connectionOptions(overrides);
    return options ? new Redis(options) : null;
  }
}

function optionalString(value: unknown, key: 'REDIS_URL' | 'REDIS_HOST') {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') {
    throw new RedisConfigurationError(
      key === 'REDIS_URL' ? 'REDIS_URL_INVALID' : 'REDIS_HOST_INVALID',
      `${key} deve ser texto valido.`,
    );
  }
  return value.trim();
}

function parseRedisUrl(value: string): ResolvedRedisConnection {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw invalidRedisUrl();
  }
  if (
    (parsed.protocol !== 'redis:' && parsed.protocol !== 'rediss:') ||
    !parsed.hostname ||
    parsed.search ||
    parsed.hash
  ) {
    throw invalidRedisUrl();
  }

  const database = parsed.pathname.replace(/^\//, '');
  if (database && !/^\d+$/.test(database)) throw invalidRedisUrl();
  const db = database ? Number(database) : undefined;
  if (db !== undefined && !Number.isSafeInteger(db)) throw invalidRedisUrl();

  let username = '';
  let password = '';
  try {
    username = decodeURIComponent(parsed.username);
    password = decodeURIComponent(parsed.password);
  } catch {
    throw invalidRedisUrl();
  }

  return {
    source: 'url',
    host: normalizeHost(parsed.hostname),
    port: parsed.port ? validatePort(parsed.port) : REDIS_DEFAULT_PORT,
    ...(username ? { username } : {}),
    ...(password ? { password } : {}),
    ...(db !== undefined ? { db } : {}),
    ...(parsed.protocol === 'rediss:' ? { tls: {} } : {}),
  };
}

function validateHost(value: string): string {
  const host = normalizeHost(value);
  if (
    !host ||
    /\s/.test(host) ||
    host.includes('://') ||
    host.includes('/') ||
    host.includes('?') ||
    host.includes('#')
  ) {
    throw new RedisConfigurationError(
      'REDIS_HOST_INVALID',
      'REDIS_HOST deve conter somente um hostname valido.',
    );
  }
  return host;
}

function normalizeHost(value: string): string {
  const lowered = value.trim().toLowerCase();
  const withoutBrackets = lowered.replace(/^\[|\]$/g, '');
  return withoutBrackets.endsWith('.')
    ? withoutBrackets.slice(0, -1)
    : withoutBrackets;
}

function validatePort(value: unknown): number {
  const port =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && /^\d+$/.test(value.trim())
        ? Number(value.trim())
        : Number.NaN;
  if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) {
    throw new RedisConfigurationError(
      'REDIS_PORT_INVALID',
      'REDIS_PORT deve ser um inteiro entre 1 e 65535.',
    );
  }
  return port;
}

function invalidRedisUrl() {
  return new RedisConfigurationError(
    'REDIS_URL_INVALID',
    'REDIS_URL deve usar redis:// ou rediss:// sem overrides de query e com database numerico.',
  );
}
