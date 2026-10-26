import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import {
  CreateMarketingCampaignDto,
  MarketingCampaignQueryDto,
  MarketingVersionDto,
  UpdateMarketingCampaignDto,
} from './marketing.dto';
import { MarketingService } from './marketing.service';

@Controller('marketing')
@UseGuards(JwtAuthGuard, PermissionGuard)
@RequirePermissions('branch.manage', 'product.view')
@RequireTransactionalMutations('marketing-campaign')
export class MarketingController {
  constructor(private readonly marketing: MarketingService) {}

  @Get('context')
  context(@CurrentUser() user: JwtPayload) {
    return this.marketing.context(user);
  }

  @Get('campaigns')
  list(
    @CurrentUser() user: JwtPayload,
    @Query() query: MarketingCampaignQueryDto,
  ) {
    return this.marketing.list(user, query);
  }

  @Get('campaigns/:id')
  findOne(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.marketing.findOne(user, id);
  }

  @Post('campaigns')
  create(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateMarketingCampaignDto,
  ) {
    return this.marketing.create(user, dto);
  }

  @Patch('campaigns/:id')
  update(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateMarketingCampaignDto,
  ) {
    return this.marketing.update(user, id, dto);
  }

  @Post('campaigns/:id/ready')
  ready(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MarketingVersionDto,
  ) {
    return this.marketing.ready(user, id, dto.version);
  }

  @Post('campaigns/:id/archive')
  archive(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MarketingVersionDto,
  ) {
    return this.marketing.archive(user, id, dto.version);
  }

  @Post('campaigns/:id/refine')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  refine(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MarketingVersionDto,
  ) {
    return this.marketing.refine(user, id, dto.version);
  }

  @Get('campaigns/:id/results')
  @RequirePermissions('branch.manage', 'product.view', 'report.view')
  results(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.marketing.results(user, id);
  }
}
