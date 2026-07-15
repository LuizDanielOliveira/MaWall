import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { StepUpGuard } from '../auth/guards/step-up.guard';
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import {
  CreatePartnerApplicationDto,
  CreatePartnerCredentialDto,
} from './dto/partner-application.dto';
import { PartnerApplicationsService } from './partner-applications.service';

@ApiExcludeController()
@UseGuards(JwtAuthGuard, PermissionGuard)
@RequirePermissions('settings.manage')
@Controller('partner-applications')
export class PartnerApplicationsController {
  constructor(private readonly applications: PartnerApplicationsService) {}

  @Get()
  list(@CurrentUser() user: JwtPayload) {
    return this.applications.list(user);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseGuards(StepUpGuard)
  @SkipHttpIdempotency()
  @Header('Cache-Control', 'no-store')
  @Header('Pragma', 'no-cache')
  @Post()
  create(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreatePartnerApplicationDto,
  ) {
    return this.applications.create(user, dto);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseGuards(StepUpGuard)
  @SkipHttpIdempotency()
  @Header('Cache-Control', 'no-store')
  @Header('Pragma', 'no-cache')
  @Post(':applicationId/credentials')
  createCredential(
    @CurrentUser() user: JwtPayload,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Body() dto: CreatePartnerCredentialDto,
  ) {
    return this.applications.createCredential(user, applicationId, dto);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @UseGuards(StepUpGuard)
  @Delete(':applicationId/credentials/:credentialId')
  revokeCredential(
    @CurrentUser() user: JwtPayload,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Param('credentialId', ParseUUIDPipe) credentialId: string,
  ) {
    return this.applications.revokeCredential(
      user,
      applicationId,
      credentialId,
    );
  }
}
