import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CustomersController } from './customers.controller';
import { CustomersService } from './customers.service';
import { DataSubjectService } from './data-subject.service';

@Module({
  imports: [AuthModule],
  controllers: [CustomersController],
  /*
   * `DataSubjectService` mora aqui e nao num modulo proprio de privacidade.
   *
   * Nao e falta de vontade de separar: e o grafo. Ele depende de `PrismaService`,
   * `AuditLogService` e `RealtimeService` — os tres exatamente como
   * `CustomersService` — e um modulo novo custaria um import a mais no
   * `AppModule` sem mudar uma linha do que roda. O que separaria de verdade
   * seria um encarregado com autoridade propria, e essa e outra decisao.
   */
  providers: [CustomersService, DataSubjectService],
  exports: [CustomersService, DataSubjectService],
})
export class CustomersModule {}
