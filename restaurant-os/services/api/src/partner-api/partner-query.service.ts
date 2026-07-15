import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';
import type { PartnerPageQueryDto } from './dto/partner-application.dto';
import {
  decodePartnerCursor,
  encodePartnerCursor,
  type PartnerCursor,
} from './partner-api.cursor';
import type { PartnerPage, PartnerPrincipal } from './partner-api.types';

@Injectable()
export class PartnerQueryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async branches(
    principal: PartnerPrincipal,
    query: PartnerPageQueryDto,
  ): Promise<PartnerPage<unknown>> {
    const scope = this.scope(principal, query);
    return this.page(query, principal, 'branches', (take, cursor) =>
      this.prisma.branch.findMany({
        where: {
          tenantId: principal.tenantId,
          ...(scope.branchId ? { id: scope.branchId } : {}),
          ...createdAfter(cursor),
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take,
        select: {
          id: true,
          name: true,
          slug: true,
          timezone: true,
          currency: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
    );
  }

  async products(principal: PartnerPrincipal, query: PartnerPageQueryDto) {
    const scope = this.scope(principal, query);
    return this.page(query, principal, 'products', (take, cursor) =>
      this.prisma.product.findMany({
        where: {
          tenantId: principal.tenantId,
          ...(scope.branchId ? { branchId: scope.branchId } : {}),
          ...createdAfter(cursor),
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take,
        select: {
          id: true,
          branchId: true,
          categoryId: true,
          sku: true,
          type: true,
          name: true,
          description: true,
          priceCents: true,
          preparationTimeMinutes: true,
          isActive: true,
          isAvailable: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
    );
  }

  async orders(principal: PartnerPrincipal, query: PartnerPageQueryDto) {
    const scope = this.scope(principal, query);
    const range = resolveRange(query);
    return this.page(query, principal, 'orders', (take, cursor) =>
      this.prisma.order.findMany({
        where: {
          tenantId: principal.tenantId,
          ...(scope.branchId ? { branchId: scope.branchId } : {}),
          createdAt: {
            ...(range.from ? { gte: range.from } : {}),
            ...(range.to ? { lt: range.to } : {}),
          },
          ...createdAfter(cursor),
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take,
        select: {
          id: true,
          branchId: true,
          tableSessionId: true,
          channel: true,
          code: true,
          subtotalCents: true,
          totalCents: true,
          status: true,
          sentAt: true,
          cancelledAt: true,
          createdAt: true,
          updatedAt: true,
          items: {
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            select: {
              id: true,
              productId: true,
              quantity: true,
              unitPriceCents: true,
              status: true,
              sentAt: true,
              startedAt: true,
              readyAt: true,
              deliveredAt: true,
              cancelledAt: true,
            },
          },
        },
      }),
    );
  }

  async order(principal: PartnerPrincipal, id: string) {
    const order = await this.prisma.order.findFirst({
      where: {
        id,
        tenantId: principal.tenantId,
        ...(principal.branchId ? { branchId: principal.branchId } : {}),
      },
      select: {
        id: true,
        branchId: true,
        tableSessionId: true,
        channel: true,
        code: true,
        subtotalCents: true,
        totalCents: true,
        status: true,
        sentAt: true,
        cancelledAt: true,
        createdAt: true,
        updatedAt: true,
        items: {
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            productId: true,
            quantity: true,
            unitPriceCents: true,
            status: true,
            sentAt: true,
            startedAt: true,
            readyAt: true,
            deliveredAt: true,
            cancelledAt: true,
          },
        },
      },
    });
    if (!order) throw new NotFoundException('Pedido não encontrado');
    return order;
  }

  async payments(principal: PartnerPrincipal, query: PartnerPageQueryDto) {
    const scope = this.scope(principal, query);
    const range = resolveRange(query);
    return this.page(query, principal, 'payments', (take, cursor) =>
      this.prisma.externalPaymentRecord.findMany({
        where: {
          tenantId: principal.tenantId,
          ...(scope.branchId ? { branchId: scope.branchId } : {}),
          createdAt: {
            ...(range.from ? { gte: range.from } : {}),
            ...(range.to ? { lt: range.to } : {}),
          },
          ...createdAfter(cursor),
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take,
        select: {
          id: true,
          branchId: true,
          billId: true,
          cashRegisterId: true,
          method: true,
          amountCents: true,
          tenderedCents: true,
          changeCents: true,
          createdAt: true,
        },
      }),
    );
  }

  private async page<T extends { id: string; createdAt: Date }>(
    query: PartnerPageQueryDto,
    principal: PartnerPrincipal,
    resource: 'branches' | 'products' | 'orders' | 'payments',
    load: (take: number, cursor: PartnerCursor | null) => Promise<T[]>,
  ): Promise<PartnerPage<T>> {
    const secret = this.config.get<string>('PARTNER_CURSOR_SECRET');
    if (!secret) throw new BadRequestException('Paginação indisponível');
    const max = this.config.get<number>('PARTNER_API_MAX_PAGE_SIZE', 100);
    const limit = Math.min(query.limit ?? 50, max);
    const scope = this.cursorScope(principal, resource, query);
    const cursor = decodePartnerCursor(query.cursor, secret, scope);
    const rows = await load(limit + 1, cursor);
    const hasMore = rows.length > limit;
    const data = hasMore ? rows.slice(0, limit) : rows;
    const last = data.at(-1);
    return {
      data,
      page: {
        hasMore,
        nextCursor:
          hasMore && last
            ? encodePartnerCursor(
                {
                  version: 1,
                  id: last.id,
                  createdAt: last.createdAt.toISOString(),
                  scope,
                  expiresAt:
                    Date.now() +
                    this.config.get<number>(
                      'PARTNER_CURSOR_TTL_SECONDS',
                      3_600,
                    ) *
                      1_000,
                },
                secret,
              )
            : null,
      },
    };
  }

  private cursorScope(
    principal: PartnerPrincipal,
    resource: string,
    query: PartnerPageQueryDto,
  ) {
    return createHash('sha256')
      .update(
        JSON.stringify([
          'partner-cursor-v1',
          principal.tenantId,
          principal.applicationId,
          principal.credentialId,
          principal.branchId,
          resource,
          query.branchId ?? null,
          query.from ?? null,
          query.to ?? null,
        ]),
        'utf8',
      )
      .digest('hex');
  }

  private scope(principal: PartnerPrincipal, query: PartnerPageQueryDto) {
    if (
      principal.branchId &&
      query.branchId &&
      principal.branchId !== query.branchId
    ) {
      throw new BadRequestException('Filial fora do escopo da credencial');
    }
    return { branchId: principal.branchId ?? query.branchId ?? null };
  }
}

function createdAfter(cursor: PartnerCursor | null) {
  if (!cursor) return {};
  const createdAt = new Date(cursor.createdAt);
  return {
    OR: [
      { createdAt: { gt: createdAt } },
      { createdAt, id: { gt: cursor.id } },
    ],
  };
}

function resolveRange(query: PartnerPageQueryDto) {
  const from = query.from ? new Date(query.from) : null;
  const to = query.to ? new Date(query.to) : null;
  if (from && to && from >= to) {
    throw new BadRequestException('O intervalo deve ter from anterior a to');
  }
  if (from && to && to.getTime() - from.getTime() > 90 * 24 * 60 * 60_000) {
    throw new BadRequestException('O intervalo máximo é de 90 dias');
  }
  return { from, to };
}
