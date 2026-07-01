import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { SimulatorController } from './simulator.controller';
import { SimulatorService } from './simulator.service';

/**
 * Simulador / Digital Twin (Fase 5). Lê o event store e roda replay/what-if
 * em memória. PrismaService é global. Não tem efeitos colaterais operacionais.
 */
@Module({
  imports: [AuthModule],
  controllers: [SimulatorController],
  providers: [SimulatorService],
  exports: [SimulatorService],
})
export class SimulatorModule {}
