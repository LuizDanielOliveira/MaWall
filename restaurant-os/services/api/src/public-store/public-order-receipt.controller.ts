import {
  Body,
  Controller,
  Header,
  Headers,
  HttpCode,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { PublicRoute } from '../auth/decorators/public-route.decorator';
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import { RateLimitFailClosed } from '../rate-limit/rate-limit-failure-policy.decorator';
import { CurrentStore } from './decorators/current-store.decorator';
import type { ResolvedStore } from './public-store-resolver.service';
import { PublicStoreGuard } from './public-store.guard';
import { PublicOrderProtocolGuard } from './public-order-protocol.guard';
import { PublicOrderContextService } from './public-order-context.service';
import {
  assertPublicOrderCaller,
  CUSTOMER_CONTEXT_SHAPE,
  TABLE_CONTEXT_SHAPE,
  PublicOrderProtocolBoundary,
} from './public-order-context';

export class PublicOrderReceiptDto {
  @IsIn(['v5'])
  orderProtocol!: 'v5';

  @IsUUID('4')
  clientRequestId!: string;

  @IsOptional()
  @IsString()
  @Matches(CUSTOMER_CONTEXT_SHAPE)
  @MaxLength(80)
  customerContextRef?: string;

  @IsOptional()
  @IsString()
  @Matches(TABLE_CONTEXT_SHAPE)
  @MaxLength(100)
  tableContextRef?: string;

  @IsOptional()
  @IsString()
  @MaxLength(128)
  tableToken?: string;
}

@PublicRoute(
  'Consulta somente leitura do recibo da loja: token Bearer valido da conta ' +
    'original ou prova QR da mesa e atendimento originais; UUID/contextRef nao ' +
    'autorizam sozinhos. PublicStoreGuard vincula tenant e filial; teto de consultas. ' +
    'Nunca executa placement, Cartao ou Pix, mesmo com capability de admissao desligada.',
)
@ApiExcludeController()
@PublicOrderProtocolBoundary()
@UseGuards(PublicOrderProtocolGuard, PublicStoreGuard)
@Controller('public/v1')
export class PublicOrderReceiptController {
  constructor(private readonly contexts: PublicOrderContextService) {}

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @RateLimitFailClosed()
  @SkipHttpIdempotency({
    reason: 'READ_ONLY_POST',
    justification:
      'Le estado e recibo autorizados sem criar comando, journal ou efeito de negocio; um recibo HTTP congelaria a observacao de IN_PROGRESS.',
  })
  @Header('Cache-Control', 'no-store')
  @HttpCode(200)
  @Post('s/:storeSlug/orders/receipt')
  receipt(
    @CurrentStore() store: ResolvedStore,
    @Body() dto: PublicOrderReceiptDto,
    @Headers('authorization') authorization?: string,
    @Headers('x-public-order-protocol') protocol?: string,
  ) {
    assertPublicOrderCaller(dto, protocol);
    return this.contexts.receipt(store, dto, authorization);
  }
}
