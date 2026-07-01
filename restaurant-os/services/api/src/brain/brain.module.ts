import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { BrainController } from './brain.controller';
import { BrainService } from './brain.service';

/**
 * Brain View (Fase 8): estado do cérebro operacional derivado do event store +
 * projeções. Só leitura. PrismaService é global.
 */
@Module({
  imports: [AuthModule],
  controllers: [BrainController],
  providers: [BrainService],
  exports: [BrainService],
})
export class BrainModule {}
