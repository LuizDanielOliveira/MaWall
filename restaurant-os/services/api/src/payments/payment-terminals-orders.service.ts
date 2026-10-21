import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { resolveReleaseCapabilitiesFrom } from '../config/release-capabilities';
import { listarTodosOsTerminais } from './mercadopago-point-orders.client';
import {
  POINT_ORDERS_REGISTRY,
  traduzErroDaMaquininha,
  type PointOrdersProvider,
  type PointOrdersRegistry,
  type PointTerminalFamily,
} from './point-orders.port';
import { aparelhosOcupados, readinessOf } from './terminal-protocol-reader';
import {
  assertTerminalOrdersGrantWithin,
  assertTerminalOrdersProductionCeiling,
} from './terminal-orders-authorization';

type Scope = { tenantId: string; branchId: string };
export type PairOrdersInput = {
  deviceId: string;
  label: string;
  family: PointTerminalFamily;
  homeSurface?: 'FLOOR' | 'COUNTER' | 'CASH' | null;
  printOnTerminal?: boolean;
};

/** Orders setup has its own provider; a Smart must never receive a legacy payment-intents setup call. */
@Injectable()
export class PaymentTerminalsOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(POINT_ORDERS_REGISTRY)
    private readonly registry: PointOrdersRegistry,
    private readonly config: ConfigService,
    private readonly tenantContext: TenantContextService,
    private readonly audit: AuditLogService,
  ) {}

  async panel(user: JwtPayload) {
    const scope = this.scope(user);
    const [terminals, busy, account] = await Promise.all([
      this.prisma.paymentTerminal.findMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          apiVersion: 'ORDERS',
        },
        orderBy: { createdAt: 'asc' },
      }),
      aparelhosOcupados(this.prisma, scope),
      this.prisma.paymentProviderAccount.findFirst({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          provider: 'mercadopago',
          status: 'ACTIVE',
        },
        select: { externalAccountRef: true, environment: true },
      }),
    ]);
    let branchReleased = false;
    if (account) {
      try {
        this.requireRelease();
        const grantScope = {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          accountRef: account.externalAccountRef,
          environment: account.environment,
        };
        assertTerminalOrdersProductionCeiling(grantScope, (key) =>
          this.config.get(key),
        );
        await assertTerminalOrdersGrantWithin(this.prisma, grantScope);
        branchReleased = true;
      } catch (error) {
        if (!(error instanceof HttpException)) throw error;
      }
    }
    return {
      accountLinked: Boolean(account?.externalAccountRef),
      environment: account?.environment ?? null,
      branchReleased,
      terminals: terminals.map((row) => ({
        publicId: row.publicId,
        deviceId: row.deviceId,
        label: row.label,
        family: row.family,
        homeSurface: row.homeSurface,
        printOnTerminal: row.printOnTerminal,
        active: row.active,
        inService: row.inService,
        operatingMode: row.operatingMode,
        modeRequestedAt: row.modeRequestedAt,
        modeCheckedAt: row.modeCheckedAt,
        lastSeenAt: row.lastSeenAt,
        setupInProgress: Boolean(
          row.setupOperationUntil && row.setupOperationUntil > new Date(),
        ),
        providerStoreId: row.providerStoreId,
        providerPosId: row.providerPosId,
        readiness: readinessOf(row, busy.has(row.deviceId)),
        busy: busy.get(row.deviceId) ?? null,
      })),
    };
  }

  async discover(user: JwtPayload) {
    this.requireRelease();
    const scope = this.scope(user);
    const provider = await this.provider(scope);
    const devices = await this.remote(() => listarTodosOsTerminais(provider));
    return { devices, panel: await this.panel(user) };
  }

  /** Cashier selection is read-only and excludes setup/provider identifiers. */
  async available(user: JwtPayload) {
    const panel = await this.panel(user);
    return {
      branchReleased: panel.branchReleased,
      terminals: panel.terminals
        .filter((row) => row.family === 'SMART' || row.family === 'PRO')
        .map((row) => ({
          publicId: row.publicId,
          label: row.label,
          family: row.family as 'SMART' | 'PRO',
          isDefault: row.active,
          readiness: row.setupInProgress ? ('NOT_PDV' as const) : row.readiness,
        })),
    };
  }

  async pair(user: JwtPayload, input: PairOrdersInput) {
    this.requireRelease();
    const scope = this.scope(user);
    const provider = await this.provider(scope);
    const devices = await this.remote(() => listarTodosOsTerminais(provider));
    const device = devices.find((row) => row.id === input.deviceId);
    if (!device)
      throw new NotFoundException(
        'Maquininha nao encontrada na conta desta filial.',
      );
    // No remote mode mutation at pairing: verify is the only operation that
    // enables service. Missing provider store/POS stays visible until setup.
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT "id" FROM "Branch" WHERE "tenantId"=${scope.tenantId} AND "id"=${scope.branchId} FOR UPDATE`,
      );
      const existing = await this.tenantContext.runWithSystemScope(
        {
          name: 'terminal-pairing',
          owner: 'PaymentTerminalsOrdersService.pair',
          reason:
            'Conferir a posse exclusiva da maquininha antes do pareamento Orders',
        },
        () =>
          tx.paymentTerminal.findFirst({
            where: { provider: 'mercadopago', deviceId: device.id },
            select: { id: true, tenantId: true, branchId: true },
          }),
      );
      if (
        existing &&
        (existing.tenantId !== scope.tenantId ||
          existing.branchId !== scope.branchId)
      ) {
        throw new ConflictException({
          code: 'TERMINAL_CLAIMED_ELSEWHERE',
          message:
            'Despareie a maquininha da filial anterior antes de parear aqui.',
        });
      }
      if (existing) {
        const rows = await tx.$queryRaw<
          Array<{ setupOperationUntil: Date | null }>
        >(
          Prisma.sql`SELECT "setupOperationUntil" FROM "PaymentTerminal" WHERE "tenantId"=${scope.tenantId} AND "id"=${existing.id} FOR UPDATE`,
        );
        this.assertNoSetup(rows[0]?.setupOperationUntil);
      }
      await this.requireIdle(tx, scope, device.id);
      const data = {
        label: input.label.trim(),
        apiVersion: 'ORDERS',
        family: input.family,
        homeSurface: input.homeSurface ?? null,
        printOnTerminal: input.printOnTerminal ?? false,
        inService: false,
        acceptsRemoteOrders: device.operatingMode === 'PDV',
        operatingMode: device.operatingMode,
        providerStoreId: device.storeId,
        providerPosId: device.posId,
        providerPosExternalId: device.externalPosId,
        lastSeenAt: new Date(),
      };
      const row = existing
        ? await tx.paymentTerminal.update({
            where: {
              tenantId_id: { tenantId: scope.tenantId, id: existing.id },
            },
            data,
          })
        : await tx.paymentTerminal.create({
            data: {
              tenantId: scope.tenantId,
              branchId: scope.branchId,
              ...data,
              provider: 'mercadopago',
              deviceId: device.id,
              createdBy: user.sub,
            },
          });
      await this.record(tx, user, row.publicId, 'paired');
    });
    return this.panel(user);
  }

  async setup(user: JwtPayload, publicId: string) {
    this.requireRelease();
    const scope = this.scope(user);
    const row = await this.get(scope, publicId);
    const provider = await this.provider(scope);
    const devices = await this.remote(() => listarTodosOsTerminais(provider));
    const device = devices.find((item) => item.id === row.deviceId);
    if (!device)
      throw new NotFoundException(
        'Maquininha nao encontrada na conta desta filial.',
      );
    if (
      provider.environment !== 'sandbox' &&
      (!device.storeId || !device.posId)
    ) {
      throw new ConflictException({
        code: 'TERMINAL_POS_REQUIRED',
        message:
          'Associe a maquininha a loja e ao caixa no Mercado Pago e confira novamente.',
      });
    }
    const operation = await this.beginSetup(user, publicId, true);
    try {
      await this.authorizeEffect(scope, provider);
      await this.remote(() => provider.setOperatingMode(row.deviceId, 'PDV'));
    } finally {
      await this.finishSetup(scope, publicId, operation.token);
    }
    // Remain NEEDS_RESTART until a later authoritative list confirms PDV.
    return this.panel(user);
  }

  async verify(user: JwtPayload, publicId: string) {
    this.requireRelease();
    const scope = this.scope(user);
    const operation = await this.beginSetup(user, publicId);
    try {
      const provider = await this.provider(scope);
      const devices = await this.remote(() => listarTodosOsTerminais(provider));
      const device = devices.find((item) => item.id === operation.deviceId);
      if (!device)
        throw new NotFoundException(
          'Maquininha nao encontrada na conta desta filial.',
        );
      await this.authorizeEffect(scope, provider);
      const ready =
        device.operatingMode === 'PDV' &&
        (provider.environment === 'sandbox' ||
          Boolean(device.storeId && device.posId));
      await this.prisma.$transaction(async (tx) => {
        const updated = await tx.paymentTerminal.updateMany({
          where: {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            publicId,
            apiVersion: 'ORDERS',
            setupOperation: operation.token,
            setupOperationUntil: { gt: new Date() },
          },
          data: {
            inService: ready,
            acceptsRemoteOrders: device.operatingMode === 'PDV',
            operatingMode: device.operatingMode,
            providerStoreId: device.storeId,
            providerPosId: device.posId,
            providerPosExternalId: device.externalPosId,
            lastSeenAt: new Date(),
            modeCheckedAt: new Date(),
            ...(ready ? { modeRequestedAt: null } : {}),
          },
        });
        if (updated.count !== 1)
          throw new ConflictException({
            code: 'TERMINAL_SETUP_STALE',
            message: 'A configuracao mudou. Confira a maquininha novamente.',
          });
        await this.record(
          tx,
          user,
          publicId,
          ready ? 'verified' : 'verification_not_ready',
        );
      });
    } finally {
      await this.finishSetup(scope, publicId, operation.token);
    }
    return this.panel(user);
  }

  async update(
    user: JwtPayload,
    publicId: string,
    input: Partial<Omit<PairOrdersInput, 'deviceId'>> & {
      active?: boolean;
      inService?: false;
    },
  ) {
    const scope = this.scope(user);
    if (input.inService !== undefined && input.inService !== false)
      throw new BadRequestException(
        'Use Conferir para colocar a maquininha em servico.',
      );
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT "id" FROM "Branch" WHERE "tenantId"=${scope.tenantId} AND "id"=${scope.branchId} FOR UPDATE`,
      );
      const row = await this.lockTerminal(tx, scope, publicId);
      this.assertNoSetup(row.setupOperationUntil);
      await this.requireIdle(tx, scope, row.deviceId);
      if (input.active)
        await tx.paymentTerminal.updateMany({
          where: {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            active: true,
          },
          data: { active: false },
        });
      await tx.paymentTerminal.updateMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          publicId,
          apiVersion: 'ORDERS',
        },
        data: {
          ...(input.label !== undefined ? { label: input.label.trim() } : {}),
          ...(input.family !== undefined
            ? { family: input.family, inService: false }
            : {}),
          ...(input.homeSurface !== undefined
            ? { homeSurface: input.homeSurface }
            : {}),
          ...(input.printOnTerminal !== undefined
            ? { printOnTerminal: input.printOnTerminal }
            : {}),
          ...(input.active !== undefined ? { active: input.active } : {}),
          ...(input.inService === false ? { inService: false } : {}),
        },
      });
      await this.record(tx, user, publicId, 'updated');
    });
    return this.panel(user);
  }

  async unpair(user: JwtPayload, publicId: string) {
    const scope = this.scope(user);
    const operation = await this.beginSetup(user, publicId);
    // Exit remains open with grant expired or release disabled. If the provider
    // is unavailable retain the row, so the operator can retry the real exit.
    try {
      const provider = await this.provider(scope);
      await this.remote(() =>
        provider.setOperatingMode(operation.deviceId, 'STANDALONE'),
      );
      await this.prisma.$transaction(async (tx) => {
        const removed = await tx.paymentTerminal.deleteMany({
          where: {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            publicId,
            apiVersion: 'ORDERS',
            setupOperation: operation.token,
            setupOperationUntil: { gt: new Date() },
          },
        });
        if (removed.count !== 1)
          throw new ConflictException({
            code: 'TERMINAL_SETUP_STALE',
            message: 'A configuracao mudou. Confira a maquininha novamente.',
          });
        await this.record(tx, user, publicId, 'unpaired');
      });
    } finally {
      await this.finishSetup(scope, publicId, operation.token);
    }
    return this.panel(user);
  }

  private async authorizeEffect(scope: Scope, provider: PointOrdersProvider) {
    this.requireRelease();
    const grantScope = {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      environment: provider.environment,
      accountRef: provider.accountRef,
    };
    assertTerminalOrdersProductionCeiling(grantScope, (key) =>
      this.config.get(key),
    );
    await assertTerminalOrdersGrantWithin(this.prisma, grantScope);
  }
  private requireRelease() {
    if (
      !resolveReleaseCapabilitiesFrom((key) => this.config.get(key))
        .TERMINAL_ORDERS
    )
      throw new NotFoundException();
  }
  private scope(user: JwtPayload): Scope {
    if (!user.branchId) throw new BadRequestException('Selecione uma filial.');
    return { tenantId: user.tenantId, branchId: user.branchId };
  }
  private async get(scope: Scope, publicId: string) {
    const row = await this.prisma.paymentTerminal.findFirst({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        publicId,
        apiVersion: 'ORDERS',
      },
    });
    if (!row) throw new NotFoundException('Maquininha nao encontrada.');
    return row;
  }
  private async lockTerminal(
    tx: Prisma.TransactionClient,
    scope: Scope,
    publicId: string,
  ) {
    const rows = await tx.$queryRaw<
      Array<{ deviceId: string; setupOperationUntil: Date | null }>
    >(
      Prisma.sql`SELECT "deviceId", "setupOperationUntil" FROM "PaymentTerminal" WHERE "tenantId"=${scope.tenantId} AND "branchId"=${scope.branchId} AND "publicId"=${publicId} AND "apiVersion"='ORDERS' FOR UPDATE`,
    );
    if (!rows[0]) throw new NotFoundException('Maquininha nao encontrada.');
    return rows[0];
  }
  private assertNoSetup(until: Date | null | undefined) {
    if (until && until > new Date())
      throw new ConflictException({
        code: 'TERMINAL_SETUP_BUSY',
        message: 'Aguarde a configuracao desta maquininha terminar.',
      });
  }
  private beginSetup(user: JwtPayload, publicId: string, requestMode = false) {
    const scope = this.scope(user);
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lockTerminal(tx, scope, publicId);
      this.assertNoSetup(row.setupOperationUntil);
      await this.requireIdle(tx, scope, row.deviceId);
      const token = randomUUID();
      // Provider transport has bounded timeouts; lease is deliberately much
      // longer. A worker crash leaves service off and permits a later retry.
      await tx.paymentTerminal.updateMany({
        where: { tenantId: scope.tenantId, branchId: scope.branchId, publicId },
        data: {
          inService: false,
          setupOperation: token,
          setupOperationUntil: new Date(Date.now() + 600_000),
          ...(requestMode ? { modeRequestedAt: new Date() } : {}),
        },
      });
      await this.record(
        tx,
        user,
        publicId,
        requestMode ? 'mode_requested' : 'setup_started',
      );
      return { token, deviceId: row.deviceId };
    });
  }
  private async finishSetup(scope: Scope, publicId: string, token: string) {
    await this.prisma.paymentTerminal.updateMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        publicId,
        setupOperation: token,
      },
      data: { setupOperation: null, setupOperationUntil: null },
    });
  }
  private async requireIdle(
    tx: Prisma.TransactionClient,
    scope: Scope,
    deviceId: string,
  ) {
    const active = await tx.paymentCharge.findFirst({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        rail: 'TERMINAL',
        terminalDeviceId: deviceId,
        status: 'PENDING',
      },
      select: { id: true },
    });
    if (active)
      throw new ConflictException({
        code: 'TERMINAL_BUSY',
        message: 'Espere a cobranca terminar antes de alterar a maquininha.',
      });
  }
  private async record(
    tx: Prisma.TransactionClient,
    user: JwtPayload,
    publicId: string,
    action: string,
  ) {
    await this.audit.createWithin(tx, {
      tenantId: user.tenantId,
      branchId: user.branchId,
      userId: user.sub,
      action: `payment.terminal_orders.${action}`,
      entity: 'PaymentTerminal',
      entityId: publicId,
    });
  }
  private provider(scope: Scope) {
    if (this.prisma.hasAmbientTransaction())
      throw new Error('PAYMENT_TERMINAL_ORDER_SETUP_INSIDE_TRANSACTION');
    return this.remote(() => this.registry.for(scope));
  }
  private async remote<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      const mapped = traduzErroDaMaquininha(error);
      throw new HttpException(mapped, mapped.status);
    }
  }
}
