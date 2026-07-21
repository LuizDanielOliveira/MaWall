import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AuditModule } from '../audit/audit.module';
import { UsersModule } from '../users/users.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { PermissionGuard } from './guards/permission.guard';
import { StepUpGuard } from './guards/step-up.guard';
import { SuperAdminGuard } from './guards/super-admin.guard';
import { MfaCryptoService } from './mfa-crypto.service';
import { MfaService } from './mfa.service';
import { TotpProviderService } from './totp-provider.service';
import { IdentityActionService } from './identity-action.service';

@Global()
@Module({
  imports: [AuditModule, UsersModule, JwtModule.register({})],
  controllers: [AuthController],
  providers: [
    AuthService,
    MfaService,
    MfaCryptoService,
    TotpProviderService,
    IdentityActionService,
    JwtAuthGuard,
    PermissionGuard,
    SuperAdminGuard,
    StepUpGuard,
  ],
  exports: [
    AuthService,
    MfaService,
    JwtAuthGuard,
    PermissionGuard,
    StepUpGuard,
    JwtModule,
    UsersModule,
    IdentityActionService,
  ],
})
export class AuthModule {}
