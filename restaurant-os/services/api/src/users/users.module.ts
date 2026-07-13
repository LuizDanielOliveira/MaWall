import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { UserAuthorizationService } from './user-authorization.service';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

@Module({
  imports: [JwtModule.register({})],
  controllers: [UsersController],
  providers: [UsersService, UserAuthorizationService],
  exports: [UsersService, UserAuthorizationService],
})
export class UsersModule {}
