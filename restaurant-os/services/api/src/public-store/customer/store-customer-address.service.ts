import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { DeliveryQuoteService } from '../delivery-quote.service';
import type { ResolvedStore } from '../public-store-resolver.service';
import {
  addressLimitReached,
  addressQuoteInvalid,
} from './store-customer.errors';
import type { AddAddressDto } from './dto/store-customer.dto';

/** Cinco enderecos por conta (plano §3.2). */
export const MAX_SAVED_ADDRESSES = 5;

export type StoreCustomerAddressView = {
  id: string;
  label: string;
  postalCode: string;
  street: string;
  number: string;
  /** MASCARADO na lista (S-08, item 3); inteiro so em `GET /me/addresses/:id`. */
  complement: string | null;
  district: string;
  city: string;
  state: string;
  /** Idem: "portao verde ao lado da farmacia" e a linha que identifica uma casa. */
  reference: string | null;
  precision: string;
};

const ADDRESS_SELECT = {
  id: true,
  label: true,
  postalCode: true,
  street: true,
  number: true,
  complement: true,
  district: true,
  city: true,
  state: true,
  reference: true,
  precision: true,
} as const;

/**
 * Texto livre mascarado: a primeira letra e pontos. O bastante para a pessoa
 * reconhecer qual endereco e ("C••••" = "Casa 2"), e nada que sirva a quem
 * olha por cima do ombro ou recebe a captura de tela. `null` continua `null`.
 */
export function maskFreeText(value: string | null): string | null {
  if (value === null) return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  return `${trimmed.slice(0, 1)}••••`;
}

/**
 * A AGENDA DE ENDERECOS DA CONTA — copiada do token de cotacao, nunca do corpo.
 *
 * S-17: um endereco salvo nasce SO de um `quoteToken` valido desta loja. O
 * servidor confere o HMAC (`DeliveryQuoteService.verifyQuoteToken`) e copia
 * rua, numero, coordenada e precisao do payload assinado. Nenhuma coordenada
 * vem do cliente (ele escolheria a taxa de entrega) e nenhum geocoder e
 * chamado ao salvar (cada chamada e paga e fora da cota de `/quote`). O
 * checkout continua cotando por endereco selecionado — a taxa nunca fica
 * velha.
 *
 * Modelo `tenant`-class: a agenda e da PESSOA, que pede em qualquer filial da
 * rede. Toda consulta leva `tenantId` + `accountId` literais (allowlist D24).
 */
@Injectable()
export class StoreCustomerAddressService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly quotes: DeliveryQuoteService,
  ) {}

  async list(
    input: { tenantId: string; accountId: string },
    options: { unmask?: boolean } = {},
  ): Promise<StoreCustomerAddressView[]> {
    const rows = await this.prisma.storeCustomerAddress.findMany({
      where: { tenantId: input.tenantId, accountId: input.accountId },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      take: MAX_SAVED_ADDRESSES,
      select: ADDRESS_SELECT,
    });
    return rows.map((row) =>
      options.unmask
        ? row
        : {
            ...row,
            complement: maskFreeText(row.complement),
            reference: maskFreeText(row.reference),
          },
    );
  }

  /** O "mostrar": UM endereco, inteiro, para a MESMA sessao. */
  async get(input: {
    tenantId: string;
    accountId: string;
    addressId: string;
  }): Promise<StoreCustomerAddressView | null> {
    return this.prisma.storeCustomerAddress.findFirst({
      where: {
        tenantId: input.tenantId,
        accountId: input.accountId,
        id: input.addressId,
      },
      select: ADDRESS_SELECT,
    });
  }

  async add(input: {
    store: ResolvedStore;
    accountId: string;
    dto: AddAddressDto;
    addressId?: string;
  }): Promise<void> {
    const payload = this.quotes.verifyQuoteToken(
      input.dto.quoteToken,
      input.store,
    );
    // Token invalido, de outra loja, vencido, de RETIRADA ou sem coordenada:
    // uma recusa so. Distinguir ajudaria quem esta forjando, e nao quem esta
    // salvando — para este, a saida e sempre "confirme o endereco de novo".
    if (
      !payload ||
      payload.accountId !== input.accountId ||
      payload.fulfillment === 'PICKUP' ||
      payload.latitude === null ||
      payload.longitude === null ||
      !Number.isFinite(payload.latitude) ||
      !Number.isFinite(payload.longitude) ||
      !payload.precisionSource ||
      !payload.address
    ) {
      throw addressQuoteInvalid();
    }
    const address = payload.address;
    const postalCode = address.postalCode.replace(/\D+/g, '');
    const state = address.state.trim().toUpperCase();
    if (!/^\d{8}$/.test(postalCode) || !/^[A-Z]{2}$/.test(state)) {
      throw addressQuoteInvalid();
    }

    const label = input.dto.label.replace(/\s+/g, ' ').trim().slice(0, 24);

    await this.prisma.$transaction(async (tx) => {
      // A cardinalidade e da conta, nao de uma linha de endereco. Serialize
      // count + create inclusive quando a conta ainda nao tem endereco nenhum.
      const lockKey = `store-customer-address:${input.store.tenantId}:${input.accountId}`;
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0)) IS NULL AS "locked"`;
      const count = await tx.storeCustomerAddress.count({
        where: { tenantId: input.store.tenantId, accountId: input.accountId },
      });
      if (!input.addressId && count >= MAX_SAVED_ADDRESSES) {
        throw addressLimitReached(MAX_SAVED_ADDRESSES);
      }
      const data = {
        tenantId: input.store.tenantId,
        accountId: input.accountId,
        label: label.length > 0 ? label : 'Endereco',
        postalCode,
        street: address.street.slice(0, 120),
        number: address.number.slice(0, 12),
        complement: address.complement?.slice(0, 60) ?? null,
        district: address.district.slice(0, 80),
        city: address.city.slice(0, 80),
        state,
        reference: address.reference?.slice(0, 140) ?? null,
        latitude: payload.latitude as number,
        longitude: payload.longitude as number,
        precision: payload.precisionSource as string,
      };
      if (input.addressId) {
        const updated = await tx.storeCustomerAddress.updateMany({
          where: {
            tenantId: input.store.tenantId,
            accountId: input.accountId,
            id: input.addressId,
          },
          data: {
            ...data,
            tenantId: input.store.tenantId,
            accountId: input.accountId,
          },
        });
        if (updated.count !== 1)
          throw new NotFoundException('Endereco nao encontrado.');
        return;
      }
      await tx.storeCustomerAddress.create({
        data: {
          ...data,
          tenantId: input.store.tenantId,
          accountId: input.accountId,
          sortOrder: count,
        },
        select: { id: true },
      });
    });
  }

  /** `DELETE /me/addresses/:id` — dentro da conta; id alheio nao apaga nada. */
  async remove(input: {
    tenantId: string;
    accountId: string;
    addressId: string;
  }): Promise<void> {
    await this.prisma.storeCustomerAddress.deleteMany({
      where: {
        tenantId: input.tenantId,
        accountId: input.accountId,
        id: input.addressId,
      },
    });
  }
}
