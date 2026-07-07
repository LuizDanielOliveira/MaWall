import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { SuperAdminGuard } from '../auth/guards/super-admin.guard';
import { UsersModule } from '../users/users.module';
import { PlatformController } from './platform.controller';
import { TenantsController } from './tenants.controller';
import { TenantsService } from './tenants.service';

@Module({
  imports: [JwtModule.register({}), UsersModule],
  controllers: [TenantsController, PlatformController],
  providers: [TenantsService, SuperAdminGuard],
})
export class TenantsModule {}
