import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  BillStatus,
  OrderOrigin,
  Prisma,
  ReservationStatus,
  TableSessionStatus,
} from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { CreateCustomerDto } from './dto/create-customer.dto';
import {
  CreateCustomerNoteDto,
  UpdateCustomerNoteDto,
} from './dto/customer-note.dto';
import { CustomerQueryDto } from './dto/customer-query.dto';
import { marketingConsentOf } from '../public-store/customer/store-customer-marketing';
import { UpdateCustomerDto } from './dto/update-customer.dto';
import {
  commercialPhoneSearch,
  foldCommercialSearch,
} from '../common/commercial-search';

/**
 * Teto de telefones distintos lidos dos pedidos de uma marca. Uma loja com mais
 * de dez mil clientes diferentes fica com a lista parcial, nunca com a consulta
 * aberta: o filtro e de tela, e a tela pagina em 50.
 */
const BRAND_PHONES_CAP = 10_000;

@Injectable()
export class CustomersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogService: AuditLogService,
    private readonly realtimeService: RealtimeService,
  ) {}

  async findAll(
    user: JwtPayload,
    query: CustomerQueryDto = new CustomerQueryDto(),
  ) {
    const branchId = this.getBranchId(user);
    const term = this.normalizeText(query.search);
    const phoneTerm = term ? commercialPhoneSearch(term) : null;
    const brandPhones = await this.brandPhones(user, branchId, query.brandId);
    const where: Prisma.CustomerWhereInput = {
      tenantId: user.tenantId,
      branchId,
      ...(query.status ? { status: query.status } : {}),
      ...(brandPhones ? { searchPhone: { in: brandPhones } } : {}),
      ...(term
        ? {
            OR: [
              {
                searchFolded: {
                  contains: foldCommercialSearch(term),
                  mode: 'insensitive',
                },
              },
              { phone: { contains: term, mode: 'insensitive' } },
              ...(phoneTerm ? [{ searchPhone: { contains: phoneTerm } }] : []),
            ],
          }
        : {}),
    };

    const customers = await this.prisma.customer.findMany({
      where,
      omit: { searchFolded: true, searchPhone: true },
      orderBy: { name: 'asc' },
      take: query.limit,
      skip: (query.page - 1) * query.limit,
      include: {
        _count: { select: { notes: true, reservations: true } },
      },
    });

    const ids = customers.map((customer) => customer.id);
    const storeAccounts = await this.storeAccountProfiles(
      user.tenantId,
      branchId,
      ids,
    );
    const sessions = ids.length
      ? await this.prisma.tableSession.findMany({
          where: { tenantId: user.tenantId, branchId, customerId: { in: ids } },
          select: {
            customerId: true,
            openedAt: true,
            bill: {
              select: { status: true, paidCents: true, totalCents: true },
            },
          },
        })
      : [];

    const byCustomer = new Map<
      string,
      { visits: number; spent: number; closed: number; last: Date | null }
    >();
    for (const session of sessions) {
      if (!session.customerId) continue;
      const acc = byCustomer.get(session.customerId) ?? {
        visits: 0,
        spent: 0,
        closed: 0,
        last: null,
      };
      acc.visits += 1;
      if (!acc.last || session.openedAt > acc.last) acc.last = session.openedAt;
      if (session.bill && session.bill.status === BillStatus.CLOSED) {
        acc.closed += 1;
        acc.spent += session.bill.paidCents || session.bill.totalCents;
      }
      byCustomer.set(session.customerId, acc);
    }

    return customers.map((customer) => {
      const summary = byCustomer.get(customer.id);
      return {
        ...customer,
        storeAccount: storeAccounts.get(customer.id) ?? null,
        notesCount: customer._count.notes,
        reservationsCount: customer._count.reservations,
        visitsCount: summary?.visits ?? 0,
        lastVisitAt: summary?.last ?? null,
        totalSpentCents: summary?.spent ?? 0,
        averageTicketCents:
          summary && summary.closed > 0
            ? Math.round(summary.spent / summary.closed)
            : null,
      };
    });
  }

  /**
   * CLIENTES POR MARCA (05/11/2026). `Customer` nao tem marca e nao vai ter:
   * a mesma pessoa pede na Caserita e na Dom Vitorio, e um cadastro por loja
   * duplicaria nota, reserva e consentimento. Dentro de uma marca, a lista e
   * "quem ja pediu nesta loja": o telefone do cadastro casado com o telefone
   * dos pedidos dela (`Order.brandId`; `none` e a loja principal). So pedido
   * do link e do balcao: o do iFood nao traz o telefone do cliente para ca.
   *
   * `searchPhone` e so digito; o pedido guarda o numero como foi digitado, com
   * ou sem o 55 do pais, entao as duas formas entram na lista.
   */
  private async brandPhones(
    user: JwtPayload,
    branchId: string,
    brandId: string | undefined,
  ): Promise<string[] | null> {
    if (!brandId) return null;
    const groups = await this.prisma.order.groupBy({
      by: ['customerPhone'],
      where: {
        tenantId: user.tenantId,
        branchId,
        brandId: brandId === 'none' ? null : brandId,
        origin: { in: [OrderOrigin.PUBLIC_LINK, OrderOrigin.INTERNAL] },
        customerPhone: { not: null },
      },
      orderBy: { customerPhone: 'asc' },
      take: BRAND_PHONES_CAP,
    });
    const phones = new Set<string>();
    for (const group of groups) {
      const digits = (group.customerPhone ?? '').replace(/\D/g, '');
      if (digits.length < 8) continue;
      phones.add(digits);
      if (digits.length >= 12 && digits.startsWith('55')) {
        phones.add(digits.slice(2));
      } else if (digits.length <= 11) {
        phones.add(`55${digits}`);
      }
    }
    return [...phones];
  }

  async findOne(user: JwtPayload, id: string) {
    const customer = await this.getCustomer(user, id);
    const notes = await this.prisma.customerNote.findMany({
      where: { customerId: customer.id },
      orderBy: [{ isImportant: 'desc' }, { createdAt: 'desc' }],
    });
    const profiles = await this.storeAccountProfiles(
      user.tenantId,
      customer.branchId,
      [customer.id],
    );
    return {
      ...customer,
      notes,
      storeAccount: profiles.get(customer.id) ?? null,
    };
  }

  private async storeAccountProfiles(
    tenantId: string,
    branchId: string,
    customerIds: string[],
  ) {
    type Profile = {
      customerContextRef: string;
      since: string;
      name: string | null;
      phone: string;
      marketingOptIn: boolean;
      /** D5 (onda R1): utilizavel so com o telefone provado. */
      marketingOptInUsable: boolean;
      phoneVerified: boolean;
      ordersCount: number;
      lastOrderAt: string | null;
    };
    const result = new Map<string, Profile>();
    if (!customerIds.length) return result;
    const links = await this.prisma.storeCustomerBranchContact.findMany({
      where: { tenantId, branchId, customerId: { in: customerIds } },
      select: { customerId: true, accountId: true },
    });
    if (!links.length) return result;
    const ids = links.map((link) => link.accountId);
    const accounts = await this.prisma.storeCustomerAccount.findMany({
      where: { tenantId, id: { in: ids }, erasedAt: null },
      select: {
        id: true,
        createdAt: true,
        name: true,
        phoneE164: true,
        marketingOptInAt: true,
        // So como sinal de prova do telefone (D5), nunca o hash da senha.
        passwordChangedAt: true,
      },
    });
    const orders = await this.prisma.publicOrderTicket.groupBy({
      by: ['storeCustomerAccountId'],
      where: { tenantId, branchId, storeCustomerAccountId: { in: ids } },
      _count: { id: true },
      _max: { createdAt: true },
    });
    for (const link of links) {
      const account = accounts.find((row) => row.id === link.accountId);
      if (!account) continue;
      const summary = orders.find(
        (row) => row.storeCustomerAccountId === account.id,
      );
      result.set(link.customerId, {
        customerContextRef: `account:v1:${account.id}`,
        since: account.createdAt.toISOString(),
        name: account.name,
        phone: account.phoneE164,
        // D5: a ficha do CRM le o opt-in junto da trava de uso.
        ...marketingConsentOf(account),
        ordersCount: summary?._count.id ?? 0,
        lastOrderAt: summary?._max.createdAt?.toISOString() ?? null,
      });
    }
    return result;
  }

  async create(user: JwtPayload, dto: CreateCustomerDto) {
    const branchId = this.getBranchId(user);
    const phone = this.normalizeText(dto.phone);
    const email = this.normalizeText(dto.email)?.toLowerCase();

    if (!dto.allowDuplicate && (phone || email)) {
      const duplicate = await this.prisma.customer.findFirst({
        where: {
          tenantId: user.tenantId,
          branchId,
          OR: [...(phone ? [{ phone }] : []), ...(email ? [{ email }] : [])],
        },
        select: { id: true, name: true, phone: true, email: true },
      });
      if (duplicate) {
        throw new ConflictException({
          message:
            'Já existe um cliente com este telefone ou email. Abra o cadastro existente ou confirme para criar mesmo assim.',
          existing: duplicate,
          code: 'CUSTOMER_DUPLICATE',
        });
      }
    }

    const customer = await this.prisma.$transaction(async (tx) => {
      const created = await tx.customer.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          name: dto.name.trim(),
          phone,
          email,
          birthDate: dto.birthDate ? new Date(dto.birthDate) : null,
        },
      });
      const note = this.normalizeText(dto.note);
      if (note) {
        await tx.customerNote.create({
          data: {
            tenantId: user.tenantId,
            branchId,
            customerId: created.id,
            note,
            createdBy: user.sub,
          },
        });
      }
      return created;
    });

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'customer.created',
      entity: 'Customer',
      entityId: customer.id,
      after: this.toJson(customer),
    });
    this.emit(user, branchId, 'customer.created', { customerId: customer.id });
    return this.findOne(user, customer.id);
  }

  async update(user: JwtPayload, id: string, dto: UpdateCustomerDto) {
    const branchId = this.getBranchId(user);
    const customer = await this.getCustomer(user, id);

    const data: Prisma.CustomerUpdateInput = {};
    if (dto.name !== undefined) data.name = dto.name.trim();
    if (dto.phone !== undefined) data.phone = this.normalizeText(dto.phone);
    if (dto.email !== undefined)
      data.email = this.normalizeText(dto.email)?.toLowerCase() ?? null;
    if (dto.birthDate !== undefined)
      data.birthDate = dto.birthDate ? new Date(dto.birthDate) : null;
    if (dto.status !== undefined) data.status = dto.status;

    const updated = await this.prisma.customer.update({
      where: { id: customer.id },
      data,
    });

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'customer.updated',
      entity: 'Customer',
      entityId: customer.id,
      before: this.toJson(customer),
      after: this.toJson(updated),
    });
    this.emit(user, branchId, 'customer.updated', { customerId: customer.id });
    return this.findOne(user, customer.id);
  }

  async history(user: JwtPayload, id: string) {
    const customer = await this.getCustomer(user, id);

    const [sessions, reservations] = await Promise.all([
      this.prisma.tableSession.findMany({
        where: {
          tenantId: user.tenantId,
          branchId: customer.branchId,
          customerId: customer.id,
        },
        orderBy: { openedAt: 'desc' },
        include: {
          table: { select: { code: true, name: true } },
          bill: { select: { status: true, totalCents: true, paidCents: true } },
          _count: { select: { orders: true } },
        },
      }),
      this.prisma.reservation.findMany({
        where: {
          tenantId: user.tenantId,
          branchId: customer.branchId,
          customerId: customer.id,
        },
        orderBy: { startsAt: 'desc' },
        take: 10,
        include: { table: { select: { code: true, name: true } } },
      }),
    ]);

    const closedSessions = sessions.filter(
      (session) => session.bill?.status === BillStatus.CLOSED,
    );
    const totalSpentCents = closedSessions.reduce(
      (total, session) =>
        total + (session.bill?.paidCents || session.bill?.totalCents || 0),
      0,
    );

    const tableUsage = new Map<string, number>();
    for (const session of sessions) {
      const label = session.table
        ? (session.table.name ?? `Mesa ${session.table.code}`)
        : null;
      if (label) tableUsage.set(label, (tableUsage.get(label) ?? 0) + 1);
    }
    const favoriteTable =
      [...tableUsage.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

    return {
      visitsCount: sessions.length,
      openSessionsCount: sessions.filter(
        (session) => session.status === TableSessionStatus.OPEN,
      ).length,
      reservationsCount: reservations.length,
      noShowCount: reservations.filter(
        (reservation) => reservation.status === ReservationStatus.NO_SHOW,
      ).length,
      cancelledReservationsCount: reservations.filter(
        (reservation) => reservation.status === ReservationStatus.CANCELLED,
      ).length,
      totalSpentCents,
      averageTicketCents:
        closedSessions.length > 0
          ? Math.round(totalSpentCents / closedSessions.length)
          : null,
      lastVisitAt: sessions[0]?.openedAt ?? null,
      favoriteTable,
      recentSessions: sessions.slice(0, 10).map((session) => ({
        id: session.id,
        openedAt: session.openedAt,
        closedAt: session.closedAt,
        status: session.status,
        partySize: session.partySize,
        table: session.table,
        ordersCount: session._count.orders,
        billStatus: session.bill?.status ?? null,
        totalCents: session.bill?.totalCents ?? 0,
        paidCents: session.bill?.paidCents ?? 0,
      })),
      recentReservations: reservations.map((reservation) => ({
        id: reservation.id,
        startsAt: reservation.startsAt,
        status: reservation.status,
        partySize: reservation.partySize,
        table: reservation.table,
      })),
    };
  }

  async listNotes(user: JwtPayload, id: string) {
    const customer = await this.getCustomer(user, id);
    return this.prisma.customerNote.findMany({
      where: { customerId: customer.id },
      orderBy: [{ isImportant: 'desc' }, { createdAt: 'desc' }],
    });
  }

  async addNote(user: JwtPayload, id: string, dto: CreateCustomerNoteDto) {
    const branchId = this.getBranchId(user);
    const customer = await this.getCustomer(user, id);
    const note = await this.prisma.customerNote.create({
      data: {
        tenantId: user.tenantId,
        branchId,
        customerId: customer.id,
        note: dto.note.trim(),
        isImportant: dto.isImportant ?? false,
        createdBy: user.sub,
      },
    });
    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'customer.note.created',
      entity: 'CustomerNote',
      entityId: note.id,
      after: this.toJson(note),
      metadata: this.toJson({ customerId: customer.id }),
    });
    this.emit(user, branchId, 'customer.updated', { customerId: customer.id });
    return note;
  }

  async updateNote(
    user: JwtPayload,
    id: string,
    noteId: string,
    dto: UpdateCustomerNoteDto,
  ) {
    const branchId = this.getBranchId(user);
    const customer = await this.getCustomer(user, id);
    const existing = await this.prisma.customerNote.findFirst({
      where: { id: noteId, customerId: customer.id, tenantId: user.tenantId },
    });
    if (!existing) throw new NotFoundException('Nota não encontrada.');

    const data: Prisma.CustomerNoteUpdateInput = {};
    if (dto.note !== undefined) data.note = dto.note.trim();
    if (dto.isImportant !== undefined) data.isImportant = dto.isImportant;

    const updated = await this.prisma.customerNote.update({
      where: { id: noteId },
      data,
    });
    this.emit(user, branchId, 'customer.updated', { customerId: customer.id });
    return updated;
  }

  private async getCustomer(user: JwtPayload, id: string) {
    const branchId = this.getBranchId(user);
    const customer = await this.prisma.customer.findFirst({
      where: { id, tenantId: user.tenantId, branchId },
    });
    if (!customer) throw new NotFoundException('Cliente não encontrado.');
    return customer;
  }

  private emit(
    user: JwtPayload,
    branchId: string,
    event: string,
    data: unknown,
  ) {
    this.realtimeService.emitToBranch(user.tenantId, branchId, event, data);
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
