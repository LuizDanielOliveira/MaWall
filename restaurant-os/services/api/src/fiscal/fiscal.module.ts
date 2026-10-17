import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { FiscalEmissionModule } from './emission/fiscal-emission.module';
import { FiscalActivationService } from './fiscal-activation.service';
import { FiscalDocumentsService } from './fiscal-documents.service';
import { FiscalCodesService } from './fiscal-codes.service';
import { FiscalController } from './fiscal.controller';
import { FiscalProfileService } from './fiscal-profile.service';
import { FiscalReadinessService } from './fiscal-readiness.service';

/**
 * O cadastro fiscal (passo F1), o assistente de ligar (F6), o cancelamento
 * (F4) e a nota na tela (F5). A emissao (F3) mora em `FiscalEmissionModule`,
 * que o job tambem importa.
 */
@Module({
  imports: [AuthModule, FiscalEmissionModule],
  controllers: [FiscalController],
  providers: [
    FiscalProfileService,
    FiscalCodesService,
    FiscalReadinessService,
    FiscalActivationService,
    FiscalDocumentsService,
  ],
  exports: [FiscalProfileService, FiscalCodesService, FiscalReadinessService],
})
export class FiscalModule {}
