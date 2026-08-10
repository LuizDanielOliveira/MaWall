import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export const DEFAULT_CURSOR_LIMIT = 50;
export const MAX_CURSOR_LIMIT = 100;
const CURSOR_VERSION = 1;
const CURSOR_TTL_MS = 24 * 60 * 60 * 1_000;
const MAX_CLOCK_SKEW_MS = 5 * 60 * 1_000;

export interface CursorPage<T> {
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
  asOf: string;
}

export interface CursorQueryLike {
  pagination?: 'cursor' | 'offset';
  cursor?: string;
  limit?: number;
}

export interface CursorScope {
  tenantId: string;
  branchId?: string | null;
  resource: string;
  connectionId?: string | null;
  filters?: Record<string, unknown>;
}

export interface CursorPosition {
  createdAt: Date;
  id: string;
}

export interface PreparedCursorRequest {
  limit: number;
  asOf: Date;
  after: CursorPosition | null;
  scope: string;
  expiresAt: number;
}

type CursorPayload = {
  v: 1;
  s: string;
  a: string;
  c: string;
  i: string;
  e: number;
};

/**
 * Cursor interno assinado e vinculado ao escopo resolvido pelo servidor.
 *
 * O payload codificado nao e uma fronteira de autorizacao: todas as consultas
 * continuam recebendo tenant/filial da sessao. A assinatura impede alterar a
 * posicao ou reutilizar um cursor de outro tenant, conexao ou conjunto de
 * filtros sem que a API rejeite a requisicao.
 */
@Injectable()
export class OpaqueCursorCodec {
  private readonly secret: string;

  constructor(config: ConfigService) {
    // Reutiliza um segredo obrigatorio e ja rotacionado pelo runtime, com
    // separacao de dominio no HMAC. Nao cria uma nova dependencia de config.
    this.secret = config.getOrThrow<string>('JWT_ACCESS_SECRET');
  }

  prepare(
    query: CursorQueryLike,
    scopeInput: CursorScope,
    now = new Date(),
  ): PreparedCursorRequest {
    const limit = normalizeCursorLimit(query.limit);
    const scope = cursorScope(scopeInput);
    const decoded = this.decode(query.cursor, scope, now.getTime());
    return {
      limit,
      asOf: decoded ? new Date(decoded.a) : now,
      after: decoded ? { createdAt: new Date(decoded.c), id: decoded.i } : null,
      scope,
      expiresAt: decoded?.e ?? now.getTime() + CURSOR_TTL_MS,
    };
  }

  page<T>(
    rows: readonly T[],
    request: PreparedCursorRequest,
    position: (row: T) => CursorPosition,
  ): CursorPage<T> {
    const hasMore = rows.length > request.limit;
    const items = rows.slice(0, request.limit);
    const last = hasMore ? items.at(-1) : undefined;
    return {
      items,
      nextCursor: last ? this.encode(position(last), request) : null,
      hasMore,
      asOf: request.asOf.toISOString(),
    };
  }

  private encode(
    position: CursorPosition,
    request: PreparedCursorRequest,
  ): string {
    if (
      !(position.createdAt instanceof Date) ||
      !Number.isFinite(position.createdAt.getTime()) ||
      position.createdAt.getTime() > request.asOf.getTime() ||
      typeof position.id !== 'string' ||
      position.id.length < 1 ||
      position.id.length > 191
    ) {
      throw invalidCursor();
    }
    const payload: CursorPayload = {
      v: CURSOR_VERSION,
      s: request.scope,
      a: request.asOf.toISOString(),
      c: position.createdAt.toISOString(),
      i: position.id,
      e: request.expiresAt,
    };
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString(
      'base64url',
    );
    return `${encoded}.${this.sign(encoded)}`;
  }

  private decode(
    encoded: string | undefined,
    expectedScope: string,
    now: number,
  ): CursorPayload | null {
    if (!encoded) return null;
    if (encoded.length > 4_096) throw invalidCursor();
    const parts = encoded.split('.');
    if (parts.length !== 2 || !parts[0] || !parts[1]) {
      throw invalidCursor();
    }

    const expected = Buffer.from(this.sign(parts[0]), 'base64url');
    const received = Buffer.from(parts[1], 'base64url');
    if (
      received.length !== expected.length ||
      !timingSafeEqual(received, expected)
    ) {
      throw invalidCursor();
    }

    try {
      const payload = JSON.parse(
        Buffer.from(parts[0], 'base64url').toString('utf8'),
      ) as CursorPayload;
      const asOf = parseIso(payload.a);
      const createdAt = parseIso(payload.c);
      if (
        payload.v !== CURSOR_VERSION ||
        payload.s !== expectedScope ||
        !/^[a-f0-9]{64}$/.test(payload.s) ||
        typeof payload.i !== 'string' ||
        payload.i.length < 1 ||
        payload.i.length > 191 ||
        !Number.isSafeInteger(payload.e) ||
        payload.e <= now ||
        asOf.getTime() > now + MAX_CLOCK_SKEW_MS ||
        createdAt.getTime() > asOf.getTime()
      ) {
        throw invalidCursor();
      }
      return payload;
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      throw invalidCursor();
    }
  }

  private sign(payload: string) {
    return createHmac('sha256', this.secret)
      .update('restaurant-os:internal-cursor:v1:', 'utf8')
      .update(payload, 'utf8')
      .digest('base64url');
  }
}

export function isCursorRequest(query: CursorQueryLike): boolean {
  return query.pagination === 'cursor' || Boolean(query.cursor);
}

export function normalizeCursorLimit(value: number | undefined): number {
  const limit = value ?? DEFAULT_CURSOR_LIMIT;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_CURSOR_LIMIT) {
    throw new BadRequestException({
      code: 'CURSOR_LIMIT_INVALID',
      message: `O limite da paginacao por cursor deve estar entre 1 e ${MAX_CURSOR_LIMIT}.`,
    });
  }
  return limit;
}

/** Prisma-compatible fragment for `(createdAt DESC, id DESC)`. */
export function descendingDateIdWhere(
  field: string,
  request: PreparedCursorRequest,
): Record<string, unknown> {
  const snapshot = { [field]: { lte: request.asOf } };
  if (!request.after) return snapshot;
  return {
    AND: [
      snapshot,
      {
        OR: [
          { [field]: { lt: request.after.createdAt } },
          { [field]: request.after.createdAt, id: { lt: request.after.id } },
        ],
      },
    ],
  };
}

function cursorScope(scope: CursorScope): string {
  return createHash('sha256').update(stableJson(scope), 'utf8').digest('hex');
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableJson).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

function parseIso(value: unknown): Date {
  if (typeof value !== 'string') throw invalidCursor();
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString() !== value) {
    throw invalidCursor();
  }
  return parsed;
}

function invalidCursor() {
  return new BadRequestException({
    type: 'https://restaurant-os.dev/problems/invalid-cursor',
    title: 'Cursor invalido',
    status: 400,
    detail:
      'O cursor esta malformado, expirado, fora de escopo ou foi alterado.',
  });
}
