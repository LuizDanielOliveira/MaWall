import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, WaitlistStatus } from '@prisma/client';
import { resolveBranchDateRange } from '@restaurant-os/money-core';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { readBranchRegionalization } from '../settings/branch-regionalization';
import { TableSessionsService } from '../table-sessions/table-sessions.service';
import {
  CreateWaitlistDto,
  SeatWaitlistDto,
  UpdateWaitlistDto,
  WaitlistQueryDto,
} from './dto/waitlist.dto';

@Injectable()
export class WaitlistService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogService: AuditLogService,
    private readonly realtimeService: RealtimeService,
    private readonly tableSessionsService: TableSessionsService,
  ) {}

  async findAll(
    user: JwtPayload,
    query: WaitlistQueryDto = new WaitlistQueryDto(),
  ) {
    const branchId = this.getBranchId(user);
    const where: Prisma.WaitlistEntryWhereInput = {
      tenantId: user.tenantId,
      branchId,
      ...(query.status ? { status: query.status } : {}),
    };

    if (query.date || !query.status) {
      const regionalization = await readBranchRegionalization(this.prisma, {
        tenantId: user.tenantId,
        branchId,
      });
      try {
        const range = resolveBranchDateRange({
          from: query.date,
          timeZone: regionalization.timeZone,
        });
        where.createdAt = {
          gte: range.startAt,
          lt: range.endExclusiveAt,
        };
      } catch {
        throw new BadRequestException('Data da fila de espera inválida.');
      }
    }

    const term = this.normalizeText(query.search);
    if (term) {
      where.OR = [
        { name: { contains: term, mode: 'insensitive' } },
        { phone: { contains: term, mode: 'insensitive' } },
        { notes: { contains: term, mode: 'insensitive' } },
      ];
    }

    return this.prisma.waitlistEntry.findMany({
      where,
      orderBy: [{ status: 'asc' }, { createdAt: 'asc' }],
      take: 200,
      include: {
        customer: { select: { id: true, name: true, phone: true } },
      },
    });
  }

  async create(user: JwtPayload, dto: CreateWaitlistDto) {
    const branchId = this.getBranchId(user);
    let name = this.normalizeText(dto.name);
    let phone = this.normalizeText(dto.phone);
    let customerId: string | null = null;

    if (dto.customerId) {
      const customer = await this.prisma.customer.findFirst({
        where: { id: dto.customerId, tenantId: user.tenantId, branchId },
      });
      if (!customer) throw new BadRequestException('Cliente inválido.');
      customerId = customer.id;
      name = name ?? customer.name;
      phone = phone ?? customer.phone;
    }

    if (!name) {
      throw new BadRequestException(
        'Informe o cliente ou um nome para a fila.',
      );
    }

    const entry = await this.prisma.waitlistEntry.create({
      data: {
        tenantId: user.tenantId,
        branchId,
        customerId,
        name,
        phone,
        partySize: dto.partySize,
        status: WaitlistStatus.WAITING,
        quotedWaitMinutes: dto.quotedWaitMinutes ?? null,
        notes: this.normalizeText(dto.notes),
      },
    });

    await this.audit(user, 'waitlist.created', entry.id, { after: entry });
    this.emit(user, 'waitlist.created', { waitlistId: entry.id });
    return this.getEntry(user, entry.id);
  }

  async update(user: JwtPayload, id: string, dto: UpdateWaitlistDto) {
    const entry = await this.getEntry(user, id);
    if (
      entry.status === WaitlistStatus.SEATED ||
      entry.status === WaitlistStatus.CANCELLED ||
      entry.status === WaitlistStatus.EXPIRED
    ) {
      throw new BadRequestException(
        'Esta entrada da fila nao pode mais ser editada.',
      );
    }

    const name =
      dto.name !== undefined ? this.normalizeText(dto.name) : undefined;
    if (dto.name !== undefined && !name) {
      throw new BadRequestException('Informe o nome do cliente.');
    }

    const data: Prisma.WaitlistEntryUpdateInput = {};
    if (typeof name === 'string') data.name = name;
    if (dto.phone !== undefined) data.phone = this.normalizeText(dto.phone);
    if (dto.partySize !== undefined) data.partySize = dto.partySize;
    if (dto.quotedWaitMinutes !== undefined) {
      data.quotedWaitMinutes = dto.quotedWaitMinutes;
    }
    if (dto.notes !== undefined) data.notes = this.normalizeText(dto.notes);

    const updated = await this.prisma.waitlistEntry.update({
      where: { id: entry.id },
      data,
    });

    await this.audit(user, 'waitlist.updated', updated.id, {
      before: entry,
      after: updated,
    });
    this.emit(user, 'waitlist.updated', { waitlistId: updated.id });
    return this.getEntry(user, updated.id);
  }

  async call(user: JwtPayload, id: string) {
    const entry = await this.getEntry(user, id);
    if (entry.status !== WaitlistStatus.WAITING) {
      throw new BadRequestException(
        'Só é possível chamar quem está aguardando.',
      );
    }
    const updated = await this.prisma.waitlistEntry.update({
      where: { id: entry.id },
      data: { status: WaitlistStatus.CALLED, calledAt: new Date() },
    });
    await this.audit(user, 'waitlist.called', updated.id, {
      before: entry,
      after: updated,
    });
    this.emit(user, 'waitlist.called', { waitlistId: updated.id });
    return this.getEntry(user, updated.id);
  }

  async seat(user: JwtPayload, id: string, dto: SeatWaitlistDto) {
    const entry = await this.getEntry(user, id);
    if (
      entry.status !== WaitlistStatus.WAITING &&
      entry.status !== WaitlistStatus.CALLED
    ) {
      throw new BadRequestException(
        'Esta entrada da fila não pode mais ser sentada.',
      );
    }

    const session = await this.tableSessionsService.open(user, {
      tableId: dto.tableId,
      customerId: entry.customerId ?? undefined,
      partySize: entry.partySize,
      note: `Fila de espera · ${entry.name}`,
    });

    const updated = await this.prisma.waitlistEntry.update({
      where: { id: entry.id },
      data: { status: WaitlistStatus.SEATED, seatedAt: new Date() },
    });

    await this.audit(user, 'waitlist.seated', updated.id, {
      before: entry,
      after: updated,
      metadata: { tableId: dto.tableId, sessionId: session.id },
    });
    await this.audit(user, 'table_session.opened_from_waitlist', session.id, {
      metadata: { waitlistId: entry.id },
    });
    this.emit(user, 'waitlist.seated', {
      waitlistId: updated.id,
      sessionId: session.id,
    });

    return { waitlist: await this.getEntry(user, updated.id), session };
  }

  async cancel(user: JwtPayload, id: string) {
    return this.setStatus(
      user,
      id,
      WaitlistStatus.CANCELLED,
      'waitlist.cancelled',
      { cancelledAt: new Date() },
    );
  }

  async noShow(user: JwtPayload, id: string) {
    return this.setStatus(
      user,
      id,
      WaitlistStatus.EXPIRED,
      'waitlist.no_show',
      { cancelledAt: new Date() },
    );
  }

  private async setStatus(
    user: JwtPayload,
    id: string,
    status: WaitlistStatus,
    action: string,
    extra: Prisma.WaitlistEntryUpdateInput = {},
  ) {
    const entry = await this.getEntry(user, id);
    if (entry.status === WaitlistStatus.SEATED) {
      throw new BadRequestException('Cliente já foi sentado.');
    }
    const updated = await this.prisma.waitlistEntry.update({
      where: { id: entry.id },
      data: { status, ...extra },
    });
    await this.audit(user, action, updated.id, {
      before: entry,
      after: updated,
    });
    this.emit(user, 'waitlist.cancelled', { waitlistId: updated.id });
    return this.getEntry(user, updated.id);
  }

  private async getEntry(user: JwtPayload, id: string) {
    const branchId = this.getBranchId(user);
    const entry = await this.prisma.waitlistEntry.findFirst({
      where: { id, tenantId: user.tenantId, branchId },
      include: { customer: { select: { id: true, name: true, phone: true } } },
    });
    if (!entry) throw new NotFoundException('Entrada da fila não encontrada.');
    return entry;
  }

  private async audit(
    user: JwtPayload,
    action: string,
    entityId: string,
    payload: { before?: unknown; after?: unknown; metadata?: unknown },
  ) {
    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId: this.getBranchId(user),
      userId: user.sub,
      action,
      entity: 'WaitlistEntry',
      entityId,
      before: payload.before ? this.toJson(payload.before) : undefined,
      after: payload.after ? this.toJson(payload.after) : undefined,
      metadata: payload.metadata ? this.toJson(payload.metadata) : undefined,
    });
  }

  private emit(user: JwtPayload, event: string, data: unknown) {
    this.realtimeService.emitToBranch(
      user.tenantId,
      this.getBranchId(user),
      event,
      data,
    );
  }

  private normalizeText(value?: string | null) {
    const normalized = value?.trim();
    return normalized ? normalized : null;
  }

  private getBranchId(user: JwtPayload) {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa.');
    }
    return user.branchId;
  }

  private toJson(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }
}
