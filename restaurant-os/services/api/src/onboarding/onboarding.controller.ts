import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { OnboardingStepStatus, Prisma } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import { OnboardingService } from './onboarding.service';

@UseGuards(JwtAuthGuard, PermissionGuard)
@RequirePermissions('settings.manage')
@RequireTransactionalMutations('onboarding')
@Controller('onboarding')
export class OnboardingController {
  constructor(private readonly onboarding: OnboardingService) {}

  @Get('current')
  current(@CurrentUser() user: JwtPayload) {
    return this.onboarding.current(user.tenantId, user.branchId);
  }

  @Post('start')
  start(@CurrentUser() user: JwtPayload, @Body() body: { targetAt?: string }) {
    return this.onboarding.start({
      tenantId: user.tenantId,
      branchId: user.branchId,
      ownerId: user.sub,
      targetAt: body.targetAt ? validDate(body.targetAt) : null,
    });
  }

  @Post(':runId/steps/:key')
  step(
    @CurrentUser() user: JwtPayload,
    @Param('runId', ParseUUIDPipe) runId: string,
    @Param('key') key: string,
    @Body()
    body: {
      status?: OnboardingStepStatus;
      evidence?: unknown;
      blockedReason?: string;
    },
  ) {
    if (
      !body.status ||
      !Object.values(OnboardingStepStatus).includes(body.status)
    ) {
      throw new BadRequestException('Status de onboarding invalido.');
    }
    return this.onboarding.setStep({
      tenantId: user.tenantId,
      branchId: user.branchId,
      runId,
      key,
      status: body.status,
      actorId: user.sub,
      evidence: toJson(body.evidence),
      blockedReason: body.blockedReason,
    });
  }

  @Post(':runId/steps/:key/verify')
  verifyStep(
    @CurrentUser() user: JwtPayload,
    @Param('runId', ParseUUIDPipe) runId: string,
    @Param('key') key: string,
  ) {
    return this.onboarding.verifyStep({
      tenantId: user.tenantId,
      branchId: user.branchId,
      runId,
      key,
      actorId: user.sub,
    });
  }

  @Post(':runId/complete')
  complete(
    @CurrentUser() user: JwtPayload,
    @Param('runId', ParseUUIDPipe) runId: string,
  ) {
    return this.onboarding.complete({
      tenantId: user.tenantId,
      branchId: user.branchId,
      runId,
      actorId: user.sub,
    });
  }
}

function validDate(value: unknown) {
  if (typeof value !== 'string' || !value) {
    throw new BadRequestException('Data invalida.');
  }
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()))
    throw new BadRequestException('Data invalida.');
  return date;
}

function toJson(value: unknown): Prisma.InputJsonValue | undefined {
  return value === undefined
    ? undefined
    : (JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue);
}
