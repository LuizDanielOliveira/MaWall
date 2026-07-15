import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CommercialModule } from '../commercial/commercial.module';
import { ImpactController } from './impact.controller';
import { ImpactAggregationService } from './impact-aggregation.service';
import { ImpactService } from './impact.service';

@Module({
  imports: [AuthModule, CommercialModule],
  controllers: [ImpactController],
  providers: [ImpactAggregationService, ImpactService],
  exports: [ImpactService],
})
export class ImpactModule {}
