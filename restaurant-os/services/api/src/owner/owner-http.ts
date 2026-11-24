import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpStatus,
} from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';

/**
 * CABECALHOS DAS LEITURAS DO APP DO DONO.
 *
 * `Cache-Control: private, no-cache`: o aparelho pode guardar, mas pergunta
 * antes de usar. `ETag` forte e 304 com `If-None-Match`: a releitura de 20 em
 * 20 s do inicio nao baixa o corpo quando nada mudou.
 *
 * O ETag e o sha256 do corpo SEM os carimbos de quando foi lido (`asOf`,
 * `serverTime`): eles mudam a cada leitura e, com eles, o 304 nunca
 * aconteceria. 304 diz "o conteudo e o mesmo"; o cliente trata a resposta
 * como conferida agora.
 */
export const OWNER_READ_CACHE_CONTROL = 'private, no-cache';

const VOLATILE_KEYS = new Set(['asOf', 'serverTime']);

export function ownerEtag(body: unknown): string {
  const stable = JSON.stringify(body, (key, value: unknown) =>
    VOLATILE_KEYS.has(key) ? undefined : value,
  );
  const digest = createHash('sha256').update(stable).digest('base64url');
  return `"${digest.slice(0, 32)}"`;
}

/** `If-None-Match` casa com o ETag? Aceita lista e `*`; ETag fraco nao casa. */
export function etagMatches(
  header: string | string[] | undefined,
  etag: string,
): boolean {
  const raw = Array.isArray(header) ? header.join(',') : (header ?? '');
  return raw
    .split(',')
    .map((part) => part.trim())
    .some((candidate) => candidate === '*' || candidate === etag);
}

/**
 * Responde a leitura com os cabecalhos do app. Devolve `undefined` (e status
 * 304) quando o cliente ja tem este corpo.
 */
export function ownerRead<T>(
  request: Pick<Request, 'headers'>,
  response: Pick<Response, 'setHeader' | 'status'>,
  body: T,
): T | undefined {
  const etag = ownerEtag(body);
  response.setHeader('Cache-Control', OWNER_READ_CACHE_CONTROL);
  response.setHeader('ETag', etag);
  if (etagMatches(request.headers['if-none-match'], etag)) {
    response.status(HttpStatus.NOT_MODIFIED);
    return undefined;
  }
  return body;
}

/** "Tente de novo em N min" a partir dos segundos do `Retry-After`. */
export function retryMessage(seconds: number): string {
  if (seconds < 60) {
    return `Muitas mudanças seguidas. Tente de novo em ${Math.max(1, Math.ceil(seconds))} s.`;
  }
  return `Muitas mudanças seguidas. Tente de novo em ${Math.ceil(seconds / 60)} min.`;
}

/**
 * O limite de escrita do app (D7): o `ThrottlerGuard` ja poe `Retry-After`
 * com os segundos que faltam; este filtro troca a frase generica do 429 por
 * uma que usa ESSE numero, em vez de "espere 1 minuto" fixo.
 */
@Catch(ThrottlerException)
export class OwnerThrottleFilter implements ExceptionFilter {
  catch(_exception: ThrottlerException, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();
    const header = response.getHeader('Retry-After');
    const parsed = Number(Array.isArray(header) ? header[0] : header);
    const seconds = Number.isFinite(parsed) && parsed > 0 ? parsed : 60;
    if (!header) response.setHeader('Retry-After', String(seconds));
    response.status(HttpStatus.TOO_MANY_REQUESTS).json({
      statusCode: HttpStatus.TOO_MANY_REQUESTS,
      code: 'OWNER_WRITE_RATE_LIMITED',
      message: retryMessage(seconds),
      retryAfterSeconds: seconds,
    });
  }
}
