import type { LoggerService } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { resolveBuildIdentity } from '../config/build-identity';
import { currentRequestCorrelation } from './request-context.service';
import { pseudonymousOperationalRef, safeErrorDescriptor } from './safe-log';

type LogLevel = 'debug' | 'error' | 'fatal' | 'info' | 'verbose' | 'warn';

type StructuredLoggerOptions = {
  environment?: NodeJS.ProcessEnv;
  now?: () => Date;
  write?: (line: string, level: LogLevel) => void;
};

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
  private readonly releaseSha: string | null;

  constructor(options: StructuredLoggerOptions = {}) {
    this.environment = options.environment ?? process.env;
    this.now = options.now ?? (() => new Date());
    this.write = options.write ?? defaultWrite;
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
