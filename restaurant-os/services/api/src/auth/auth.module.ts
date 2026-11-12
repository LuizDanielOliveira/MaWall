import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { JWT_ALGORITHM, JWT_AUDIENCE, JWT_ISSUER } from './jwt.constants';
import { AuditModule } from '../audit/audit.module';
import { MailModule } from '../mail/mail.module';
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
import { ApprovalGrantService } from './approval-grant.service';
import { PlatformAuthorityRosterService } from './platform-authority-roster.service';

@Global()
@Module({
  imports: [
    AuditModule,
    UsersModule,
    /*
     * MAIL-001 — o correio transacional entra AQUI porque e daqui que saem os
     * segredos de uso unico (convite de titular, link de recuperacao, aviso de
     * senha definida pela plataforma). Enquanto este import nao existiu, o
     * template `password-recovery` estava escrito, versionado e testado, e
     * nenhum codigo de producao o chamava: o link so existia como URL numa
     * resposta HTTP, para alguem repassar a mao.
     *
     * `MailModule` nao e `@Global()`, entao a omissao nao dava erro de
     * compilacao — dava falha de injecao em tempo de execucao. O pino esta em
     * `credential-mail-wiring.spec.ts`.
     */
    MailModule,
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
    ApprovalGrantService,
    /*
     * Registrado como provider para que o `onModuleInit` REALMENTE rode. Um
     * censo que ninguem instancia e uma folha morta: o arquivo existe, o teste
     * passa, e o aviso que ele promete nunca chega ao log de producao.
     */
    PlatformAuthorityRosterService,
  ],
  exports: [
    AuthService,
    MfaService,
    JwtAuthGuard,
    PermissionGuard,
    StepUpGuard,
    FinancialStepUpPolicy,
    ApprovalGrantService,
    JwtModule,
    UsersModule,
    IdentityActionService,
    PlatformAuthorityRosterService,
  ],
})
export class AuthModule {}
