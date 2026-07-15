import { Module } from '@nestjs/common';
import { RealtimeService } from './realtime.service';

/**
 * Nucleo de emissao sem dependencia de Auth/Users. Modulos de dominio podem
 * injetar RealtimeService sem criar o ciclo Users -> RealtimeGateway -> Users.
 */
@Module({
  providers: [RealtimeService],
  exports: [RealtimeService],
})
export class RealtimeCoreModule {}
