import type { LoggerService } from '@nestjs/common';
import { trace } from '@opentelemetry/api';
import { createHash } from 'node:crypto';
import { resolveBuildIdentity } from '../config/build-identity';
import { currentRequestCorrelation } from './request-context.service';
import { pseudonymousOperationalRef, safeErrorDescriptor } from './safe-log';

type LogLevel = 'debug' | 'error' | 'fatal' | 'info' | 'verbose' | 'warn';

/** O contexto cru de um span, antes de qualquer filtro de validade. */
export type SpanCorrelation = { traceId?: string; spanId?: string };

type StructuredLoggerOptions = {
  environment?: NodeJS.ProcessEnv;
  now?: () => Date;
  write?: (line: string, level: LogLevel) => void;
  /**
   * De onde sai o span ativo quando NAO ha escopo de requisicao. Injetavel
   * so para teste: sem SDK OTel registrado, `context.with` do pacote `api` e
   * um noop e nao existe outra forma de montar um span ativo de mentira.
   *
   * Devolve o contexto CRU: a validade e decidida por `safeSpanCorrelation`
   * abaixo, para que o caminho injetado e o caminho real passem pelo mesmo
   * filtro — um teste que pudesse burlar a validacao nao provaria nada.
   */
  activeSpan?: () => SpanCorrelation | undefined;
};

const ZERO_TRACE_ID = '00000000000000000000000000000000';
const ZERO_SPAN_ID = '0000000000000000';

/**
 * O SPAN ATIVO COMO ULTIMA CORRELACAO POSSIVEL.
 *
 * Sem SDK carregado, `trace.getActiveSpan()` devolve `undefined` ou um span
 * nao-gravante cujo contexto e todo zero — e um `traceId` de zeros publicado
 * como se fosse trace real seria pior que nenhum: casaria TODOS os logs de
 * todos os processos num unico rastro inexistente. Zero e ausencia, e ausencia
 * nao vira campo.
 */
function safeSpanCorrelation(
  raw: SpanCorrelation | undefined,
): { traceId: string; spanId: string } | undefined {
  const traceId = raw?.traceId?.toLowerCase() ?? '';
  const spanId = raw?.spanId?.toLowerCase() ?? '';
  if (!/^[0-9a-f]{32}$/.test(traceId) || traceId === ZERO_TRACE_ID) {
    return undefined;
  }
  if (!/^[0-9a-f]{16}$/.test(spanId) || spanId === ZERO_SPAN_ID) {
    return undefined;
  }
  return { traceId, spanId };
}

function otelSpanContext(): SpanCorrelation | undefined {
  return trace.getActiveSpan()?.spanContext();
}

const SAFE_TEXT_FIELDS = new Set([
  'code',
  'commit',
  'component',
  'configFingerprint',
  'consumer',
  'environment',
  'errorCode',
  'errorFingerprint',
  'errorType',
  'event',
  'job',
  'kind',
  'lane',
  'method',
  'migrationHead',
  'mode',
  'outcome',
  'problemKinds',
  'processRole',
  'producerState',
  'provider',
  'queue',
  'reason',
  'requestId',
  'route',
  'schemaFingerprint',
  'severity',
  'stage',
  'state',
  'status',
  'traceId',
  'workerState',
  'fleetStatus',
]);

const IDENTIFIER_FIELD =
  /(?:^|_)(?:tenant|branch|user|customer|ticket|order|bill|charge|entity|actor|subject)(?:id|ref)?$/i;
const FORBIDDEN_FIELD =
  /(?:address|authorization|body|content|cookie|credential|email|message|note|password|phone|prompt|query|secret|sql|token)/i;
const SAFE_TEXT = /^[A-Za-z0-9_./:@+ -]{1,200}$/;

/**
 * Process-wide JSON logger with a conservative data contract.
 *
 * Free-form strings become fingerprints; structured records keep numbers,
 * booleans and a small allowlist of operational strings. Identifiers are HMAC
 * pseudonyms and obvious payload/credential/PII fields are discarded. This is
 * deliberately less expressive than Nest's default logger: a diagnostic that
 * needs payload data belongs in a trace-safe metric or an explicit safe field.
 */
export class SafeStructuredLogger implements LoggerService {
  private readonly environment: NodeJS.ProcessEnv;
  private readonly now: () => Date;
  private readonly write: (line: string, level: LogLevel) => void;
  private readonly activeSpan: () => SpanCorrelation | undefined;
  private readonly releaseSha: string | null;

  constructor(options: StructuredLoggerOptions = {}) {
    this.environment = options.environment ?? process.env;
    this.now = options.now ?? (() => new Date());
    this.write = options.write ?? defaultWrite;
    this.activeSpan = options.activeSpan ?? otelSpanContext;
    this.releaseSha = resolveBuildIdentity({
      APP_GIT_SHA: this.environment.APP_GIT_SHA,
      RAILWAY_GIT_COMMIT_SHA: this.environment.RAILWAY_GIT_COMMIT_SHA,
      APP_BUILD_AT: this.environment.APP_BUILD_AT,
      APP_SCHEMA_MIGRATION_HEAD: this.environment.APP_SCHEMA_MIGRATION_HEAD,
      APP_SCHEMA_FINGERPRINT: this.environment.APP_SCHEMA_FINGERPRINT,
    }).commit;
  }

  log(message: unknown, ...optionalParams: unknown[]): void {
    this.emit('info', message, optionalParams);
  }

  error(message: unknown, ...optionalParams: unknown[]): void {
    this.emit('error', message, optionalParams);
  }

  warn(message: unknown, ...optionalParams: unknown[]): void {
    this.emit('warn', message, optionalParams);
  }

  debug(message: unknown, ...optionalParams: unknown[]): void {
    this.emit('debug', message, optionalParams);
  }

  verbose(message: unknown, ...optionalParams: unknown[]): void {
    this.emit('verbose', message, optionalParams);
  }

  fatal(message: unknown, ...optionalParams: unknown[]): void {
    this.emit('fatal', message, optionalParams);
  }

  private emit(
    level: LogLevel,
    message: unknown,
    optionalParams: readonly unknown[],
  ): void {
    const correlation = currentRequestCorrelation();
    /*
     * FORA DO CAMINHO HTTP, O SPAN E A UNICA CORRELACAO QUE EXISTE.
     *
     * Ate 02/09/2026 este logger lia SO o AsyncLocalStorage, e o unico lugar
     * que o populava era o interceptor HTTP. Worker nao passa por interceptor:
     * todo log de execucao de job saia com `timestamp`, `level` e `releaseSha`
     * e nada que ligasse a falha ao pedido que a causou (CACE-09). O consumidor
     * Kafka e a publicacao do outbox tem span e nao tinham escopo, pela mesma
     * razao.
     *
     * A ordem importa: escopo de requisicao VENCE o span, porque ele carrega
     * tambem o `requestId` que o operador tem em maos (cabecalho da resposta).
     */
    const span = correlation
      ? undefined
      : safeSpanCorrelation(this.activeSpan());
    const context = [...optionalParams]
      .reverse()
      .find(
        (value): value is string =>
          typeof value === 'string' &&
          /^[A-Za-z][A-Za-z0-9_.-]{0,95}$/.test(value),
      );
    const record = {
      timestamp: this.now().toISOString(),
      level,
      releaseSha: this.releaseSha,
      ...(context ? { context } : {}),
      ...(correlation
        ? {
            requestId: correlation.requestId,
            traceId: correlation.traceId,
          }
        : span
          ? { traceId: span.traceId, spanId: span.spanId }
          : {}),
      ...this.safePayload(message),
    };
    this.write(JSON.stringify(record), level);
  }

  private safePayload(message: unknown): Record<string, unknown> {
    if (message instanceof Error) {
      return { event: 'application.error', ...safeErrorDescriptor(message) };
    }
    if (typeof message === 'string') {
      try {
        const parsed: unknown = JSON.parse(message);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return this.sanitizeRecord(parsed as Record<string, unknown>);
        }
      } catch {
        // Free-form text is fingerprinted below.
      }
      return {
        event: 'application.message',
        messageFingerprint: fingerprint(message),
      };
    }
    if (message && typeof message === 'object' && !Array.isArray(message)) {
      return this.sanitizeRecord(message as Record<string, unknown>);
    }
    return {
      event: 'application.value',
      valueType: typeof message,
    };
  }

  private sanitizeRecord(
    input: Record<string, unknown>,
  ): Record<string, unknown> {
    const output: Record<string, unknown> = {};
    for (const [rawKey, value] of Object.entries(input).slice(0, 64)) {
      const key = /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(rawKey)
        ? rawKey
        : 'invalidField';
      if (FORBIDDEN_FIELD.test(key)) {
        output[`${key}Redacted`] = true;
        continue;
      }
      if (typeof value === 'number') {
        output[key] = Number.isFinite(value) ? value : null;
        continue;
      }
      if (typeof value === 'boolean' || value === null) {
        output[key] = value;
        continue;
      }
      if (typeof value !== 'string') {
        if (Array.isArray(value)) output[`${key}Count`] = value.length;
        else if (value && typeof value === 'object') {
          output[`${key}FieldCount`] = Object.keys(value).length;
        }
        continue;
      }
      if (IDENTIFIER_FIELD.test(key)) {
        output[`${key.replace(/Id$/i, '')}Ref`] = pseudonymousOperationalRef(
          value,
          this.environment.LOG_PSEUDONYM_KEY,
        );
        continue;
      }
      if (SAFE_TEXT_FIELDS.has(key) && SAFE_TEXT.test(value)) {
        output[key] = value;
        continue;
      }
      output[`${key}Fingerprint`] = fingerprint(value);
    }
    if (typeof output.event !== 'string') output.event = 'application.event';
    return output;
  }
}

function fingerprint(value: string): string {
  return createHash('sha256').update(value.slice(0, 8_192)).digest('hex');
}

function defaultWrite(line: string, level: LogLevel): void {
  if (level === 'error' || level === 'fatal') process.stderr.write(`${line}\n`);
  else process.stdout.write(`${line}\n`);
}
