import { Module } from '@nestjs/common';
import { SuperAdminGuard } from '../auth/guards/super-admin.guard';
import { CommercialModule } from '../commercial/commercial.module';
import { UsersModule } from '../users/users.module';
import { PlatformController } from './platform.controller';
import { TenantsController } from './tenants.controller';
import { TenantsService } from './tenants.service';

// SEM `JwtModule.register({})` aqui — ver `jwt.constants.ts` e `users.module.ts`.
@Module({
  imports: [UsersModule, CommercialModule],
  controllers: [TenantsController, PlatformController],
  providers: [TenantsService, SuperAdminGuard],
  // O funil publico de signup (ONB-SELF-001) faz handoff para o MESMO
  // provisionamento assistido — exportar e o que impede a logica duplicada.
  exports: [TenantsService],
})
export class TenantsModule {}
