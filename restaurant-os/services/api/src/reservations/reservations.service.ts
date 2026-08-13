import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, ReservationStatus, TableStatus } from '@prisma/client';
import {
  formatDateTime,
  parseExplicitInstant,
  resolveBranchDateRange,
} from '@restaurant-os/money-core';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from '../settings/settings.service';
import { TableSessionsService } from '../table-sessions/table-sessions.service';
import {
  CreateReservationDto,
  ReservationQueryDto,
  SeatReservationDto,
  SuggestTablesQueryDto,
  UpdateReservationDto,
} from './dto/reservation.dto';

const DEFAULT_DURATION_MINUTES = 90;
const BLOCKING_STATUSES: ReservationStatus[] = [
  ReservationStatus.PENDING,
  ReservationStatus.CONFIRMED,
  ReservationStatus.SEATED,
];

@Injectable()
export class ReservationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogService: AuditLogService,
    private readonly realtimeService: RealtimeService,
    private readonly settingsService: SettingsService,
    private readonly tableSessionsService: TableSessionsService,
  ) {}

  async findAll(
    user: JwtPayload,
    query: ReservationQueryDto = new ReservationQueryDto(),
  ) {
    const branchId = this.getBranchId(user);
    const where: Prisma.ReservationWhereInput = {
      tenantId: user.tenantId,
      branchId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.customerId ? { customerId: query.customerId } : {}),
      ...(query.tableId ? { tableId: query.tableId } : {}),
    };

    if (query.date) {
      const regionalization =
        await this.settingsService.getRegionalization(user);
      try {
        const range = resolveBranchDateRange({
          from: query.date,
          timeZone: regionalization.timeZone,
        });
        where.startsAt = {
          gte: range.startAt,
          lt: range.endExclusiveAt,
        };
      } catch {
        throw new BadRequestException('Data de reserva inválida.');
      }
    }

    const term = this.normalizeText(query.search);
    if (term) {
      where.OR = [
        { name: { contains: term, mode: 'insensitive' } },
        { phone: { contains: term, mode: 'insensitive' } },
      ];
    }

    return this.prisma.reservation.findMany({
      where,
      orderBy: { startsAt: 'asc' },
      take: 200,
      include: {
        customer: {
          select: { id: true, name: true, phone: true, email: true },
        },
        table: { select: { id: true, code: true, name: true, capacity: true } },
      },
    });
  }

  async findOne(user: JwtPayload, id: string) {
    return this.getReservation(user, id);
  }

  async create(user: JwtPayload, dto: CreateReservationDto) {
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
        'Informe o cliente ou um nome para a reserva.',
      );
    }

    const startsAt = this.parseReservationInstant(dto.startsAt);
    const settings = await this.settingsService.getEffectiveSettings(user);

    // Config da filial: exigir cliente cadastrado e/ou mesa definida na reserva.
    if (!settings.allowReservationWithoutCustomer && !customerId) {
      throw new BadRequestException(
        'Esta filial exige um cliente cadastrado na reserva.',
      );
    }
    if (!settings.allowReservationWithoutTable && !dto.tableId) {
      throw new BadRequestException(
        'Esta filial exige definir a mesa na reserva.',
      );
    }

    const duration =
      dto.durationMinutes ?? settings.defaultReservationDurationMinutes;
    const endsAt = new Date(startsAt.getTime() + duration * 60_000);

    if (dto.tableId && settings.blockReservationConflict) {
      await this.assertTableBookable(user, dto.tableId, startsAt, endsAt, null);
    }

    const reservation = await this.prisma.reservation.create({
      data: {
        tenantId: user.tenantId,
        branchId,
        customerId,
        tableId: dto.tableId ?? null,
        name,
        phone,
        partySize: dto.partySize,
        status: ReservationStatus.CONFIRMED,
        startsAt,
        endsAt,
        notes: this.normalizeText(dto.notes),
      },
    });

    await this.audit(user, 'reservation.created', reservation.id, {
      after: reservation,
    });
    this.emit(user, 'reservation.created', { reservationId: reservation.id });
    return this.getReservation(user, reservation.id);
  }

  async update(user: JwtPayload, id: string, dto: UpdateReservationDto) {
    const reservation = await this.getReservation(user, id);
    if (
      reservation.status === ReservationStatus.SEATED ||
      reservation.status === ReservationStatus.CANCELLED
    ) {
      throw new BadRequestException(
        'Reserva já sentada ou cancelada não pode ser editada.',
      );
    }

    const startsAt = dto.startsAt
      ? this.parseReservationInstant(dto.startsAt)
      : reservation.startsAt;
    const duration = dto.durationMinutes;
    const endsAt = duration
      ? new Date(startsAt.getTime() + duration * 60_000)
      : dto.startsAt
        ? new Date(
            startsAt.getTime() +
              (reservation.endsAt
                ? reservation.endsAt.getTime() - reservation.startsAt.getTime()
                : DEFAULT_DURATION_MINUTES * 60_000),
          )
        : reservation.endsAt;

    const tableId =
      dto.tableId !== undefined ? dto.tableId : reservation.tableId;
    if (tableId) {
      await this.assertTableBookable(
        user,
        tableId,
        startsAt,
        endsAt ??
          new Date(startsAt.getTime() + DEFAULT_DURATION_MINUTES * 60_000),
        reservation.id,
      );
    }

    const updated = await this.prisma.reservation.update({
      where: { id: reservation.id },
      data: {
        ...(dto.name !== undefined
          ? { name: this.normalizeText(dto.name) ?? reservation.name }
          : {}),
        ...(dto.phone !== undefined
          ? { phone: this.normalizeText(dto.phone) }
          : {}),
        ...(dto.tableId !== undefined ? { tableId: dto.tableId } : {}),
        ...(dto.partySize !== undefined ? { partySize: dto.partySize } : {}),
        ...(dto.startsAt !== undefined ? { startsAt } : {}),
        ...(endsAt !== undefined ? { endsAt } : {}),
        ...(dto.notes !== undefined
          ? { notes: this.normalizeText(dto.notes) }
          : {}),
      },
    });

    await this.audit(user, 'reservation.updated', updated.id, {
      before: reservation,
      after: updated,
    });
    this.emit(user, 'reservation.updated', { reservationId: updated.id });
    return this.getReservation(user, updated.id);
  }

  async confirm(user: JwtPayload, id: string) {
    return this.setStatus(
      user,
      id,
      ReservationStatus.CONFIRMED,
      'reservation.confirmed',
    );
  }

  async cancel(user: JwtPayload, id: string) {
    const reservation = await this.getReservation(user, id);
    if (reservation.status === ReservationStatus.SEATED) {
      throw new BadRequestException(
        'Reserva já sentada não pode ser cancelada.',
      );
    }
    return this.setStatus(
      user,
      id,
      ReservationStatus.CANCELLED,
      'reservation.cancelled',
    );
  }

  async noShow(user: JwtPayload, id: string) {
    const reservation = await this.getReservation(user, id);
    if (reservation.status === ReservationStatus.SEATED) {
      throw new BadRequestException(
        'Reserva já sentada não pode virar no-show.',
      );
    }
    return this.setStatus(
      user,
      id,
      ReservationStatus.NO_SHOW,
      'reservation.no_show',
    );
  }

  async seat(user: JwtPayload, id: string, dto: SeatReservationDto) {
    const reservation = await this.getReservation(user, id);
    if (reservation.status === ReservationStatus.CANCELLED) {
      throw new BadRequestException('Reserva cancelada não pode ser sentada.');
    }
    if (reservation.status === ReservationStatus.NO_SHOW) {
      throw new BadRequestException(
        'Reserva marcada como no-show. Reabra (confirmar) antes de sentar.',
      );
    }
    if (reservation.status === ReservationStatus.SEATED) {
      throw new BadRequestException('Esta reserva já foi sentada.');
    }

    const tableId = dto.tableId ?? reservation.tableId;
    if (!tableId) {
      throw new BadRequestException('Informe a mesa para sentar o cliente.');
    }

    const session = await this.tableSessionsService.open(user, {
      tableId,
      customerId: reservation.customerId ?? undefined,
      partySize: reservation.partySize,
      note: `Reserva de ${reservation.name}`,
    });

    const updated = await this.prisma.reservation.update({
      where: { id: reservation.id },
      data: { status: ReservationStatus.SEATED, tableId },
    });

    await this.audit(user, 'reservation.seated', updated.id, {
      before: reservation,
      after: updated,
      metadata: {
        tableId,
        sessionId: session.id,
        partySize: reservation.partySize,
      },
    });
    await this.audit(
      user,
      'table_session.opened_from_reservation',
      session.id,
      { metadata: { reservationId: reservation.id } },
    );
    this.emit(user, 'reservation.seated', {
      reservationId: updated.id,
      sessionId: session.id,
    });

    return {
      reservation: await this.getReservation(user, updated.id),
      session,
    };
  }

  async suggestTables(user: JwtPayload, query: SuggestTablesQueryDto) {
    const branchId = this.getBranchId(user);
    const startsAt = query.startsAt
      ? this.parseReservationInstant(query.startsAt)
      : new Date();
    const duration = query.durationMinutes ?? DEFAULT_DURATION_MINUTES;
    const endsAt = new Date(startsAt.getTime() + duration * 60_000);

    const tables = await this.prisma.restaurantTable.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        status: { not: TableStatus.BLOCKED },
        capacity: { gte: query.partySize },
      },
      orderBy: { capacity: 'asc' },
      include: { floorArea: { select: { name: true } } },
    });

    const conflicts = await this.prisma.reservation.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        status: { in: BLOCKING_STATUSES },
        tableId: { in: tables.map((table) => table.id) },
        startsAt: { lt: endsAt },
        endsAt: { gt: startsAt },
      },
      select: { tableId: true },
    });
    const conflictTableIds = new Set(conflicts.map((c) => c.tableId));

    return tables
      .map((table) => ({
        id: table.id,
        code: table.code,
        name: table.name,
        capacity: table.capacity,
        status: table.status,
        area: table.floorArea?.name ?? null,
        free: table.status === TableStatus.AVAILABLE,
        hasConflict: conflictTableIds.has(table.id),
        fitScore: table.capacity - query.partySize,
      }))
      .filter((table) => !table.hasConflict)
      .sort(
        (a, b) => a.fitScore - b.fitScore || Number(b.free) - Number(a.free),
      )
      .slice(0, 8);
  }

  private async assertTableBookable(
    user: JwtPayload,
    tableId: string,
    startsAt: Date,
    endsAt: Date,
    ignoreReservationId: string | null,
  ) {
    const branchId = this.getBranchId(user);
    const table = await this.prisma.restaurantTable.findFirst({
      where: { id: tableId, tenantId: user.tenantId, branchId },
    });
    if (!table) throw new NotFoundException('Mesa não encontrada.');
    if (table.status === TableStatus.BLOCKED) {
      throw new BadRequestException('Mesa bloqueada não pode ser reservada.');
    }

    const conflict = await this.prisma.reservation.findFirst({
      where: {
        tenantId: user.tenantId,
        branchId,
        tableId,
        status: { in: BLOCKING_STATUSES },
        ...(ignoreReservationId ? { id: { not: ignoreReservationId } } : {}),
        startsAt: { lt: endsAt },
        endsAt: { gt: startsAt },
      },
      select: { id: true, startsAt: true, name: true },
    });
    if (conflict) {
      const regionalization =
        await this.settingsService.getRegionalization(user);
      throw new ConflictException(
        `Já existe uma reserva para esta mesa neste horário (${conflict.name} às ${formatDateTime(
          conflict.startsAt,
          regionalization,
          { hour: '2-digit', minute: '2-digit' },
        )}).`,
      );
    }
  }

  private parseReservationInstant(value: string): Date {
    try {
      return parseExplicitInstant(value);
    } catch {
      throw new BadRequestException(
        'Data/hora da reserva inválida; informe um offset UTC explícito.',
      );
    }
  }

  private async setStatus(
    user: JwtPayload,
    id: string,
    status: ReservationStatus,
    action: string,
  ) {
    const reservation = await this.getReservation(user, id);
    const updated = await this.prisma.reservation.update({
      where: { id: reservation.id },
      data: { status },
    });
    await this.audit(user, action, updated.id, {
      before: reservation,
      after: updated,
    });
    this.emit(user, 'reservation.updated', { reservationId: updated.id });
    return this.getReservation(user, updated.id);
  }

  private async getReservation(user: JwtPayload, id: string) {
    const branchId = this.getBranchId(user);
    const reservation = await this.prisma.reservation.findFirst({
      where: { id, tenantId: user.tenantId, branchId },
      include: {
        customer: {
          select: { id: true, name: true, phone: true, email: true },
        },
        table: { select: { id: true, code: true, name: true, capacity: true } },
      },
    });
    if (!reservation) throw new NotFoundException('Reserva não encontrada.');
    return reservation;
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
      entity: 'Reservation',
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
