import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import type { JwtPayload } from '../../auth/auth.types';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import { RequireTransactionalMutations } from '../../domain-events/require-transactional-mutations.decorator';
import {
  CreateLoyaltyRewardDto,
  UpdateLoyaltyProgramDto,
  UpdateLoyaltyRewardDto,
} from './dto/loyalty-admin.dto';
import {
  LoyaltyService,
  type LoyaltyProgramView,
  type LoyaltyRewardView,
} from './loyalty.service';

/**
 * O CLUBE, DO LADO DO DONO — programa e recompensas (plano §2.8 / §3.3).
 *
 * `tenant.manage`, e NAO `branch.manage` (D7 rev, S-03 (7)): o programa e da
 * REDE — um gerente de filial nao pode mudar a economia de pontos de todas as
 * filiais. `tenant.manage` ja existe no catalogo (`rbac-catalog.ts`), entao
 * nenhuma permissao nova precisou ser semeada.
 *
 * Toda mutacao passa pelo kernel transacional (`Idempotency-Key` semeado pelo
 * `apiFetch` do painel), e toda mutacao e auditada no servico.
 */
@UseGuards(JwtAuthGuard, PermissionGuard)
@RequireTransactionalMutations('loyalty-admin')
@Controller('v1/storefront/loyalty')
export class LoyaltyAdminController {
  constructor(private readonly loyalty: LoyaltyService) {}

  @RequirePermissions('tenant.manage')
  @Get()
  get(@CurrentUser() user: JwtPayload): Promise<LoyaltyProgramView> {
    return this.loyalty.getProgram(user);
  }

  @RequirePermissions('tenant.manage')
  @Put()
  update(
    @CurrentUser() user: JwtPayload,
    @Body() dto: UpdateLoyaltyProgramDto,
  ): Promise<LoyaltyProgramView> {
    return this.loyalty.updateProgram(user, dto);
  }

  @RequirePermissions('tenant.manage')
  @Get('rewards')
  rewards(@CurrentUser() user: JwtPayload): Promise<LoyaltyRewardView[]> {
    return this.loyalty.listRewards(user);
  }

  @RequirePermissions('tenant.manage')
  @Post('rewards')
  createReward(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateLoyaltyRewardDto,
  ): Promise<LoyaltyRewardView> {
    return this.loyalty.createReward(user, dto);
  }

  @RequirePermissions('tenant.manage')
  @Patch('rewards/:id')
  updateReward(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateLoyaltyRewardDto,
  ): Promise<LoyaltyRewardView> {
    return this.loyalty.updateReward(user, id, dto);
  }

  @RequirePermissions('tenant.manage')
  @Delete('rewards/:id')
  deleteReward(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.loyalty.deleteReward(user, id);
  }
}
