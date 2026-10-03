import {
  Body,
  Controller,
  Header,
  HttpCode,
  Ip,
  Post,
  Req,
  Res,
  Optional,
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
  CustomerRecoveryEmailDto,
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
import { StoreCustomerDeviceSessionService } from './store-customer-device-session.service';
import type { Request, Response } from 'express';
import { sessionInvalid } from './store-customer.errors';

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
  constructor(
    private readonly passwords: StoreCustomerPasswordService,
    @Optional() private readonly devices?: StoreCustomerDeviceSessionService,
  ) {}

  private deviceTransport(request?: Request) {
    if (request?.headers['x-customer-session-transport'] === undefined)
      return null;
    if (!this.devices) throw sessionInvalid();
    this.devices.assertTransport(request);
    return this.devices;
  }

  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @RateLimitFailClosed()
  @SkipHttpIdempotency({
    reason: 'AUTH_PROTOCOL',
    justification:
      'HttpOnly customer refresh rotates credentials under a server-side account lock; no credential enters HTTP idempotency receipts.',
  })
  @Header('Cache-Control', 'no-store')
  @HttpCode(200)
  @Post('s/:storeSlug/auth/session/refresh')
  refresh(
    @CurrentStore() store: ResolvedStore,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    if (!this.devices) throw sessionInvalid();
    return this.devices.refresh(store, request, response);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @RateLimitFailClosed()
  @SkipHttpIdempotency({
    reason: 'AUTH_PROTOCOL',
    justification:
      'Customer logout revokes the cookie-bound device and its access tokens; Set-Cookie must not be replayed from a body receipt.',
  })
  @Header('Cache-Control', 'no-store')
  @HttpCode(204)
  @Post('s/:storeSlug/auth/session/logout')
  logoutDevice(
    @CurrentStore() store: ResolvedStore,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    if (!this.devices) throw sessionInvalid();
    return this.devices.logout(store, request, response);
  }

  @RequireCustomerSession()
  @Throttle({ default: { limit: 5, ttl: 3_600_000 } })
  @AccountThrottle({ limit: 3, ttlMs: 3_600_000 })
  @RateLimitFailClosed()
  @SkipHttpIdempotency({
    reason: 'AUTH_PROTOCOL',
    justification:
      'Proof of current password links an optional recovery email; the password and verification credentials must never enter durable HTTP receipts.',
  })
  @Header('Cache-Control', 'no-store')
  @HttpCode(202)
  @Post('s/:storeSlug/auth/email/add')
  addEmail(
    @CurrentStore() store: ResolvedStore,
    @CurrentCustomer() customer: CustomerAccountBinding,
    @Body() dto: CustomerRecoveryEmailDto,
  ) {
    return this.passwords.addRecoveryEmail(
      store,
      customer.accountId,
      dto.email,
      dto.password,
    );
  }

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
  async register(
    @CurrentStore() store: ResolvedStore,
    @Body() dto: CustomerPasswordRegisterDto,
    @Ip() ip: string,
    @Req() request?: Request,
    @Res({ passthrough: true }) response?: Response,
  ) {
    const devices = this.deviceTransport(request);
    const login = await this.passwords.register(store, dto, ip);
    return devices && request && response
      ? devices.attach(store, login, request, response)
      : login;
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
  async login(
    @CurrentStore() store: ResolvedStore,
    @Body() dto: CustomerPasswordLoginDto,
    @Ip() ip: string,
    @Req() request?: Request,
    @Res({ passthrough: true }) response?: Response,
  ) {
    const devices = this.deviceTransport(request);
    const login = await this.passwords.login(store, dto, ip);
    return devices && request && response
      ? devices.attach(store, login, request, response)
      : login;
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
    @Ip() ip: string,
  ) {
    // O IP so entra na trilha do link da EQUIPE (M2), como hash com sal.
    return this.passwords.consumeLink(
      store,
      dto.token,
      'PASSWORD_RESET',
      dto.password,
      ip,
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
