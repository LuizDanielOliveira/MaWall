import { Module } from '@nestjs/common';
import { CommercialModule } from '../commercial/commercial.module';
import { RealtimeCoreModule } from '../realtime/realtime-core.module';
import { UserAuthorizationService } from './user-authorization.service';
import { UserDataSubjectService } from './user-data-subject.service';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

// SEM `JwtModule.register({})` aqui — ver `jwt.constants.ts`. O único registro
// do JwtModule é o do `AuthModule` (global), que PINA algoritmo, emissor e
// audiência. Um `register({})` local cria um segundo JwtService sem nenhuma
// dessas travas e, por ser import do próprio módulo, VENCE o global para tudo
// que é instanciado aqui — inclusive o `JwtAuthGuard` das rotas deste módulo.
@Module({
  imports: [CommercialModule, RealtimeCoreModule],
  controllers: [UsersController],
  /*
   * `UserDataSubjectService` mora aqui e nao num modulo de privacidade, pela
   * mesma razao escrita em `customers.module.ts`: ele depende de
   * `PrismaService`, `AuditLogService`, `RealtimeService` e
   * `UserAuthorizationService` — todos ja neste grafo. Um modulo novo custaria
   * um import a mais no `AppModule` sem mudar uma linha do que roda.
   */
  providers: [UsersService, UserAuthorizationService, UserDataSubjectService],
  exports: [UsersService, UserAuthorizationService, UserDataSubjectService],
})
export class UsersModule {}
