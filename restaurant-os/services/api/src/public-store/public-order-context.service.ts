import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, TableSessionStatus } from '@prisma/client';
import { resolveReleaseCapabilitiesFrom } from '../config/release-capabilities';
import { PrismaService } from '../database/prisma.service';
import { IdempotencyService } from '../domain-events/idempotency.service';
import {
  StoreCustomerSessionResolver,
  type CustomerAccountBinding,
} from './customer/store-customer.guard';
import {
  customerLoginUnavailable,
  sessionInvalid,
} from './customer/store-customer.errors';
import type { CreatePublicOrderDto } from './dto/create-public-order.dto';
import { hashTableToken, TABLE_TOKEN_SHAPE } from './public-branches.service';
import {
  customerContextRefOf,
  type PublicOrderContextInput,
  tableBindingOf,
} from './public-order-context';
import type { ResolvedStore } from './public-store-resolver.service';
import { tableNotFound } from './public-store-error-copy';
import { derivedTrackingTokenForHash } from './public-order.service';
import { publicStoreTokenKeyring } from './public-store-token-keyring';

type ContextTicket = {
  id: string;
  storeCustomerAccountId: string | null;
  tableId: string | null;
  tableSessionId: string | null;
  tableQrTokenHash: string | null;
};
export type AdmittedCustomerContext = CustomerAccountBinding | null;
export type ReceiptQuery = PublicOrderContextInput & {
  clientRequestId: string;
  tableToken?: string;
};

/** Autoridade de contexto; nenhum provider, politica ou efeito financeiro. */
@Injectable()
export class PublicOrderContextService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly sessions: StoreCustomerSessionResolver,
    @Optional() private readonly idempotency?: IdempotencyService,
  ) {}

  async customer(
    store: ResolvedStore,
    input: PublicOrderContextInput,
    authorization: unknown,
    touchSession = false,
  ): Promise<AdmittedCustomerContext> {
    if (input.customerContextRef === undefined) {
      if (authorization !== undefined && authorization !== '')
        throw contextRequired();
      return null;
    }
    const binding = await this.sessions.resolve(
      store,
      authorization,
      undefined,
      touchSession,
    );
    if (
      !binding ||
      input.customerContextRef !== customerContextRefOf(binding.accountId)
    ) {
      throw sessionInvalid();
    }
    return binding;
  }

  async authorizePlacement(
    store: ResolvedStore,
    dto: CreatePublicOrderDto,
    authorization: unknown,
  ): Promise<AdmittedCustomerContext> {
    const customer = await this.customer(store, dto, authorization, true);
    const ticket = await this.contextTicket(store, dto.clientRequestId);
    if (ticket) {
      this.assertTicketCustomer(ticket, customer);
      if (ticket.tableId) await this.authorizeTableReceipt(store, dto, ticket);
      else if (dto.tableContextRef !== undefined) throw contextRequired();
    } else if (dto.fulfillment === 'TABLE') {
      await this.authorizeCurrentTable(store, dto);
    } else if (dto.tableContextRef !== undefined) {
      throw contextRequired();
    }
    return customer;
  }

  /** Execute-only: chamada DENTRO do handler transacional do kernel. */
  async assertCustomerExecution(
    store: ResolvedStore,
    input: PublicOrderContextInput,
    admitted: AdmittedCustomerContext,
    authorization: unknown,
  ) {
    if (input.customerContextRef === undefined) return;
    if (!admitted) throw sessionInvalid();
    const release = resolveReleaseCapabilitiesFrom((key) =>
      this.config.get(key),
    );
    if (
      !release.PUBLIC_CUSTOMER_LOGIN &&
      !release.PUBLIC_CUSTOMER_PASSWORD_LOGIN
    )
      throw customerLoginUnavailable();
    await this.prisma.$transaction(async (tx) => {
      // A eliminacao/rotacao atualiza Account antes de Session. A mesma ordem
      // evita Session SHARE -> FK Account contra Account UPDATE -> Session.
      const lockedAccount = await tx.$queryRaw<
        Array<{ id: string }>
      >(Prisma.sql`
        SELECT "id" FROM "StoreCustomerAccount"
        WHERE "tenantId" = ${store.tenantId} AND "id" = ${admitted.accountId}
          AND "erasedAt" IS NULL
        FOR SHARE
      `);
      if (lockedAccount.length !== 1) throw sessionInvalid();
      // Logout UPDATE espera esta SHARE. Quem revogou antes da trava vence;
      // request admitido antes pode concluir, sem cancelamento retroativo.
      const locked = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT "id" FROM "StoreCustomerSession"
        WHERE "tenantId" = ${store.tenantId} AND "id" = ${admitted.sessionId}
        FOR SHARE
      `);
      if (locked.length !== 1) throw sessionInvalid();
      const current = await this.prisma.runWithTransaction(
        tx,
        () => this.sessions.resolve(store, authorization, undefined, false),
        [],
      );
      if (
        !current ||
        current.accountId !== admitted.accountId ||
        current.sessionId !== admitted.sessionId ||
        input.customerContextRef !== customerContextRefOf(current.accountId)
      ) {
        throw sessionInvalid();
      }
      const account = await tx.storeCustomerAccount.findFirst({
        where: {
          tenantId: store.tenantId,
          id: admitted.accountId,
          erasedAt: null,
        },
        select: { id: true },
      });
      if (!account) throw sessionInvalid();
      const settings = await tx.branchSettings.findFirst({
        where: { tenantId: store.tenantId, branchId: store.branchId },
        select: { publicCustomerLoginEnabled: true },
      });
      if (!settings?.publicCustomerLoginEnabled)
        throw customerLoginUnavailable();
    });
  }

  async quoteCustomer(
    store: ResolvedStore,
    input: PublicOrderContextInput,
    authorization: unknown,
  ) {
    const binding = await this.customer(store, input, authorization, true);
    if (binding) {
      const release = resolveReleaseCapabilitiesFrom((key) =>
        this.config.get(key),
      );
      if (
        !release.PUBLIC_CUSTOMER_LOGIN &&
        !release.PUBLIC_CUSTOMER_PASSWORD_LOGIN
      )
        throw customerLoginUnavailable();
      const settings = await this.prisma.branchSettings.findFirst({
        where: { tenantId: store.tenantId, branchId: store.branchId },
        select: { publicCustomerLoginEnabled: true },
      });
      if (!settings?.publicCustomerLoginEnabled)
        throw customerLoginUnavailable();
    }
    return binding?.accountId ?? null;
  }

  /** Read/replay-only. Nem create nem fases Cartao/Pix sao alcancaveis daqui. */
  async receipt(
    store: ResolvedStore,
    input: ReceiptQuery,
    authorization: unknown,
  ) {
    const customer = await this.customer(store, input, authorization);
    if (!customer && !input.tableContextRef) throw sessionInvalid();
    const ticket = await this.contextTicket(store, input.clientRequestId);
    if (ticket) {
      this.assertTicketCustomer(ticket, customer);
      if (ticket.tableId)
        await this.authorizeTableReceipt(store, input, ticket);
      else if (input.tableContextRef !== undefined) throw contextRequired();
    } else if (input.tableContextRef) {
      await this.authorizeCurrentTable(store, input);
    }
    // Toda autoridade vem ANTES da inspecao de estado do comando.
    if (!this.idempotency)
      throw new ServiceUnavailableException({
        message: 'Recuperacao indisponivel. Conserve o pedido original.',
      });
    const state = await this.idempotency.inspectTransactionalPresence({
      tenantId: store.tenantId,
      branchId: store.branchId,
      scope: 'public-order.create',
      key: input.clientRequestId,
    });
    if (state !== 'COMPLETED') return { state };
    if (!ticket) return { state: 'IN_PROGRESS' as const };
    const result = await this.prisma.publicOrderTicket.findFirst({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        id: ticket.id,
      },
      select: {
        id: true,
        trackingTokenHash: true,
        status: true,
        totalCents: true,
        scheduledFor: true,
      },
    });
    if (!result) throw new NotFoundException('Pedido nao encontrado');
    const derived = derivedTrackingTokenForHash(
      result.id,
      result.trackingTokenHash,
      publicStoreTokenKeyring(this.config).verification,
    );
    if (!derived)
      throw new ServiceUnavailableException({
        message: 'Recibo indisponivel. Conserve o pedido original.',
      });
    return {
      state: 'COMPLETED' as const,
      receipt: {
        trackingToken: derived.token,
        status: result.status,
        totalCents: result.totalCents,
        ...(result.scheduledFor
          ? { scheduledFor: result.scheduledFor.toISOString() }
          : {}),
      },
    };
  }

  private contextTicket(
    store: ResolvedStore,
    clientRequestId: string,
  ): Promise<ContextTicket | null> {
    return this.prisma.publicOrderTicket.findFirst({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        clientRequestId,
      },
      select: {
        id: true,
        storeCustomerAccountId: true,
        tableId: true,
        tableSessionId: true,
        tableQrTokenHash: true,
      },
    });
  }

  private assertTicketCustomer(
    ticket: ContextTicket,
    customer: AdmittedCustomerContext,
  ) {
    if (ticket.storeCustomerAccountId !== (customer?.accountId ?? null))
      throw sessionInvalid();
  }

  private async authorizeCurrentTable(
    store: ResolvedStore,
    input: PublicOrderContextInput & { tableToken?: string },
  ) {
    const binding = tableBindingOf(input.tableContextRef);
    const token = input.tableToken ?? '';
    if (!binding || !TABLE_TOKEN_SHAPE.test(token)) throw tableNotFound();
    const qr = await this.prisma.tableQrToken.findFirst({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        tableId: binding.tableId,
        tokenHash: hashTableToken(token),
        active: true,
      },
      select: { id: true },
    });
    if (!qr) throw tableNotFound();
    const session = await this.prisma.tableSession.findFirst({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        id: binding.sessionId,
        tableId: binding.tableId,
        status: TableSessionStatus.OPEN,
      },
      select: { id: true },
    });
    if (!session) throw tableNotFound();
  }

  private async authorizeTableReceipt(
    store: ResolvedStore,
    input: PublicOrderContextInput & { tableToken?: string },
    ticket: ContextTicket,
  ) {
    const binding = tableBindingOf(input.tableContextRef);
    const token = input.tableToken ?? '';
    if (
      !binding ||
      !TABLE_TOKEN_SHAPE.test(token) ||
      binding.tableId !== ticket.tableId ||
      binding.sessionId !== ticket.tableSessionId
    ) {
      throw tableNotFound();
    }
    // Prova original permite SO este recibo, mesmo com QR/atendimento revogado.
    if (hashTableToken(token) === ticket.tableQrTokenHash) return;
    // QR novo nao herda atendimento antigo: ainda exige o MESMO id persistido
    // aberto. Mesa fechada/reaberta ou outra mesa nunca concede esse recibo.
    await this.authorizeCurrentTable(store, input);
  }
}

function contextRequired() {
  return new BadRequestException({
    code: 'PUBLIC_ORDER_CONTEXT_REQUIRED',
    message:
      'O contexto deste pedido nao pode ser substituido por outro cliente ou atendimento.',
  });
}
