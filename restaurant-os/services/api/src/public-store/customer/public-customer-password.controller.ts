import {
  Body,
  Controller,
  Header,
  HttpCode,
  Ip,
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
import { SkipHttpIdempotency } from '../../domain-events/skip-http-idempotency.decorator';
import { RateLimitFailClosed } from '../../rate-limit/rate-limit-failure-policy.decorator';
import { CurrentStore } from '../decorators/current-store.decorator';
import type { ResolvedStore } from '../public-store-resolver.service';
import { PublicStoreGuard } from '../public-store.guard';
import {
  CustomerEmailTokenDto,
  CustomerPasswordForgotDto,
  CustomerPasswordLoginDto,
  CustomerPasswordRegisterDto,
  CustomerPasswordResetDto,
} from './dto/store-customer-password.dto';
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
import { StoreCustomerPasswordService } from './store-customer-password.service';

@PublicRoute(
  'Conta publica por senha: capacidade default-off, loja e filial ativas, CAPTCHA estrito na entrada, limites por IP e telefone, hash Argon2id, token de recuperacao de alta entropia de uso unico vinculado ao tenant. Endpoints de sessao exigem Bearer do proprio cliente.',
)
@ApiExcludeController()
@RequireReleaseCapability('PUBLIC_CUSTOMER_PASSWORD_LOGIN')
@UseGuards(
  ReleaseCapabilityGuard,
  PublicStoreGuard,
  StoreCustomerGuard,
  StoreCustomerAccountThrottleGuard,
)
@Controller('public/v1')
export class PublicCustomerPasswordController {
  constructor(private readonly passwords: StoreCustomerPasswordService) {}

  @Throttle({ default: { limit: 10, ttl: 600_000 } })
  @RateLimitFailClosed()
  @SkipHttpIdempotency({
    reason: 'AUTH_PROTOCOL',
    justification:
      'Cadastro atomico com unicidade tenant+telefone; emitir um recibo persistiria e reproduziria senha e credencial da sessao.',
  })
  @Header('Cache-Control', 'no-store')
  @HttpCode(201)
  @Post('s/:storeSlug/auth/password/register')
  register(
    @CurrentStore() store: ResolvedStore,
    @Body() dto: CustomerPasswordRegisterDto,
    @Ip() ip: string,
  ) {
    return this.passwords.register(store, dto, ip);
  }

  @Throttle({ default: { limit: 20, ttl: 600_000 } })
  @RateLimitFailClosed()
  @SkipHttpIdempotency({
    reason: 'AUTH_PROTOCOL',
    justification:
      'Prova de senha com CAPTCHA e teto persistente por telefone; sessoes nunca sao guardadas em recibos HTTP reproduziveis.',
  })
  @Header('Cache-Control', 'no-store')
  @HttpCode(200)
  @Post('s/:storeSlug/auth/password/login')
  login(
    @CurrentStore() store: ResolvedStore,
    @Body() dto: CustomerPasswordLoginDto,
    @Ip() ip: string,
  ) {
    return this.passwords.login(store, dto, ip);
  }

  @Throttle({ default: { limit: 10, ttl: 600_000 } })
  @RateLimitFailClosed()
  @SkipHttpIdempotency({
    reason: 'AUTH_PROTOCOL',
    justification:
      'Recuperacao emite token novo com invalidacao atomica do anterior e teto por telefone; resposta uniforme sem revelar conta ou token.',
  })
  @Header('Cache-Control', 'no-store')
  @HttpCode(202)
  @Post('s/:storeSlug/auth/password/forgot')
  forgot(
    @CurrentStore() store: ResolvedStore,
    @Body() dto: CustomerPasswordForgotDto,
    @Ip() ip: string,
  ) {
    return this.passwords.forgot(store, dto, ip);
  }

  @Throttle({ default: { limit: 10, ttl: 600_000 } })
  @RateLimitFailClosed()
  @SkipHttpIdempotency({
    reason: 'AUTH_PROTOCOL',
    justification:
      'Token aleatorio com hash, finalidade e tenant; consumo CAS de uso unico troca senha e revoga todas sessoes na mesma transacao.',
  })
  @Header('Cache-Control', 'no-store')
  @HttpCode(204)
  @Post('s/:storeSlug/auth/password/reset')
  reset(
    @CurrentStore() store: ResolvedStore,
    @Body() dto: CustomerPasswordResetDto,
  ) {
    return this.passwords.consumeLink(
      store,
      dto.token,
      'PASSWORD_RESET',
      dto.password,
    );
  }

  @Throttle({ default: { limit: 10, ttl: 600_000 } })
  @RateLimitFailClosed()
  @SkipHttpIdempotency({
    reason: 'AUTH_PROTOCOL',
    justification:
      'Prova de posse do e-mail por token de finalidade exclusiva e uso unico; CAS no banco recusa reapresentacao e nunca muda a senha.',
  })
  @Header('Cache-Control', 'no-store')
  @HttpCode(204)
  @Post('s/:storeSlug/auth/email/verify')
  verifyEmail(
    @CurrentStore() store: ResolvedStore,
    @Body() dto: CustomerEmailTokenDto,
  ) {
    return this.passwords.consumeLink(store, dto.token, 'VERIFY_EMAIL');
  }

  @RequireCustomerSession()
  @Throttle({ default: { limit: 10, ttl: 600_000 } })
  @AccountThrottle({ limit: 3, ttlMs: 3600_000 })
  @RateLimitFailClosed()
  @SkipHttpIdempotency({
    reason: 'AUTH_PROTOCOL',
    justification:
      'Reemissao de token invalida o anterior atomicamente, limitada por conta autenticada; token nunca retorna ao cliente ou ao journal HTTP.',
  })
  @Header('Cache-Control', 'no-store')
  @HttpCode(202)
  @Post('s/:storeSlug/auth/email/resend')
  resend(
    @CurrentStore() store: ResolvedStore,
    @CurrentCustomer() account: CustomerAccountBinding,
  ) {
    return this.passwords.resend(store, account.accountId);
  }
}
