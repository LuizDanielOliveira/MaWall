import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CommercialModule } from '../commercial/commercial.module';
import { PartnerApiController } from './partner-api.controller';
import { PartnerApiKeyGuard } from './partner-api-key.guard';
import { PartnerApplicationsController } from './partner-applications.controller';
import { PartnerApplicationsService } from './partner-applications.service';
import { PartnerProblemDetailsFilter } from './partner-problem-details.filter';
import { PartnerQueryService } from './partner-query.service';
import { PartnerScopeGuard } from './partner-scope.guard';
import { PartnerUsageInterceptor } from './partner-usage.interceptor';

@Module({
  imports: [AuthModule, CommercialModule],
  controllers: [PartnerApiController, PartnerApplicationsController],
  providers: [
    PartnerApiKeyGuard,
    PartnerScopeGuard,
    PartnerProblemDetailsFilter,
    PartnerQueryService,
    PartnerApplicationsService,
    PartnerUsageInterceptor,
  ],
  exports: [PartnerApplicationsService],
})
export class PartnerApiModule {}
