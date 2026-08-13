import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { JWT_ALGORITHM, JWT_AUDIENCE, JWT_ISSUER } from './jwt.constants';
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
import { FinancialStepUpPolicy } from './financial-step-up-policy.service';

@Global()
@Module({
  imports: [
    AuditModule,
    UsersModule,
    // Algoritmo, emissor e audiencia PINADOS no registro do modulo, para que
    // nenhum ponto de verificacao possa esquece-los. Sem `algorithms`, o mesmo
    // segredo aceita HS256/384/512 indistintamente; sem `issuer`/`audience`,
    // qualquer token assinado com JWT_ACCESS_SECRET por outro processo que
    // compartilhe o segredo (worker, script, staging) vale como sessao.
    JwtModule.register({
      signOptions: {
        algorithm: JWT_ALGORITHM,
        issuer: JWT_ISSUER,
        audience: JWT_AUDIENCE,
      },
      verifyOptions: {
        algorithms: [JWT_ALGORITHM],
        issuer: JWT_ISSUER,
        audience: JWT_AUDIENCE,
      },
    }),
  ],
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
    FinancialStepUpPolicy,
  ],
  exports: [
    AuthService,
    MfaService,
    JwtAuthGuard,
    PermissionGuard,
    StepUpGuard,
    FinancialStepUpPolicy,
    JwtModule,
    UsersModule,
    IdentityActionService,
  ],
})
export class AuthModule {}
