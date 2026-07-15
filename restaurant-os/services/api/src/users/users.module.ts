import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { CommercialModule } from '../commercial/commercial.module';
import { RealtimeCoreModule } from '../realtime/realtime-core.module';
import { UserAuthorizationService } from './user-authorization.service';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

@Module({
  imports: [JwtModule.register({}), CommercialModule, RealtimeCoreModule],
  controllers: [UsersController],
  providers: [UsersService, UserAuthorizationService],
  exports: [UsersService, UserAuthorizationService],
})
export class UsersModule {}
