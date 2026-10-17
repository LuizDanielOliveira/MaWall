import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { FiscalCodesService } from './fiscal-codes.service';
import { FiscalController } from './fiscal.controller';
import { FiscalProfileService } from './fiscal-profile.service';
import { FiscalReadinessService } from './fiscal-readiness.service';

/**
 * O cadastro fiscal (nota fiscal, passo F1). A emissao (F3) e o assistente
 * de ligar (F6) entram depois, lendo os mesmos servicos.
 */
@Module({
  imports: [AuthModule],
  controllers: [FiscalController],
  providers: [FiscalProfileService, FiscalCodesService, FiscalReadinessService],
  exports: [FiscalProfileService, FiscalCodesService, FiscalReadinessService],
})
export class FiscalModule {}
