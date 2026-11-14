import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Optional,
  Param,
  Patch,
  Post,
  Query,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import {
  IntegrationConnectionStatus,
  IntegrationMode,
  Prisma,
} from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { StepUpGuard } from '../auth/guards/step-up.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import {
  ReleaseCapabilityGuard,
  RequireReleaseCapability,
} from '../config/release-capability.guard';
import {
  isCursorRequest,
  OpaqueCursorCodec,
} from '../common/pagination/cursor-page';
import { CursorQueryDto } from '../common/pagination/cursor-query.dto';
import { IntegrationConnectionsService } from './integration-connections.service';
import { IntegrationReconciliationService } from './integration-reconciliation.service';
import { IntegrationSyncService } from './integration-sync.service';

interface CreateConnectionBody {
  provider?: string;
  displayName?: string;
  mode?: 'SHADOW_READ_ONLY' | 'READ_ONLY';
  externalAccountRef?: string;
  secretRef?: string;
  config?: unknown;
  brandId?: string | null;
}

@RequireTransactionalMutations('integration')
@UseGuards(JwtAuthGuard, PermissionGuard)
@RequirePermissions('settings.manage')
@Controller('integrations')
export class IntegrationsController {
  constructor(
    private readonly connections: IntegrationConnectionsService,
    private readonly sync: IntegrationSyncService,
    private readonly reconciliation: IntegrationReconciliationService,
    @Optional() private readonly cursors?: OpaqueCursorCodec,
  ) {}

  @Get('providers')
  providers() {
    return this.connections.providers();
  }

  @Get('ifood/onboarding')
  ifoodOnboarding() {
    return this.connections.ifoodOnboarding();
  }

  @Post('ifood/connections')
  @UseGuards(StepUpGuard)
  createManagedIfoodConnection(
    @CurrentUser() user: JwtPayload,
    @Body()
    body: {
      displayName?: string;
      merchantId?: string;
      brandId?: string | null;
    },
  ) {
    return this.connections.createManagedIfoodConnection({
      tenantId: user.tenantId,
      branchId: branch(user),
      actorId: user.sub,
      displayName: String(body.displayName ?? ''),
      merchantId: String(body.merchantId ?? ''),
      ...(body.brandId ? { brandId: body.brandId } : {}),
    });
  }

  @Get('ninetynine-food/onboarding')
  ninetyNineFoodOnboarding() {
    return this.connections.ninetyNineFoodOnboarding();
  }

  /** "Conectar 99Food": conexao com as credenciais da plataforma. */
  @Post('ninetynine-food/connections')
  @UseGuards(StepUpGuard)
  createManagedNinetyNineFoodConnection(
    @CurrentUser() user: JwtPayload,
    @Body() body: { displayName?: string; brandId?: string | null },
  ) {
    return this.connections.createManagedNinetyNineFoodConnection({
      tenantId: user.tenantId,
      branchId: branch(user),
      actorId: user.sub,
      ...(typeof body?.displayName === 'string'
        ? { displayName: body.displayName }
        : {}),
      ...(body?.brandId ? { brandId: body.brandId } : {}),
    });
  }

  @Get('connections')
  list(@CurrentUser() user: JwtPayload) {
    return this.connections.list(user.tenantId, branch(user));
  }

  @Post('secrets/:provider')
  @UseGuards(StepUpGuard)
  registerSecret(
    @CurrentUser() user: JwtPayload,
    @Param('provider') provider: string,
    @Body() body: { secret?: string },
  ) {
    return this.connections.registerSecret({
      tenantId: user.tenantId,
      branchId: branch(user),
      provider,
      secret: String(body.secret ?? ''),
      actorId: user.sub,
    });
  }

  @Get('data-health')
  dataHealth(@CurrentUser() user: JwtPayload) {
    return this.connections.dataHealth(user.tenantId, branch(user));
  }

  @Get('mapping-targets/:entityType')
  mappingTargets(
    @CurrentUser() user: JwtPayload,
    @Param('entityType') entityType: string,
    @Query('q') search?: string,
  ) {
    return this.reconciliation.mappingTargets(
      user.tenantId,
      branch(user),
      entityType,
      search,
    );
  }

  @Post('connections')
  @UseGuards(StepUpGuard)
  create(@CurrentUser() user: JwtPayload, @Body() body: CreateConnectionBody) {
    return this.connections.create({
      tenantId: user.tenantId,
      branchId: branch(user),
      provider: String(body.provider ?? ''),
      displayName: String(body.displayName ?? ''),
      mode: integrationMode(body.mode),
      externalAccountRef: body.externalAccountRef,
      secretRef: body.secretRef,
      config: asJson(body.config),
      brandId: body.brandId,
      createdBy: user.sub,
    });
  }

  @Patch('connections/:publicId')
  @UseGuards(StepUpGuard)
  update(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Body()
    body: {
      displayName?: string;
      externalAccountRef?: string | null;
      secretRef?: string | null;
      config?: unknown;
      status?: 'DRAFT' | 'PAUSED' | 'DISCONNECTED';
      brandId?: string | null;
    },
  ) {
    return this.connections.update(user.tenantId, branch(user), publicId, {
      brandId: body.brandId,
      displayName: body.displayName,
      externalAccountRef: body.externalAccountRef,
      secretRef: body.secretRef,
      config: asJson(body.config),
      status: integrationStatus(body.status),
      actorId: user.sub,
    });
  }

  @Post('connections/:publicId/test')
  @UseGuards(StepUpGuard)
  test(@CurrentUser() user: JwtPayload, @Param('publicId') publicId: string) {
    return this.connections.test(user.tenantId, branch(user), publicId);
  }

  @Post('connections/:publicId/adapter-version')
  @RequireReleaseCapability('INTEGRATION_WRITES_ENABLED')
  @UseGuards(ReleaseCapabilityGuard)
  @UseGuards(StepUpGuard)
  changeAdapterVersion(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Body()
    body: { targetVersion?: number; confirm?: string; reason?: string },
  ) {
    return this.connections.changeAdapterVersion({
      tenantId: user.tenantId,
      branchId: branch(user),
      publicId,
      targetVersion: Number(body.targetVersion),
      confirm: String(body.confirm ?? ''),
      reason: String(body.reason ?? ''),
      actorId: user.sub,
    });
  }

  @Post('connections/:publicId/sync/:stream')
  @RequireReleaseCapability('IFOOD_ORDERS_ENABLED')
  @UseGuards(ReleaseCapabilityGuard)
  @HttpCode(202)
  synchronize(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Param('stream') stream: string,
  ) {
    return this.sync.start({
      tenantId: user.tenantId,
      branchId: branch(user),
      publicId,
      stream,
      trigger: `user:${user.sub}`,
    });
  }

  @Post('connections/:publicId/replay/:stream')
  @RequireReleaseCapability('INTEGRATION_WRITES_ENABLED')
  @UseGuards(ReleaseCapabilityGuard)
  @UseGuards(StepUpGuard)
  @HttpCode(202)
  replay(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Param('stream') stream: string,
    @Body() body: { confirm?: string; reason?: string },
  ) {
    if (body.confirm !== publicId) {
      throw new BadRequestException(
        'Confirme o identificador público da conexão para solicitar o replay.',
      );
    }
    return this.sync.replay({
      tenantId: user.tenantId,
      branchId: branch(user),
      publicId,
      stream,
      trigger: `replay:user:${user.sub}`,
      actorId: user.sub,
      reason: String(body.reason ?? ''),
    });
  }

  @Post('connections/:publicId/reconcile')
  @RequireReleaseCapability('INTEGRATION_WRITES_ENABLED')
  @UseGuards(ReleaseCapabilityGuard)
  async reconcile(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ) {
    const branchId = branch(user);
    const connection = await this.connections.findScoped(
      user.tenantId,
      branchId,
      publicId,
    );
    return this.reconciliation.reconcile(
      user.tenantId,
      branchId,
      connection.id,
    );
  }

  @Get('connections/:publicId/runs')
  async runs(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Query() query: CursorQueryDto = new CursorQueryDto(),
  ) {
    const branchId = branch(user);
    const connection = await this.connections.findScoped(
      user.tenantId,
      branchId,
      publicId,
    );
    if (!isCursorRequest(query)) {
      return this.sync.listRuns(user.tenantId, branchId, connection.id);
    }
    const cursors = this.cursorCodec();
    const request = cursors.prepare(query, {
      tenantId: user.tenantId,
      branchId,
      connectionId: connection.id,
      resource: 'integration-runs',
    });
    const rows = await this.sync.listRunsPage(
      user.tenantId,
      branchId,
      connection.id,
      request,
    );
    return cursors.page(rows, request, ({ createdAt, id }) => ({
      createdAt,
      id,
    }));
  }

  @Get('connections/:publicId/reconciliation/issues')
  async issues(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Query() query: CursorQueryDto = new CursorQueryDto(),
  ) {
    const branchId = branch(user);
    const connection = await this.connections.findScoped(
      user.tenantId,
      branchId,
      publicId,
    );
    if (!isCursorRequest(query)) {
      return this.reconciliation.listIssues(
        user.tenantId,
        branchId,
        connection.id,
      );
    }
    const cursors = this.cursorCodec();
    const request = cursors.prepare(query, {
      tenantId: user.tenantId,
      branchId,
      connectionId: connection.id,
      resource: 'integration-reconciliation-issues',
    });
    const rows = await this.reconciliation.listIssuesPage(
      user.tenantId,
      branchId,
      connection.id,
      connection.executionRevision,
      request,
    );
    return cursors.page(rows, request, ({ createdAt, id }) => ({
      createdAt,
      id,
    }));
  }

  @Get('connections/:publicId/receipts')
  async receipts(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Query() query: CursorQueryDto = new CursorQueryDto(),
  ) {
    const branchId = branch(user);
    const connection = await this.connections.findScoped(
      user.tenantId,
      branchId,
      publicId,
    );
    const cursors = this.cursorCodec();
    const request = cursors.prepare(query, {
      tenantId: user.tenantId,
      branchId,
      connectionId: connection.id,
      resource: 'integration-webhook-receipts',
    });
    const rows = await this.sync.listReceiptsPage(
      user.tenantId,
      branchId,
      connection.id,
      request,
    );
    return cursors.page(rows, request, ({ receivedAt, id }) => ({
      createdAt: receivedAt,
      id,
    }));
  }

  @Get('connections/:publicId/commands')
  async commands(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Query() query: CursorQueryDto = new CursorQueryDto(),
  ) {
    const branchId = branch(user);
    const connection = await this.connections.findScoped(
      user.tenantId,
      branchId,
      publicId,
    );
    const cursors = this.cursorCodec();
    const request = cursors.prepare(query, {
      tenantId: user.tenantId,
      branchId,
      connectionId: connection.id,
      resource: 'integration-provider-commands',
    });
    const rows = await this.sync.listCommandsPage(
      user.tenantId,
      branchId,
      connection.id,
      request,
    );
    return cursors.page(rows, request, ({ createdAt, id }) => ({
      createdAt,
      id,
    }));
  }

  @Get('connections/:publicId/reconciliation/mapping-suggestions')
  async mappingSuggestions(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ) {
    const branchId = branch(user);
    const connection = await this.connections.findScoped(
      user.tenantId,
      branchId,
      publicId,
    );
    return this.reconciliation.mappingSuggestions(
      user.tenantId,
      branchId,
      connection.id,
    );
  }

  @Post('connections/:publicId/reconciliation/mapping-suggestions/apply')
  @RequireReleaseCapability('INTEGRATION_WRITES_ENABLED')
  @UseGuards(ReleaseCapabilityGuard)
  @UseGuards(StepUpGuard)
  async applyMappingSuggestions(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Body()
    body: { suggestionIds?: string[]; confirm?: string; reason?: string },
  ) {
    const branchId = branch(user);
    const connection = await this.connections.findScoped(
      user.tenantId,
      branchId,
      publicId,
    );
    return this.reconciliation.applyMappingSuggestions({
      tenantId: user.tenantId,
      branchId,
      connectionId: connection.id,
      publicId,
      suggestionIds: Array.isArray(body.suggestionIds)
        ? body.suggestionIds.map(String)
        : [],
      confirm: String(body.confirm ?? ''),
      actorId: user.sub,
      reason: String(body.reason ?? ''),
    });
  }

  @Post('connections/:publicId/reconciliation/issues/:issueId/map')
  @RequireReleaseCapability('INTEGRATION_WRITES_ENABLED')
  @UseGuards(ReleaseCapabilityGuard)
  @UseGuards(StepUpGuard)
  async mapIssue(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Param('issueId') issueId: string,
    @Body()
    body: { localEntityId?: string; confirm?: string; reason?: string },
  ) {
    const branchId = branch(user);
    const connection = await this.connections.findScoped(
      user.tenantId,
      branchId,
      publicId,
    );
    return this.reconciliation.mapIssue({
      tenantId: user.tenantId,
      branchId,
      connectionId: connection.id,
      issueId,
      localEntityId: String(body.localEntityId ?? ''),
      confirm: String(body.confirm ?? ''),
      actorId: user.sub,
      reason: String(body.reason ?? ''),
    });
  }

  private cursorCodec() {
    if (!this.cursors) {
      throw new ServiceUnavailableException({
        code: 'CURSOR_CODEC_UNAVAILABLE',
        message: 'Paginacao por cursor indisponivel.',
      });
    }
    return this.cursors;
  }
}

function branch(user: JwtPayload) {
  if (!user.branchId)
    throw new BadRequestException('Usuario sem filial ativa.');
  return user.branchId;
}

function asJson(value: unknown): Prisma.InputJsonValue | undefined {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

function integrationMode(value: unknown): IntegrationMode | undefined {
  if (value === undefined) return undefined;
  if (value === 'SHADOW_READ_ONLY') return IntegrationMode.SHADOW_READ_ONLY;
  if (value === 'READ_ONLY') return IntegrationMode.READ_ONLY;
  throw new BadRequestException('Modo da integracao invalido.');
}

function integrationStatus(
  value: unknown,
): 'DRAFT' | 'PAUSED' | 'DISCONNECTED' | undefined {
  if (value === undefined) return undefined;
  if (value === IntegrationConnectionStatus.DRAFT) return 'DRAFT';
  if (value === IntegrationConnectionStatus.PAUSED) return 'PAUSED';
  if (value === IntegrationConnectionStatus.DISCONNECTED) {
    return 'DISCONNECTED';
  }
  throw new BadRequestException('Status da integracao invalido.');
}
