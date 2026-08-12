import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { StepUpGuard } from '../auth/guards/step-up.guard';
import { SuperAdminGuard } from '../auth/guards/super-admin.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import {
  ProvisionTenantDto,
  RollbackProvisionDto,
} from './dto/provision-tenant.dto';
import { TenantsService } from './tenants.service';

/** Área da plataforma: só super-admins (SUPER_ADMIN_EMAILS) criam/listam contas. */
@RequireTransactionalMutations('platform')
@UseGuards(JwtAuthGuard, SuperAdminGuard)
@Controller('platform')
export class PlatformController {
  constructor(private readonly tenantsService: TenantsService) {}

  @Get('tenants')
  list() {
    return this.tenantsService.listAll();
  }

  /** Relatório geral da plataforma (contagens agregadas de todos os clientes). */
  @Get('overview')
  overview() {
    return this.tenantsService.platformOverview();
  }

  /** Drill-down: detalhes de um cliente (usuários, filiais, stats). */
  @Get('tenants/:id')
  tenant(@Param('id') id: string) {
    return this.tenantsService.tenantDetail(id);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseGuards(StepUpGuard)
  @SkipHttpIdempotency({
    reason: 'ONE_TIME_SECRET',
    justification:
      'O provisionamento possui journal proprio e retorna link de ativacao one-time que nao pode ir ao receipt comum.',
  })
  @Post('tenants')
  provision(@Body() dto: ProvisionTenantDto, @CurrentUser() user: JwtPayload) {
    return this.tenantsService.provision(dto, user.email);
  }

  /** Journal do run de onboarding: etapas com timestamps e ator. */
  @Get('provision-runs/:onboardingRunId')
  provisionRun(@Param('onboardingRunId') onboardingRunId: string) {
    return this.tenantsService.provisionRun(onboardingRunId);
  }

  /** Rollback de um provisionamento nunca ativado (fail-closed, auditado). */
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseGuards(StepUpGuard)
  @Post('provision-runs/:onboardingRunId/rollback')
  rollbackProvision(
    @Param('onboardingRunId') onboardingRunId: string,
    @Body() dto: RollbackProvisionDto,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.tenantsService.rollbackProvision(
      onboardingRunId,
      user.email,
      dto?.reason,
    );
  }

  /** Redefine a senha de um usuário de qualquer cliente. Auditado. */
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @UseGuards(StepUpGuard)
  @SkipHttpIdempotency({
    reason: 'ONE_TIME_SECRET',
    justification:
      'A resposta contem link com token de redefinicao one-time e exige replay especializado sem persistir o token.',
  })
  @Post('users/:id/password-reset-link')
  resetPasswordLink(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.tenantsService.platformResetPasswordLink(user.email, id);
  }

  /** Troca o e-mail (login) de um usuário de qualquer cliente. Auditado. */
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @UseGuards(StepUpGuard)
  @Patch('users/:id/email')
  updateEmail(
    @Param('id') id: string,
    @Body() dto: { email?: string },
    @CurrentUser() user: JwtPayload,
  ) {
    return this.tenantsService.platformUpdateEmail(
      user.email,
      id,
      String(dto?.email ?? ''),
    );
  }
}
