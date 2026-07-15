import { randomUUID } from 'node:crypto';
import {
  type CallHandler,
  type ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import {
  catchError,
  concatMap,
  dematerialize,
  from,
  map,
  materialize,
  of,
  type Observable,
  switchMap,
  throwError,
} from 'rxjs';
import {
  QuotaExceededException,
  UsageReservationsService,
} from '../commercial/usage-reservations.service';
import type { PartnerAuthenticatedRequest } from './partner-api.types';

const PARTNER_API_USAGE_METRIC = 'partner_api.requests.monthly';

@Injectable()
export class PartnerUsageInterceptor implements NestInterceptor {
  constructor(private readonly usage: UsageReservationsService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context
      .switchToHttp()
      .getRequest<PartnerAuthenticatedRequest>();
    const principal = request.partner;
    if (!principal) return next.handle();

    // Nunca usa um request-id fornecido pelo cliente como chave de consumo;
    // reuso controlado pelo chamador não pode transformar quota em no-op.
    const requestId = randomUUID();
    const reservationKey = `partner:${principal.credentialId}:${requestId}`;

    return from(
      this.usage.reserveForCurrentPeriod({
        tenantId: principal.tenantId,
        branchId: principal.branchId,
        metric: PARTNER_API_USAGE_METRIC,
        reservationKey,
        quantity: 1,
        expiresAt: new Date(Date.now() + 5 * 60_000),
      }),
    ).pipe(
      catchError((error: unknown) =>
        throwError(() =>
          error instanceof QuotaExceededException
            ? partnerQuotaExceeded(error)
            : error,
        ),
      ),
      switchMap(() =>
        next.handle().pipe(
          // Every authenticated request consumes quota, including requests
          // rejected by validation or the handler. Releasing on errors lets a
          // valid credential bypass the commercial and abuse boundary simply
          // by generating failing requests.
          materialize(),
          concatMap((notification) => {
            if (notification.kind === 'C') return of(notification);
            return from(
              this.usage.finalize(
                principal.tenantId,
                PARTNER_API_USAGE_METRIC,
                reservationKey,
                1,
                {
                  credentialId: principal.credentialId,
                  outcome:
                    notification.kind === 'E' ? 'handler_error' : 'success',
                },
              ),
            ).pipe(
              map(() => notification),
              // Preserve the handler's original error. A transient accounting
              // failure must not turn a domain 4xx/5xx into an unrelated one.
              catchError((finalizationError: unknown) =>
                notification.kind === 'E'
                  ? of(notification)
                  : throwError(() => finalizationError),
              ),
            );
          }),
          dematerialize(),
        ),
      ),
    );
  }
}

function partnerQuotaExceeded(error: QuotaExceededException) {
  return new HttpException(
    {
      type: 'https://restaurant-os.dev/problems/partner-quota-exceeded',
      title: 'Partner API quota exceeded',
      detail: 'A cota mensal da Partner API foi atingida.',
      code: 'PARTNER_API_QUOTA_EXCEEDED',
      limit: error.decision.limit,
      remaining: error.decision.remaining,
    },
    HttpStatus.TOO_MANY_REQUESTS,
  );
}
