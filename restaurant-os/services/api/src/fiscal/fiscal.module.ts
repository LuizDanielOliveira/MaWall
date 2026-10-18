import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { FiscalEmissionModule } from './emission/fiscal-emission.module';
import { FiscalActivationService } from './fiscal-activation.service';
import { FiscalDocumentsService } from './fiscal-documents.service';
import { FiscalCodesService } from './fiscal-codes.service';
import { FiscalController } from './fiscal.controller';
import { FiscalProfileService } from './fiscal-profile.service';
import { FiscalReadinessService } from './fiscal-readiness.service';
import { FiscalReportsService } from './fiscal-reports.service';
import { FiscalEmailService } from './fiscal-email.service';
import { FiscalCompanyLookupService } from './fiscal-company-lookup.service';
import { FiscalNumberVoidsController } from './fiscal-number-voids.controller';
import { FiscalNumberVoidsService } from './fiscal-number-voids.service';

/**
 * O cadastro fiscal (passo F1), o assistente de ligar (F6), o cancelamento
 * (F4) e a nota na tela (F5). A emissao (F3) mora em `FiscalEmissionModule`,
 * que o job tambem importa.
 */
@Module({
  imports: [AuthModule, FiscalEmissionModule],
  controllers: [FiscalController, FiscalNumberVoidsController],
  providers: [
    FiscalProfileService,
    FiscalCodesService,
    FiscalReadinessService,
    FiscalActivationService,
    FiscalDocumentsService,
    FiscalReportsService,
    FiscalEmailService,
    FiscalCompanyLookupService,
    FiscalNumberVoidsService,
  ],
  exports: [FiscalProfileService, FiscalCodesService, FiscalReadinessService],
})
export class FiscalModule {}
