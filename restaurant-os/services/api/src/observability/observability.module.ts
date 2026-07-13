import { Global, Module } from '@nestjs/common';
import { MetricsController } from './metrics.controller';
import { MetricsService } from './metrics.service';
import { RequestContextService } from './request-context.service';

@Global()
@Module({
  controllers: [MetricsController],
  providers: [MetricsService, RequestContextService],
  exports: [MetricsService, RequestContextService],
})
export class ObservabilityModule {}
