import { SetMetadata } from '@nestjs/common';

export const SKIP_HTTP_IDEMPOTENCY = 'http-idempotency:skip-response';

/**
 * Evita o cache HTTP generico quando a resposta revela material one-time ou
 * quando o dominio possui journal idempotente proprio. O endpoint continua
 * protegido por RBAC/step-up/rate limit; o servico de dominio permanece
 * responsavel pela deduplicacao quando aplicavel.
 */
export const SkipHttpIdempotency = () =>
  SetMetadata(SKIP_HTTP_IDEMPOTENCY, true);
