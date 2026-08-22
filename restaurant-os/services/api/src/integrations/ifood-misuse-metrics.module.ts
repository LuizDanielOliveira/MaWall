import { Module } from '@nestjs/common';
import { IFOOD_MISUSE_METRICS } from './ifood-misuse-metrics';
import { IfoodMisuseMetricsService } from './ifood-misuse-metrics.service';

/**
 * Modulo minusculo de proposito: o gravador e consumido por DOIS modulos que
 * nao podem se importar (IntegrationsModule, que o alimenta pelo adapter, e
 * OperationalAlertsModule, que le o retrato para avisar). Uma instancia so
 * por processo — e o estado em memoria dela que o espelho publica.
 */
@Module({
  providers: [
    IfoodMisuseMetricsService,
    { provide: IFOOD_MISUSE_METRICS, useExisting: IfoodMisuseMetricsService },
  ],
  exports: [IfoodMisuseMetricsService, IFOOD_MISUSE_METRICS],
})
export class IfoodMisuseMetricsModule {}
