import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ForensicsController } from './forensics.controller';
import { ForensicsService } from './forensics.service';

/**
 * Forense correlacional/operacional. Lê o event store e atribui
 * atrasos. PrismaService é global. Sem efeitos colaterais.
 */
@Module({
  imports: [AuthModule],
  controllers: [ForensicsController],
  providers: [ForensicsService],
  exports: [ForensicsService],
})
export class ForensicsModule {}
