import { Controller, Get, Header, Param, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { PublicRoute } from '../auth/decorators/public-route.decorator';
import { CurrentStore } from './decorators/current-store.decorator';
import { hashTrackingToken } from './public-order.service';
import type { ResolvedStore } from './public-store-resolver.service';
import { PublicStoreGuard } from './public-store.guard';
import { PublicOrderFiscalService } from './public-order-fiscal.service';

@PublicRoute(
  'Leitura da nota do proprio pedido por token opaco de acompanhamento, ' +
    'resolvido por SHA-256 e tenant/filial; 404 uniforme. Nao emite nem cancela ' +
    'notas; nao publica XML, segredo, CPF integral ou ids internos. Pedidos de ' +
    'mesa nao expõem a nota compartilhada. Limite 60/min, no-store e no-referrer.',
)
@ApiExcludeController()
@UseGuards(PublicStoreGuard)
@Controller('public/v1')
export class PublicOrderFiscalController {
  constructor(private readonly fiscal: PublicOrderFiscalService) {}

  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  @Header('X-Robots-Tag', 'noindex, nofollow, noarchive')
  @Header('Referrer-Policy', 'no-referrer')
  @Get('s/:storeSlug/t/:trackingToken/fiscal')
  read(
    @CurrentStore() store: ResolvedStore,
    @Param('trackingToken') token: string,
  ) {
    return this.fiscal.read(store, hashTrackingToken(token));
  }
}
