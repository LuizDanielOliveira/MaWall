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
import { ProvisionTenantDto } from './dto/provision-tenant.dto';
import { TenantsService } from './tenants.service';

/** Área da plataforma: só super-admins (SUPER_ADMIN_EMAILS) criam/listam contas. */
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
  @Post('tenants')
  provision(@Body() dto: ProvisionTenantDto, @CurrentUser() user: JwtPayload) {
    return this.tenantsService.provision(dto, user.email);
  }

  /** Redefine a senha de um usuário de qualquer cliente. Auditado. */
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @UseGuards(StepUpGuard)
  @Post('users/:id/reset-password')
  resetPassword(
    @Param('id') id: string,
    @Body() dto: { newPassword?: string },
    @CurrentUser() user: JwtPayload,
  ) {
    return this.tenantsService.platformResetPassword(
      user.email,
      id,
      String(dto?.newPassword ?? ''),
    );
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
