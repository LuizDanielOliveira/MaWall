import { Module } from '@nestjs/common';
import { ReleaseCapabilityGuard } from '../config/release-capability.guard';
import { CourierLinkGuard } from '../delivery/courier-link.guard';
import { RealtimeCoreModule } from '../realtime/realtime-core.module';
import { CourierDataSubjectController } from './courier-data-subject.controller';
import { CourierDataSubjectService } from './courier-data-subject.service';
import { CourierShareConsentController } from './courier-share-consent.controller';
import { CourierShareConsentService } from './courier-share-consent.service';

/**
 * MODULO PROPRIO, e nao um controller a mais em `DeliveryModule`.
 *
 * A razao esta escrita em `courier-data-subject.controller.ts` e vale repetir
 * aqui em uma linha: `DeliveryModule` inteiro vive sob
 * `DELIVERY_ENABLED`, e um direito de titular nao pode ser desligado junto com
 * um produto. `AuditLogService` e `PrismaService` sao globais; so o realtime
 * precisa de import.
 */
@Module({
  imports: [RealtimeCoreModule],
  controllers: [
    CourierDataSubjectController,
    // Loja App v5 / B3: o consentimento do entregador para aparecer ao
    // cliente, pelo portal dele (token da corrida). Mesma razao de morar
    // aqui: ato da pessoa sobre os proprios dados, fora do `DELIVERY_ENABLED`.
    CourierShareConsentController,
  ],
  providers: [
    CourierDataSubjectService,
    CourierShareConsentService,
    // Os dois guards do portal, fornecidos aqui porque `DeliveryModule` nao os
    // exporta e este modulo nao pode importa-lo (ficaria atras da capacidade
    // de entrega). Dependem so de providers globais (Prisma, TenantContext,
    // Config, Reflector).
    CourierLinkGuard,
    ReleaseCapabilityGuard,
  ],
  exports: [CourierDataSubjectService],
})
export class CouriersModule {}
