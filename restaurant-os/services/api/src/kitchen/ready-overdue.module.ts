import { Module } from '@nestjs/common';
import { OperationalAlertsModule } from '../operational-alerts/operational-alerts.module';
import { ReadyOverdueMonitor } from './ready-overdue.monitor';
import { ReadyOverdueWatchService } from './ready-overdue-watch.service';

/**
 * O VIGIA DO PRONTO VENCIDO (pronto pelo tempo, 15/11/2026, S6).
 *
 * Modulo proprio, e nao dentro de `KitchenModule` nem do motor de alertas: o
 * vigia so le pedidos e comandas e so escreve o aviso da Central, e quem o
 * consome e o processor dos jobs (`BackgroundJobsModule`). Separado assim, o
 * grafo do job nao puxa os controllers da cozinha, e a cozinha nao depende do
 * vigia (quem fecha o aviso no pronto e o nucleo dela, sem injetar nada
 * daqui). `PrismaService`, `TenantContextService` e `ConfigService` sao
 * globais; a dependencia de alertas fica escrita aqui.
 */
@Module({
  imports: [OperationalAlertsModule],
  providers: [ReadyOverdueWatchService, ReadyOverdueMonitor],
  exports: [ReadyOverdueWatchService],
})
export class ReadyOverdueModule {}
