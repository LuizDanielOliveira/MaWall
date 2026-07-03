import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CoreAiModule } from '../core-ai/core-ai.module';
import { BrainController } from './brain.controller';
import { BrainService } from './brain.service';

/**
 * Brain View (Fase 8): estado do cérebro operacional derivado do event store +
 * projeções. Só leitura. PrismaService é global. Perfil operacional e previsão
 * de ocupação (Fase 8-A) vêm do CoreAiModule.
 */
@Module({
  imports: [AuthModule, CoreAiModule],
  controllers: [BrainController],
  providers: [BrainService],
  exports: [BrainService],
})
export class BrainModule {}
