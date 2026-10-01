import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Headers,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Equals, IsBoolean, IsString, Matches } from 'class-validator';
import { PublicRoute } from '../../auth/decorators/public-route.decorator';
import {
  ReleaseCapabilityGuard,
  RequireReleaseCapability,
} from '../../config/release-capability.guard';
import { RequireIdempotency } from '../../domain-events/require-idempotency.decorator';
import { RateLimitFailClosed } from '../../rate-limit/rate-limit-failure-policy.decorator';
import { CurrentStore } from '../decorators/current-store.decorator';
import type { ResolvedStore } from '../public-store-resolver.service';
import { PublicStoreGuard } from '../public-store.guard';
import {
  AccountThrottle,
  StoreCustomerAccountThrottleGuard,
} from './store-customer-account-throttle.guard';
import {
  CurrentCustomer,
  type CustomerAccountBinding,
  RequireCustomerSession,
  StoreCustomerGuard,
} from './store-customer.guard';
import { StoreCustomerWalletService } from './store-customer-wallet.service';
export class SaveCustomerCardDto {
  @IsString() @Matches(/^[A-Za-z0-9_-]{16,128}$/) token!: string;
  @IsBoolean() @Equals(true) consent!: boolean;
}
@PublicRoute(
  'Carteira autenticada da loja: sessão opaca vinculada ao tenant, e-mail verificado, merchant e ambiente PSP; token de uso único, sem PAN/CVV, gate próprio desligado por padrão.',
)
@ApiExcludeController()
@RequireReleaseCapability('PUBLIC_CUSTOMER_ACCOUNT')
@RequireCustomerSession()
@UseGuards(
  ReleaseCapabilityGuard,
  PublicStoreGuard,
  StoreCustomerGuard,
  StoreCustomerAccountThrottleGuard,
)
@Controller('public/v1')
export class PublicCustomerWalletController {
  constructor(private readonly wallet: StoreCustomerWalletService) {}
  @Get('s/:storeSlug/me/cards')
  @Header('Cache-Control', 'no-store')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @AccountThrottle({ limit: 30, ttlMs: 60000 })
  list(
    @CurrentStore() store: ResolvedStore,
    @CurrentCustomer() customer: CustomerAccountBinding,
  ) {
    return this.wallet.list(store, customer.accountId);
  }
  @Post('s/:storeSlug/me/cards')
  @Header('Cache-Control', 'no-store')
  @RequireIdempotency({ scope: 'customer-card.save', execution: 'domain' })
  @RateLimitFailClosed()
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @AccountThrottle({ limit: 10, ttlMs: 60000 })
  save(
    @CurrentStore() store: ResolvedStore,
    @CurrentCustomer() customer: CustomerAccountBinding,
    @Body() dto: SaveCustomerCardDto,
    @Headers('idempotency-key') key: string,
  ) {
    return this.wallet.save(
      store,
      customer.accountId,
      dto.token,
      dto.consent,
      key,
    );
  }
  @Delete('s/:storeSlug/me/cards/:id')
  @Header('Cache-Control', 'no-store')
  @RequireIdempotency({ scope: 'customer-card.remove', execution: 'domain' })
  @RateLimitFailClosed()
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @AccountThrottle({ limit: 10, ttlMs: 60000 })
  remove(
    @CurrentStore() store: ResolvedStore,
    @CurrentCustomer() customer: CustomerAccountBinding,
    @Param('id') id: string,
    @Headers('idempotency-key') key: string,
  ) {
    return this.wallet.remove(store, customer.accountId, id, key);
  }
}
