import {
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Optional,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { PublicRoute } from '../../auth/decorators/public-route.decorator';
import {
  ReleaseCapabilityGuard,
  RequireReleaseCapability,
} from '../../config/release-capability.guard';
import { runCriticalPublicCommand } from '../../domain-events/critical-command';
import { IdempotencyService } from '../../domain-events/idempotency.service';
import { RequireIdempotency } from '../../domain-events/require-idempotency.decorator';
import { RateLimitFailClosed } from '../../rate-limit/rate-limit-failure-policy.decorator';
import {
  AccountThrottle,
  StoreCustomerAccountThrottleGuard,
} from '../customer/store-customer-account-throttle.guard';
import {
  CurrentCustomer,
  RequireCustomerSession,
  StoreCustomerGuard,
  type CustomerAccountBinding,
} from '../customer/store-customer.guard';
import { CurrentStore } from '../decorators/current-store.decorator';
import type { ResolvedStore } from '../public-store-resolver.service';
import { PublicStoreGuard } from '../public-store.guard';
import { LoyaltyService, type RedeemResult } from './loyalty.service';

const REDEEM_IDEMPOTENCY = { scope: 'loyalty.redeem' } as const;

/**
 * O RESGATE — a unica rota anonima-com-Bearer do clube (plano §3.2).
 *
 * TRES GUARDS, nesta ordem: `PublicStoreGuard` (a loja pelo slug),
 * `StoreCustomerGuard` (o Bearer opaco do cliente, sessao viva no tenant DA
 * loja — B2) e `StoreCustomerAccountThrottleGuard` (teto POR CONTA, S-18,
 * porque o teto por IP nao segura um titular atras de 4G rotativo).
 *
 * O que impede dois cupons de um saldo so nao esta aqui: esta no CAS + trava
 * por conta do servico (S-03 (5)). Aqui fica a idempotencia da CHAMADA
 * (`Idempotency-Key`): o replay devolve o mesmo cupom em vez de tentar
 * debitar de novo.
 */
@PublicRoute(
  'Resgate de recompensa do clube pelo cliente da loja publica. Autorizada pelo ' +
    'token opaco de sessao do cliente (StoreCustomerGuard: SHA-256 no banco, ' +
    'tenantId da loja no where, sessao nao revogada e dentro da validade) e ' +
    'protegida por uso unico por resgate: Idempotency-Key obrigatoria, CAS de ' +
    'saldo com trava consultiva por conta (dois resgates simultaneos produzem UM ' +
    'cupom), teto de 5 chamadas por 10 minutos por IP e teto por conta. Devolve ' +
    'o codigo do cupom preso a conta e a validade — nunca dados de outra conta.',
)
@ApiExcludeController()
@RequireReleaseCapability('PUBLIC_CUSTOMER_ACCOUNT')
@UseGuards(
  ReleaseCapabilityGuard,
  PublicStoreGuard,
  StoreCustomerGuard,
  StoreCustomerAccountThrottleGuard,
)
@Controller('public/v1')
export class PublicLoyaltyController {
  constructor(
    private readonly loyalty: LoyaltyService,
    @Optional() private readonly idempotency?: IdempotencyService,
  ) {}

  @Get('s/:storeSlug/me/loyalty')
  @RequireCustomerSession()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @AccountThrottle({ limit: 60, ttlMs: 60_000 })
  @RateLimitFailClosed()
  @Header('Cache-Control', 'no-store')
  @Header('X-Robots-Tag', 'noindex, nofollow, noarchive')
  @Header('Referrer-Policy', 'no-referrer')
  catalog(
    @CurrentStore() store: ResolvedStore,
    @CurrentCustomer() account: CustomerAccountBinding,
  ) {
    return this.loyalty.catalogFor(store, account.accountId);
  }

  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  @AccountThrottle({ limit: 10, ttlMs: 600_000 })
  @RateLimitFailClosed()
  @RequireCustomerSession()
  @RequireIdempotency(REDEEM_IDEMPOTENCY)
  @Header('Cache-Control', 'no-store')
  @Header('X-Robots-Tag', 'noindex, nofollow, noarchive')
  @Header('Referrer-Policy', 'no-referrer')
  @HttpCode(201)
  @Post('s/:storeSlug/me/loyalty/redeem/:rewardId')
  redeem(
    @CurrentStore() store: ResolvedStore,
    @CurrentCustomer() account: CustomerAccountBinding,
    @Param('rewardId') rewardId: string,
    @Headers('idempotency-key') key?: string,
  ): Promise<RedeemResult> {
    return runCriticalPublicCommand(this.idempotency, store, {
      ...REDEEM_IDEMPOTENCY,
      key,
      request: { accountId: account.accountId, rewardId },
      resourceType: 'LoyaltyLedgerEntry',
      handler: () =>
        this.loyalty.redeem(store, { accountId: account.accountId }, rewardId),
    });
  }
}
