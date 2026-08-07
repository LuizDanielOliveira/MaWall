import { Module } from '@nestjs/common';
import { MailModule } from '../mail/mail.module';
import { TenantsModule } from '../tenants/tenants.module';
import { SelfSignupController } from './self-signup.controller';
import { SelfSignupGuard } from './self-signup.guard';
import { SelfSignupService } from './self-signup.service';

/**
 * ONB-SELF-001 — funil publico de signup self-service, DEFAULT-OFF.
 *
 * Modulo separado do OnboardingModule de proposito: aquele e superficie
 * AUTENTICADA (checklist do tenant + console do super-admin); este e a unica
 * porta publica, com guard proprio (kill switch), isca e teto por IP. O
 * provisionamento em si vem inteiro do TenantsModule — nada duplicado — e a
 * verificacao de e-mail vem do MailModule (MAIL-001, tambem default-off).
 */
@Module({
  imports: [TenantsModule, MailModule],
  controllers: [SelfSignupController],
  providers: [SelfSignupGuard, SelfSignupService],
})
export class SelfSignupModule {}
