import { Module } from '@nestjs/common';
import { RealtimeCoreModule } from '../realtime/realtime-core.module';
import { CourierDataSubjectController } from './courier-data-subject.controller';
import { CourierDataSubjectService } from './courier-data-subject.service';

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
  controllers: [CourierDataSubjectController],
  providers: [CourierDataSubjectService],
  exports: [CourierDataSubjectService],
})
export class CouriersModule {}
