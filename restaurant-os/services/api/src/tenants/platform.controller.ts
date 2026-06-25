import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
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

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('tenants')
  provision(@Body() dto: ProvisionTenantDto, @CurrentUser() user: JwtPayload) {
    return this.tenantsService.provision(dto, user.email);
  }
}
