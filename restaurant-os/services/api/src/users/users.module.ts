import { Module } from '@nestjs/common';
import { CommercialModule } from '../commercial/commercial.module';
import { RealtimeCoreModule } from '../realtime/realtime-core.module';
import { UserAuthorizationService } from './user-authorization.service';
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
  providers: [UsersService, UserAuthorizationService],
  exports: [UsersService, UserAuthorizationService],
})
export class UsersModule {}
