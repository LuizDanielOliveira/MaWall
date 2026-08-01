import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DeliveryController } from './delivery.controller';
import { DeliveryService } from './delivery.service';
import { RoutingProvider } from './routing-provider';
import { GeocodingProvider } from './geocoding-provider';
import { AddressSearchService } from './address-search.service';
import { OrdersModule } from '../orders/orders.module';

/**
 * Rotas & Entregas (delivery): módulo da nova Central de entregas com mapa real.
 * Depende só do Prisma (global) + Auth (guards). A inteligência de rota vem do
 * núcleo puro em core-ai/routing (importado direto, sem acoplar ao CoreAiModule).
 */
@Module({
  imports: [AuthModule, OrdersModule],
  controllers: [DeliveryController],
  providers: [
    DeliveryService,
    RoutingProvider,
    GeocodingProvider,
    AddressSearchService,
  ],
  // AddressSearchService exportado para o aceite de pedido de canal: quando o
  // parceiro nao manda coordenada (o sandbox manda 0,0), a rota nasce da mesma
  // geocodificacao que o link publico usa — um segundo geocodificador
  // divergiria no primeiro endereco ambiguo.
  exports: [DeliveryService, AddressSearchService],
})
export class DeliveryModule {}
