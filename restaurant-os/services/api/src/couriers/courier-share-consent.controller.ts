import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Optional,
  Post,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { PublicRoute } from '../auth/decorators/public-route.decorator';
import {
  ReleaseCapabilityGuard,
  RequireReleaseCapability,
} from '../config/release-capability.guard';
import {
  CourierLinkGuard,
  type CourierRunContext,
} from '../delivery/courier-link.guard';
import { CourierPortalNotFoundFilter } from '../delivery/courier-portal-not-found.filter';
import { CurrentCourierRun } from '../delivery/decorators/current-courier-run.decorator';
import { runCriticalPublicCommand } from '../domain-events/critical-command';
import { IdempotencyService } from '../domain-events/idempotency.service';
import { RequireIdempotency } from '../domain-events/require-idempotency.decorator';
import { RateLimitFailClosed } from '../rate-limit/rate-limit-failure-policy.decorator';
import {
  CourierShareConsentService,
  type CourierShareConsentView,
} from './courier-share-consent.service';
import { CourierShareConsentDto } from './dto/courier-share-consent.dto';

const SHARE_CONSENT_IDEMPOTENCY = {
  scope: 'courier-run.share-consent',
} as const;

/**
 * O CONSENTIMENTO DO ENTREGADOR, no portal dele (`/public/v1/run/:token`).
 *
 * MESMA PORTA do portal (`courier-link-public.controller.ts`): `ReleaseCapabilityGuard`
 * com `COURIER_LINK` (desligada, a rota some como 404) e `CourierLinkGuard`
 * (token opaco no caminho, hash em tempo constante, tenant/filial/entregador
 * resolvidos pela credencial, nunca pela URL). Vive no modulo `couriers`, e
 * nao em `delivery`, pela mesma razao dos direitos do titular ao lado: e um
 * ato da PESSOA sobre os proprios dados, nao uma operacao de entrega — e o
 * `DeliveryModule` inteiro fica atras de `DELIVERY_ENABLED`.
 *
 * A TELA DO PORTAL que chama estas rotas NAO e desta onda: o storefront do
 * entregador (`apps/menu/src/courier/*`) ganha o interruptor numa onda
 * seguinte; o contrato esta no handoff da B3.
 */
@ApiExcludeController()
@PublicRoute(
  'Consentimento do proprio entregador para aparecer ao cliente no acompanhamento ' +
    'do pedido (nome, veiculo e posicao). Autorizada pelo token opaco do portal do ' +
    'entregador (CourierLinkGuard: token de 32 bytes no caminho, so o hash no ' +
    'banco, comparacao em tempo constante, tenant e filial vindos da credencial) ' +
    'atras da capacidade COURIER_LINK. Escreve duas colunas da PROPRIA ficha ' +
    '(versao do aviso + instante) com Idempotency-Key obrigatoria e teto de 10 ' +
    'chamadas por minuto; nao le nem grava dado de cliente. Diferente do portal ' +
    '(courier-link-public.controller.ts), cujo "Cheguei" pode avisar o canal ' +
    'externo (iFood) que o entregador chegou ao cliente, estas duas rotas nao ' +
    'produzem comando nenhum para fora da casa: so a ficha do entregador muda.',
)
@RequireReleaseCapability('COURIER_LINK')
@UseGuards(ReleaseCapabilityGuard, CourierLinkGuard)
@UseFilters(CourierPortalNotFoundFilter)
@Controller('public/v1/run')
export class CourierShareConsentController {
  constructor(
    private readonly consent: CourierShareConsentService,
    @Optional() private readonly idempotency?: IdempotencyService,
  ) {}

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  @Header('X-Robots-Tag', 'noindex, nofollow, noarchive')
  @Header('Referrer-Policy', 'no-referrer')
  @Get(':token/share-consent')
  read(
    @CurrentCourierRun() run: CourierRunContext,
  ): Promise<CourierShareConsentView> {
    return this.consent.read(run);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @RateLimitFailClosed()
  @RequireIdempotency(SHARE_CONSENT_IDEMPOTENCY)
  @Header('Cache-Control', 'no-store')
  @Header('X-Robots-Tag', 'noindex, nofollow, noarchive')
  @Header('Referrer-Policy', 'no-referrer')
  @HttpCode(200)
  @Post(':token/share-consent')
  record(
    @CurrentCourierRun() run: CourierRunContext,
    @Body() body: CourierShareConsentDto,
    @Headers('idempotency-key') key?: string,
  ): Promise<CourierShareConsentView> {
    return runCriticalPublicCommand(
      this.idempotency,
      { tenantId: run.tenantId, branchId: run.branchId },
      {
        ...SHARE_CONSENT_IDEMPOTENCY,
        key,
        request: {
          courierId: run.courierId,
          accepted: body.accepted,
          consentVersion: body.consentVersion,
        },
        resourceType: 'Courier',
        resourceId: run.courierId,
        handler: () => this.consent.record(run, body),
      },
    );
  }
}
