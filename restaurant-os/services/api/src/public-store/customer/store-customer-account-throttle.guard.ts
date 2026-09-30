import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { Response } from 'express';
import type { QuoteQuotaStore } from '../../common/quota-window.store';
import {
  accountRateLimitTracker,
  resolvePublicStoreIpHashSalt,
} from '../../rate-limit/account-rate-limit.tracker';
import { FAIL_CLOSED_KEY_PREFIX } from '../../rate-limit/redis-throttler.storage';
import { QUOTE_QUOTA_STORE } from '../quote-quota.service';
import {
  accountRateLimitUnavailable,
  StoreCustomerRateLimitedException,
} from './store-customer.errors';
import type { CustomerRequest } from './store-customer.guard';

export type AccountThrottlePolicy = { limit: number; ttlMs: number };

export const ACCOUNT_THROTTLE = 'store-customer:account-throttle';

/** Teto POR CONTA da rota, somado ao `@Throttle` por IP que ja existe. */
export const AccountThrottle = (policy: AccountThrottlePolicy) =>
  SetMetadata(ACCOUNT_THROTTLE, policy);

/**
 * O SEGUNDO TETO DAS ROTAS BEARER (S-18) — por conta, e nao por IP.
 *
 * O `ThrottlerGuard` global conta por IP e roda ANTES de a sessao existir; um
 * titular atras de IPs rotativos (CGNAT, 4G) passaria por ele e martelaria
 * `PUT /me/addresses` — cada uma uma escrita. Este guard roda DEPOIS do
 * `StoreCustomerGuard`, quando a conta ja esta vinculada, e conta por
 * `sha256(sal:accountId)` (`accountRateLimitTracker`).
 *
 * REUSA O CONTADOR DA CASA (`QuoteQuotaStore`, o mesmo Lua atomico no Redis da
 * cota de cotacao e do antifraude do checkout), e nao um `ThrottlerGuard`
 * herdado: o `getTracker` do modulo global vence o da subclasse, entao herdar
 * daria um guard que parece contar por conta e conta por IP.
 *
 * FALHA FECHADA NAS ESCRITAS, pelo contrato do prefixo `closed:` de
 * `redis-throttler.storage.ts`: com o Redis fora do ar o contador cai para a
 * memoria do processo (`degraded`), e N instancias passariam a dar N vezes o
 * teto. Numa leitura isso e aceitavel (o dano e carga); numa escrita e o teto
 * deixando de existir — entao a escrita recebe 503 e nao e contada por
 * processo. O visitante SEM conta (rota anonima) nao chega aqui: para ele o
 * teto por IP e o unico que existe.
 */
@Injectable()
export class StoreCustomerAccountThrottleGuard implements CanActivate {
  constructor(
    @Inject(QUOTE_QUOTA_STORE) private readonly store: QuoteQuotaStore,
    private readonly config: ConfigService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const policy = this.reflector.getAllAndOverride<
      AccountThrottlePolicy | undefined
    >(ACCOUNT_THROTTLE, [context.getHandler(), context.getClass()]);
    if (!policy) return true;

    const request = context.switchToHttp().getRequest<CustomerRequest>();
    const binding = request.customerAccount;
    if (!binding) return true;

    const salt = resolvePublicStoreIpHashSalt(this.config);
    const tracker = accountRateLimitTracker(salt, binding.accountId);
    // `sca` = store customer account. O nome do handler separa os tetos das
    // rotas dentro do MESMO Redis; sem ele `GET /me` e `PUT /me` dividiriam
    // a mesma janela.
    const key = `${FAIL_CLOSED_KEY_PREFIX}sca:${context.getClass().name}:${context.getHandler().name}:${tracker}`;

    const reservation = await this.store.reserve(
      key,
      policy.limit,
      policy.ttlMs,
    );

    const isWrite = request.method !== 'GET' && request.method !== 'HEAD';
    if (reservation.degraded && isWrite) throw accountRateLimitUnavailable();

    if (!reservation.allowed) {
      // Nunca zero: zero mandaria a tela tentar de novo agora e cair na mesma
      // recusa (`QuoteQuotaReservation.retryAfterSeconds`).
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil(reservation.resetInMs / 1_000),
      );
      const response = context.switchToHttp().getResponse<Response>();
      response?.setHeader?.('Retry-After', String(retryAfterSeconds));
      throw new StoreCustomerRateLimitedException(retryAfterSeconds);
    }
    return true;
  }
}
