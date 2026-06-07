import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { UsersModule } from '../users/users.module';
import { TenantsController } from './tenants.controller';
import { TenantsService } from './tenants.service';

@Module({
  imports: [JwtModule.register({}), UsersModule],
  controllers: [TenantsController],
  providers: [TenantsService],
})
export class TenantsModule {}