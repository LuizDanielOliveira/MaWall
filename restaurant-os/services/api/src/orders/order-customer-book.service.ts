import { Injectable, Logger, Optional } from '@nestjs/common';
import { CustomerStatus, Prisma } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { foldCommercialSearch } from '../common/commercial-search';
import { PrismaService } from '../database/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';

/**
 * A AGENDA DE CLIENTES DO PEDIDO DO PAINEL (06/11/2026).
 *
 * Pedido do dono: "quando um pedido for feito pelo pedidos salve o cliente
 * para futuros pedidos". O balcao, a retirada e a entrega lancados no painel
 * ja pedem nome e telefone, e o numero morria no pedido: no proximo pedido do
 * mesmo cliente o operador digitava tudo de novo, endereco inclusive.
 *
 * Duas portas, as duas fora do caminho do dinheiro:
 * - `remember`: depois do pedido GRAVADO, acha o cliente da filial pelo
 *   telefone (so digitos, com e sem o 55) e cria se nao existir. Na entrega
 *   guarda o ultimo endereco confirmado em `preferences.lastDelivery`. NUNCA
 *   lanca: um cadastro que falha nao pode derrubar a venda que ja aconteceu.
 * - `suggest`: as sugestoes do modal de pedido, pelo nome ou pelo telefone,
 *   com a permissao de quem LANCA pedido (`order.create`), e nao a da tela de
 *   Clientes (`customer.view`): o caixa que nao ve o CRM inteiro ainda precisa
 *   achar o cliente que esta no telefone.
 *
 * `Customer` nao tem marca por desenho (customers.service.ts, "clientes por
 * marca"): a mesma pessoa pede na Caserita e na Dom Vitorio com UM cadastro.
 */

/** Ultimo endereco de entrega confirmado no mapa, como o modal o reaproveita. */
export type CustomerLastDelivery = {
  label: string;
  lat: number;
  lng: number;
  at: string;
};

export type OrderCustomerSuggestion = {
  id: string;
  name: string;
  phone: string | null;
  lastDelivery: CustomerLastDelivery | null;
};

export type RememberOrderCustomer = {
  orderId: string;
  name?: string | null;
  phone?: string | null;
  address?: { label: string; lat: number; lng: number } | null;
};

/** Telefone comercial: pelo menos 8 digitos (fixo sem DDD). */
const MIN_PHONE_DIGITS = 8;
const SUGGESTION_LIMIT = 6;

export function phoneDigits(phone: string | null | undefined): string {
  return (phone ?? '').replace(/\D/g, '');
}

/**
 * As formas do MESMO numero que o banco pode ter guardado: o cadastro antigo
 * com o 55 do pais e o pedido sem ele (ou o contrario). `searchPhone` e a
 * coluna gerada so com digitos.
 */
export function phoneVariants(digits: string): string[] {
  if (digits.length < MIN_PHONE_DIGITS) return [];
  const variants = new Set([digits]);
  if (digits.startsWith('55') && digits.length >= 12) {
    variants.add(digits.slice(2));
  } else {
    variants.add(`55${digits}`);
  }
  return [...variants];
}

export function lastDeliveryOf(
  preferences: Prisma.JsonValue | null | undefined,
): CustomerLastDelivery | null {
  if (
    !preferences ||
    typeof preferences !== 'object' ||
    Array.isArray(preferences)
  )
    return null;
  const raw = (preferences as Record<string, unknown>).lastDelivery;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  const label = typeof value.label === 'string' ? value.label.trim() : '';
  const lat = Number(value.lat);
  const lng = Number(value.lng);
  if (!label || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return {
    label,
    lat,
    lng,
    at: typeof value.at === 'string' ? value.at : '',
  };
}

@Injectable()
export class OrderCustomerBookService {
  private readonly logger = new Logger(OrderCustomerBookService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    @Optional() private readonly realtime?: RealtimeService,
  ) {}

  async remember(
    user: JwtPayload,
    branchId: string,
    input: RememberOrderCustomer,
  ): Promise<void> {
    try {
      const digits = phoneDigits(input.phone);
      const variants = phoneVariants(digits);
      if (variants.length === 0) return;
      const name = (input.name ?? '').trim().slice(0, 120);
      const address =
        input.address &&
        input.address.label.trim() &&
        Number.isFinite(input.address.lat) &&
        Number.isFinite(input.address.lng)
          ? {
              label: input.address.label.trim().slice(0, 300),
              lat: input.address.lat,
              lng: input.address.lng,
              at: new Date().toISOString(),
            }
          : null;

      const existing = await this.prisma.customer.findFirst({
        where: {
          tenantId: user.tenantId,
          branchId,
          searchPhone: { in: variants },
        },
        orderBy: { updatedAt: 'desc' },
        select: { id: true, preferences: true },
      });

      if (existing) {
        if (!address) return;
        const base =
          existing.preferences &&
          typeof existing.preferences === 'object' &&
          !Array.isArray(existing.preferences)
            ? (existing.preferences as Record<string, unknown>)
            : {};
        await this.prisma.customer.updateMany({
          where: { id: existing.id, tenantId: user.tenantId, branchId },
          data: {
            preferences: {
              ...base,
              lastDelivery: address,
            },
          },
        });
        return;
      }

      // Sem nome nao ha cadastro: "Cliente" nao ajuda ninguem a achar a pessoa
      // no proximo pedido, e o telefone sozinho ja volta pela busca do pedido.
      if (name.length < 2) return;

      const created = await this.prisma.customer.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          name,
          phone: (input.phone ?? '').trim().slice(0, 30),
          status: CustomerStatus.ACTIVE,
          ...(address
            ? {
                preferences: {
                  lastDelivery: address,
                },
              }
            : {}),
        },
        select: { id: true },
      });
      await this.audit.create({
        tenantId: user.tenantId,
        branchId,
        userId: user.sub,
        action: 'customer.created',
        entity: 'Customer',
        entityId: created.id,
        metadata: { source: 'order', orderId: input.orderId },
      });
      this.realtime?.emitToBranch(user.tenantId, branchId, 'customer.created', {
        customerId: created.id,
      });
    } catch (error) {
      this.logger.warn(
        `Cliente do pedido ${input.orderId} nao foi salvo (${
          error instanceof Error ? error.name : 'erro'
        }).`,
      );
    }
  }

  async suggest(
    user: JwtPayload,
    branchId: string,
    search: string | undefined,
  ): Promise<OrderCustomerSuggestion[]> {
    const term = (search ?? '').trim().slice(0, 80);
    if (term.length < 2) return [];
    const digits = phoneDigits(term);
    const byPhone = /^[+\d\s().-]+$/.test(term);
    if (byPhone && digits.length < 4) return [];
    const rows = await this.prisma.customer.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        status: CustomerStatus.ACTIVE,
        ...(byPhone
          ? { searchPhone: { contains: digits } }
          : {
              searchFolded: {
                contains: foldCommercialSearch(term),
                mode: 'insensitive',
              },
            }),
      },
      orderBy: { updatedAt: 'desc' },
      take: SUGGESTION_LIMIT,
      select: { id: true, name: true, phone: true, preferences: true },
    });
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      phone: row.phone,
      lastDelivery: lastDeliveryOf(row.preferences),
    }));
  }
}
