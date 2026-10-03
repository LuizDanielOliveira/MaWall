import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Headers,
  HttpCode,
  Ip,
  NotFoundException,
  Optional,
  Param,
  Post,
  Put,
  ServiceUnavailableException,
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
import { SkipHttpIdempotency } from '../../domain-events/skip-http-idempotency.decorator';
import { RateLimitFailClosed } from '../../rate-limit/rate-limit-failure-policy.decorator';
import { CurrentStore } from '../decorators/current-store.decorator';
import type { ResolvedStore } from '../public-store-resolver.service';
import { PublicStoreGuard } from '../public-store.guard';
import { DataSubjectService } from '../../customers/data-subject.service';
import {
  AddAddressDto,
  EraseOwnAccountDto,
  OtpRequestDto,
  OtpVerifyDto,
  UpdateMeDto,
} from './dto/store-customer.dto';
import {
  AccountThrottle,
  StoreCustomerAccountThrottleGuard,
} from './store-customer-account-throttle.guard';
import {
  StoreCustomerAccountService,
  type StoreCustomerProfileView,
} from './store-customer-account.service';
import {
  StoreCustomerAddressService,
  type StoreCustomerAddressView,
} from './store-customer-address.service';
import { StoreCustomerOrdersService } from './store-customer-orders.service';
import { StoreCustomerOtpService } from './store-customer-otp.service';
import { sessionInvalid } from './store-customer.errors';
import {
  CurrentCustomer,
  type CustomerAccountBinding,
  RequireCustomerSession,
  StoreCustomerGuard,
} from './store-customer.guard';

/**
 * Escopos do kernel idempotente das escritas da conta (um por rota — o
 * inventario `http-idempotency-route-inventory.spec.ts` exige unicidade).
 */
const CUSTOMER_IDEMPOTENCY = {
  updateMe: { scope: 'customer-account.update' },
  addAddress: { scope: 'customer-address.add' },
  updateAddress: { scope: 'customer-address.update' },
  removeAddress: { scope: 'customer-address.remove' },
} as const;

/** O corpo de `GET /me` — e o que `PUT /me` e as rotas de endereco devolvem. */
export type StoreCustomerMeResponse = StoreCustomerProfileView & {
  addresses: StoreCustomerAddressView[];
};

/**
 * A CONTA DO CLIENTE NA SUPERFICIE ANONIMA (Loja App v5, plano §3.2, D8).
 *
 * Controller NOVO no mesmo modulo, e nao rotas a mais em
 * `public-store.controller.ts` (D24): a superficie da conta tem outra
 * credencial (o token opaco de sessao), outro teto (por conta) e outra
 * capacidade de release.
 *
 * QUATRO GUARDS, NESTA ORDEM, e cada um fecha uma porta:
 *   1. `ReleaseCapabilityGuard` — `PUBLIC_CUSTOMER_LOGIN` nasce desligada e so
 *      resolve `true` com captcha ativo + canal real + credencial no cofre
 *      (Wave 1a); desligada, TODA rota daqui e 404 identico a rota inexistente;
 *   2. `PublicStoreGuard` — resolve o slug e vincula tenant+filial ao contexto,
 *      como no resto da loja;
 *   3. `StoreCustomerGuard` — exige o setting da FILIAL (`publicCustomerLoginEnabled`,
 *      mesmo 404) e, nas rotas marcadas, o Bearer valido (401 uniforme);
 *   4. `StoreCustomerAccountThrottleGuard` — o teto POR CONTA, somado ao por IP.
 *
 * NENHUMA rota daqui e cacheavel (`no-store`): tudo e por pessoa. E nenhuma
 * rota daqui le `customerPhone` como chave (S-09) — o spec do modulo faz o
 * grep negativo.
 */
@PublicRoute(
  'Conta do cliente da loja publica (Loja App v5). Nao sao rotas sem guarda: ' +
    'ReleaseCapabilityGuard (PUBLIC_CUSTOMER_LOGIN, nasce desligada e responde 404 ' +
    'indistinguivel de rota inexistente), PublicStoreGuard (slug unico e ativo, ' +
    'tenant vinculado ao contexto, isolamento estrito) e StoreCustomerGuard ' +
    '(setting da filial e o token opaco de sessao do cliente, SHA-256 no banco, ' +
    'validade absoluta + janela deslizante, revogavel) tomam o lugar do JWT.',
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
export class PublicCustomerController {
  constructor(
    private readonly otp: StoreCustomerOtpService,
    private readonly accounts: StoreCustomerAccountService,
    private readonly addresses: StoreCustomerAddressService,
    private readonly orders: StoreCustomerOrdersService,
    // Opcional pelo mesmo contrato de `PublicStoreController`: um spec monta o
    // controller a mao sem kernel; producao o injeta pelo modulo.
    @Optional() private readonly idempotency?: IdempotencyService,
    /*
     * "Excluir minha conta" (onda R1). Por ULTIMO e opcional pela mesma regra
     * dos specs que constroem este controller por posicao; sem ele a rota
     * recusa fechada (503), nunca finge que excluiu.
     */
    @Optional() private readonly dataSubject?: DataSubjectService,
  ) {}

  /**
   * Pedir o codigo. Responde 202 SEMPRE — ver `StoreCustomerOtpService.request`
   * para a lista do que NAO envia nada e ainda assim recebe o mesmo corpo.
   *
   * Sem recibo de idempotencia de proposito (`AUTH_PROTOCOL`, como as rotas de
   * `/auth`): um replay devolveria um `challengeId` ANTIGO para um codigo que a
   * reemissao ja substituiu — o cliente veria "codigo enviado" e digitaria um
   * codigo que o servidor recusa. Quem protege esta rota de repeticao sao os
   * tetos por telefone (3/10 min) e o captcha por chamada; e ela nao roda
   * dentro de transacao porque fala com o captcha e com o provedor.
   */
  @PublicRoute(
    'Pedido do codigo de login do cliente da loja publica: isca contra robo (captcha ' +
      'obrigatorio e estrito, sem captcha nada e enviado), teto de 20 por 10 min por ' +
      'IP, 3 por 10 min e 10 por dia por telefone, teto de N por hora por filial ' +
      '(publicOtpHourlyCap) e teto diario por conta do restaurante; codigo de uso ' +
      'unico com HMAC, 5 minutos e 5 tentativas. Responde 202 uniforme sem revelar ' +
      'se enviou.',
  )
  @Throttle({ default: { limit: 20, ttl: 600_000 } })
  @RateLimitFailClosed()
  @SkipHttpIdempotency({
    reason: 'AUTH_PROTOCOL',
    justification:
      'Emite um desafio de autenticacao por chamada; um recibo devolveria um challengeId substituido pela reemissao, e a rota fala com captcha e provedor fora de transacao. Os tetos por telefone sao a protecao contra repeticao.',
  })
  @Header('Cache-Control', 'no-store')
  @HttpCode(202)
  @Post('s/:storeSlug/auth/otp/request')
  @RequireReleaseCapability('PUBLIC_CUSTOMER_LOGIN')
  otpRequest(
    @CurrentStore() store: ResolvedStore,
    @Body() dto: OtpRequestDto,
    @Ip() ip: string,
  ) {
    return this.otp.request(store, {
      phone: dto.phone,
      captchaToken: dto.captchaToken,
      ip,
    });
  }

  /**
   * Trocar o codigo pela sessao. 400 `CUSTOMER_OTP_INVALID` uniforme; 400
   * `CUSTOMER_PRIVACY_NOTICE_REQUIRED` quando a conta e nova (ou reativada) e
   * o corpo nao trouxe `privacyNoticeVersion` — o codigo continua valendo.
   *
   * Sem recibo (`AUTH_PROTOCOL`): o consumo do desafio e por CAS dentro da
   * transacao da conta, entao dois `verify` iguais produzem UMA sessao e o
   * segundo recebe 400 — a idempotencia mora no proprio protocolo.
   */
  @PublicRoute(
    'Verificacao do codigo de login do cliente da loja publica: codigo de uso unico ' +
      '(consumido por CAS) + token opaco de sessao emitido apos verificacao; teto de ' +
      'tentativas por desafio (5) e trava do telefone apos 3 desafios esgotados; ' +
      'conta nova exige o aceite do aviso de privacidade com carimbo do servidor.',
  )
  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  @RateLimitFailClosed()
  @SkipHttpIdempotency({
    reason: 'AUTH_PROTOCOL',
    justification:
      'Consome um codigo de uso unico por CAS e emite o token opaco de sessao; a repeticao ja e recusada pelo proprio protocolo e um recibo reproduziria uma credencial fora do canal.',
  })
  @Header('Cache-Control', 'no-store')
  @HttpCode(200)
  @Post('s/:storeSlug/auth/otp/verify')
  @RequireReleaseCapability('PUBLIC_CUSTOMER_LOGIN')
  otpVerify(
    @CurrentStore() store: ResolvedStore,
    @Body() dto: OtpVerifyDto,
    @Headers('authorization') authorization?: string,
  ) {
    return this.otp.verify(store, {
      challengeId: dto.challengeId,
      code: dto.code,
      privacyNoticeVersion: dto.privacyNoticeVersion,
      authorization,
    });
  }

  /** Revoga a sessao apresentada. Idempotente por natureza: revogar duas vezes e 204 duas vezes. */
  @PublicRoute(
    'Logout do cliente da loja publica: autenticado pelo token opaco de sessao do ' +
      'cliente, revogado nesta chamada; sem corpo, sem dado de dominio.',
  )
  @RequireCustomerSession()
  @Throttle({ default: { limit: 30, ttl: 600_000 } })
  @RateLimitFailClosed()
  @SkipHttpIdempotency({
    reason: 'AUTH_PROTOCOL',
    justification:
      'Revoga a propria sessao do cliente; repetir a chamada encontra a sessao ja revogada e responde 204 de novo — a idempotencia e do protocolo.',
  })
  @Header('Cache-Control', 'no-store')
  @HttpCode(204)
  @Post('s/:storeSlug/auth/logout')
  async logout(
    @CurrentStore() store: ResolvedStore,
    @CurrentCustomer() customer: CustomerAccountBinding,
  ): Promise<void> {
    await this.accounts.revokeSession({
      tenantId: store.tenantId,
      sessionId: customer.sessionId,
    });
  }

  @RequireCustomerSession()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @AccountThrottle({ limit: 60, ttlMs: 60_000 })
  @Header('Cache-Control', 'no-store')
  @Get('s/:storeSlug/me')
  me(
    @CurrentStore() store: ResolvedStore,
    @CurrentCustomer() customer: CustomerAccountBinding,
  ): Promise<StoreCustomerMeResponse> {
    return this.meResponse(store, customer);
  }

  /** O "mostrar": um endereco inteiro, para a MESMA sessao (S-08). */
  @RequireCustomerSession()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @AccountThrottle({ limit: 60, ttlMs: 60_000 })
  @Header('Cache-Control', 'no-store')
  @Get('s/:storeSlug/me/addresses/:id')
  async address(
    @CurrentStore() store: ResolvedStore,
    @CurrentCustomer() customer: CustomerAccountBinding,
    @Param('id') id: string,
  ): Promise<StoreCustomerAddressView> {
    const address = await this.addresses.get({
      tenantId: store.tenantId,
      accountId: customer.accountId,
      addressId: id,
    });
    // Id alheio e id inexistente respondem o mesmo 404.
    if (!address) throw new NotFoundException('Endereco nao encontrado');
    return address;
  }

  @PublicRoute(
    'Atualizacao do perfil do cliente da loja publica (nome, filial preferida): ' +
      'autenticada pelo token opaco de sessao do cliente; uso unico por Idempotency-Key.',
  )
  @RequireCustomerSession()
  @Throttle({ default: { limit: 30, ttl: 600_000 } })
  @RateLimitFailClosed()
  @AccountThrottle({ limit: 30, ttlMs: 600_000 })
  @RequireIdempotency(CUSTOMER_IDEMPOTENCY.updateMe)
  @Header('Cache-Control', 'no-store')
  @Put('s/:storeSlug/me')
  updateMe(
    @CurrentStore() store: ResolvedStore,
    @CurrentCustomer() customer: CustomerAccountBinding,
    @Body() dto: UpdateMeDto,
    @Headers('idempotency-key') key?: string,
  ): Promise<StoreCustomerMeResponse> {
    return runCriticalPublicCommand(this.idempotency, store, {
      ...CUSTOMER_IDEMPOTENCY.updateMe,
      key,
      request: {
        accountId: customer.accountId,
        name: dto.name,
        preferredBranchSlug: dto.preferredBranchSlug,
        marketingOptIn: dto.marketingOptIn,
      },
      resourceType: 'StoreCustomerAccount',
      resourceId: customer.accountId,
      handler: async () => {
        await this.accounts.updateProfile({
          tenantId: store.tenantId,
          accountId: customer.accountId,
          dto,
        });
        return this.meResponse(store, customer);
      },
    });
  }

  @PublicRoute(
    'Novo endereco salvo do cliente da loja publica: autenticado pelo token opaco ' +
      'de sessao do cliente; o endereco e copiado de um token de cotacao assinado ' +
      'por HMAC desta loja (nenhuma coordenada do cliente); uso unico por Idempotency-Key.',
  )
  @RequireCustomerSession()
  @Throttle({ default: { limit: 30, ttl: 600_000 } })
  @RateLimitFailClosed()
  @AccountThrottle({ limit: 20, ttlMs: 600_000 })
  @RequireIdempotency(CUSTOMER_IDEMPOTENCY.addAddress)
  @Header('Cache-Control', 'no-store')
  @Put('s/:storeSlug/me/addresses')
  addAddress(
    @CurrentStore() store: ResolvedStore,
    @CurrentCustomer() customer: CustomerAccountBinding,
    @Body() dto: AddAddressDto,
    @Headers('idempotency-key') key?: string,
  ): Promise<StoreCustomerMeResponse> {
    return runCriticalPublicCommand(this.idempotency, store, {
      ...CUSTOMER_IDEMPOTENCY.addAddress,
      key,
      request: {
        accountId: customer.accountId,
        label: dto.label,
        quoteToken: dto.quoteToken,
      },
      resourceType: 'StoreCustomerAddress',
      handler: async () => {
        await this.addresses.add({ store, accountId: customer.accountId, dto });
        return this.meResponse(store, customer);
      },
    });
  }

  @PublicRoute(
    'Remocao de endereco salvo do cliente da loja publica: autenticada pelo token ' +
      'opaco de sessao do cliente, restrita aos enderecos da propria conta; uso unico ' +
      'por Idempotency-Key.',
  )
  @RequireCustomerSession()
  @Throttle({ default: { limit: 30, ttl: 600_000 } })
  @RateLimitFailClosed()
  @AccountThrottle({ limit: 20, ttlMs: 600_000 })
  @RequireIdempotency(CUSTOMER_IDEMPOTENCY.removeAddress)
  @Header('Cache-Control', 'no-store')
  @Delete('s/:storeSlug/me/addresses/:id')
  removeAddress(
    @CurrentStore() store: ResolvedStore,
    @CurrentCustomer() customer: CustomerAccountBinding,
    @Param('id') id: string,
    @Headers('idempotency-key') key?: string,
  ): Promise<StoreCustomerMeResponse> {
    return runCriticalPublicCommand(this.idempotency, store, {
      ...CUSTOMER_IDEMPOTENCY.removeAddress,
      key,
      request: { accountId: customer.accountId, addressId: id },
      resourceType: 'StoreCustomerAddress',
      resourceId: id,
      handler: async () => {
        await this.addresses.remove({
          tenantId: store.tenantId,
          accountId: customer.accountId,
          addressId: id,
        });
        return this.meResponse(store, customer);
      },
    });
  }

  @PublicRoute(
    'Edicao de endereco da propria conta autenticada por Bearer; endereco vem de cotacao assinada desta filial e desta conta, e a chave idempotente preserva a identidade do comando.',
  )
  @RequireCustomerSession()
  @Throttle({ default: { limit: 30, ttl: 600_000 } })
  @RateLimitFailClosed()
  @AccountThrottle({ limit: 20, ttlMs: 600_000 })
  @RequireIdempotency(CUSTOMER_IDEMPOTENCY.updateAddress)
  @Header('Cache-Control', 'no-store')
  @Put('s/:storeSlug/me/addresses/:id')
  updateAddress(
    @CurrentStore() store: ResolvedStore,
    @CurrentCustomer() customer: CustomerAccountBinding,
    @Param('id') id: string,
    @Body() dto: AddAddressDto,
    @Headers('idempotency-key') key?: string,
  ): Promise<StoreCustomerMeResponse> {
    return runCriticalPublicCommand(this.idempotency, store, {
      ...CUSTOMER_IDEMPOTENCY.updateAddress,
      key,
      request: {
        accountId: customer.accountId,
        addressId: id,
        label: dto.label,
        quoteToken: dto.quoteToken,
      },
      resourceType: 'StoreCustomerAddress',
      resourceId: id,
      handler: async () => {
        await this.addresses.add({
          store,
          accountId: customer.accountId,
          dto,
          addressId: id,
        });
        return this.meResponse(store, customer);
      },
    });
  }

  /**
   * "EXCLUIR MINHA CONTA" (onda R1, 02/10/2026 — aviso de privacidade
   * 2026-10-02, achado m7). A pessoa logada apaga a propria conta: a MESMA
   * eliminacao LGPD que o encarregado faz pelo painel
   * (`DataSubjectService.eraseOwnStoreCustomerAccount`), com a confirmacao
   * digitada "EXCLUIR". Pontos do Clube, enderecos e sessoes somem; pedidos
   * ficam pelo prazo fiscal, sem o vinculo com a pessoa.
   *
   * MESMO TRANSPORTE das outras rotas `/me`: o Bearer curto que a loja obtem
   * pela ponte (`customer-session-proxy.mjs`). Depois do 200 todas as sessoes
   * e aparelhos da conta estao revogados no banco; a loja chama o
   * `auth/session/logout` da ponte para limpar a credencial do aparelho.
   *
   * SEM RECIBO HTTP: a idempotencia e do proprio protocolo — a lapide e um CAS
   * em `erasedAt: null`, e a segunda chamada encontra a sessao revogada (401).
   * Um recibo guardaria a resposta de uma conta que deixou de existir.
   */
  @PublicRoute(
    'Exclusao da propria conta do cliente da loja publica (LGPD art. 18, VI): ' +
      'autenticada pelo token opaco de sessao do cliente, confirmacao digitada ' +
      'EXCLUIR, teto por IP e por conta; reusa a eliminacao LGPD do encarregado ' +
      '(retencao legal, pedido em andamento, lapide, sessoes revogadas).',
  )
  @RequireCustomerSession()
  @Throttle({ default: { limit: 10, ttl: 600_000 } })
  @RateLimitFailClosed()
  @AccountThrottle({ limit: 3, ttlMs: 3_600_000 })
  @SkipHttpIdempotency({
    reason: 'IDEMPOTENCY_PROTOCOL',
    justification:
      'A eliminacao e um CAS em erasedAt nulo dentro da transacao da lapide; repetir encontra a sessao revogada e responde 401, sem segundo efeito. Um recibo guardaria a resposta de uma conta que nao existe mais.',
  })
  @Header('Cache-Control', 'no-store')
  @HttpCode(200)
  @Post('s/:storeSlug/me/erase')
  async eraseMe(
    @CurrentStore() store: ResolvedStore,
    @CurrentCustomer() customer: CustomerAccountBinding,
    @Body() dto: EraseOwnAccountDto,
  ): Promise<{ erasedAt: string }> {
    if (!this.dataSubject)
      throw new ServiceUnavailableException({
        code: 'CUSTOMER_ERASURE_UNAVAILABLE',
        message: 'Nao foi possivel excluir a conta agora. Tente mais tarde.',
      });
    return this.dataSubject.eraseOwnStoreCustomerAccount({
      tenantId: store.tenantId,
      branchId: store.branchId,
      accountId: customer.accountId,
      confirmation: dto.confirmation,
      password: dto.password,
    });
  }

  /** Os ultimos 20 pedidos da conta, na rede inteira — pelo vinculo, nunca pelo telefone. */
  @RequireCustomerSession()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @AccountThrottle({ limit: 60, ttlMs: 60_000 })
  @Header('Cache-Control', 'no-store')
  @Get('s/:storeSlug/me/orders')
  async myOrders(
    @CurrentStore() store: ResolvedStore,
    @CurrentCustomer() customer: CustomerAccountBinding,
  ) {
    return {
      orders: await this.orders.listForAccount({
        tenantId: store.tenantId,
        accountId: customer.accountId,
      }),
    };
  }

  private async meResponse(
    store: ResolvedStore,
    customer: CustomerAccountBinding,
  ): Promise<StoreCustomerMeResponse> {
    const [profile, addresses] = await Promise.all([
      this.accounts.profile({
        tenantId: store.tenantId,
        accountId: customer.accountId,
      }),
      this.addresses.list({
        tenantId: store.tenantId,
        accountId: customer.accountId,
      }),
    ]);
    // Sessao valida de uma conta que virou lapide entre a resolucao e aqui
    // (anonimizacao concorrente): a resposta certa e a mesma do token ruim.
    if (!profile) throw sessionInvalid();
    return { ...profile, addresses };
  }
}
