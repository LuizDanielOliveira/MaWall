import { Injectable, Logger } from '@nestjs/common';
import type { Namespace } from 'socket.io';

type RealtimeContext = {
  tenantId?: string;
  branchId?: string;
};

@Injectable()
export class RealtimeService {
  private readonly logger = new Logger(RealtimeService.name);
  private readonly loggedEvents = new Set([
    'order.sent',
    'kitchen.queue_updated',
    'bar.queue_updated',
    'kitchen.ticket.ready',
    'bar.ticket.ready',
  ]);
  private namespace: Namespace | null = null;

  bindNamespace(namespace: Namespace) {
    this.namespace = namespace;
  }

  tenantRoom(tenantId: string) {
    return `tenant:${tenantId}`;
  }

  branchRoom(tenantId: string, branchId: string) {
    return `tenant:${tenantId}:branch:${branchId}`;
  }

  userRoom(userId: string) {
    return `user:${userId}`;
  }

  tableRoom(tenantId: string, branchId: string, tableId: string) {
    return `tenant:${tenantId}:branch:${branchId}:table:${tableId}`;
  }

  sessionRoom(tenantId: string, branchId: string, tableSessionId: string) {
    return `tenant:${tenantId}:branch:${branchId}:session:${tableSessionId}`;
  }

  kitchenRoom(tenantId: string, branchId: string) {
    return `tenant:${tenantId}:branch:${branchId}:kitchen`;
  }

  barRoom(tenantId: string, branchId: string) {
    return `tenant:${tenantId}:branch:${branchId}:bar`;
  }

  emitToTenant(tenantId: string, event: string, data: unknown) {
    this.emitToRoom(this.tenantRoom(tenantId), event, data, { tenantId });
  }

  emitToBranch(
    tenantId: string,
    branchId: string | null | undefined,
    event: string,
    data: unknown,
  ) {
    if (!branchId) return;

    this.emitToRoom(this.branchRoom(tenantId, branchId), event, data, {
      tenantId,
      branchId,
    });
  }

  emitToTable(
    tenantId: string,
    branchId: string | null | undefined,
    tableId: string,
    event: string,
    data: unknown,
  ) {
    if (!branchId) return;

    this.emitToRoom(this.tableRoom(tenantId, branchId, tableId), event, data, {
      tenantId,
      branchId,
    });
  }

  emitToSession(
    tenantId: string,
    branchId: string | null | undefined,
    tableSessionId: string,
    event: string,
    data: unknown,
  ) {
    if (!branchId) return;

    this.emitToRoom(
      this.sessionRoom(tenantId, branchId, tableSessionId),
      event,
      data,
      { tenantId, branchId },
    );
  }

  emitToKitchen(
    tenantId: string,
    branchId: string | null | undefined,
    event: string,
    data: unknown,
  ) {
    if (!branchId) return;

    this.emitToRoom(this.kitchenRoom(tenantId, branchId), event, data, {
      tenantId,
      branchId,
    });
  }

  emitToBar(
    tenantId: string,
    branchId: string | null | undefined,
    event: string,
    data: unknown,
  ) {
    if (!branchId) return;

    this.emitToRoom(this.barRoom(tenantId, branchId), event, data, {
      tenantId,
      branchId,
    });
  }

  emitToUser(userId: string, event: string, data: unknown) {
    this.emitToRoom(this.userRoom(userId), event, data);
  }

  /** Sala global da plataforma — só super-admins entram (ver gateway). */
  platformRoom() {
    return 'platform';
  }

  /**
   * Emite para o console da plataforma (super-admin). Alimenta o "stream de
   * rede neural" — uma batida por requisição via PlatformActivityInterceptor.
   */
  emitToPlatform(event: string, data: unknown) {
    this.emitToRoom(this.platformRoom(), event, data);
  }

  private emitToRoom(
    room: string,
    event: string,
    data: unknown,
    context: RealtimeContext = {},
  ) {
    if (!this.namespace) return;

    this.namespace.to(room).emit(event, this.envelope(event, data, context));

    if (this.loggedEvents.has(event)) {
      const recipients = this.namespace.adapter.rooms.get(room)?.size ?? 0;
      this.logger.log(
        `Event emitted event=${event} room=${room} recipients=${recipients} clients=${this.connectedClientsCount()}`,
      );
    }
  }

  private connectedClientsCount() {
    return this.namespace?.server?.engine?.clientsCount ?? 0;
  }

  private envelope(event: string, data: unknown, context: RealtimeContext) {
    return {
      event,
      ...context,
      data: this.safeJson(data),
      emittedAt: new Date().toISOString(),
    };
  }

  private safeJson(value: unknown): unknown {
    if (value === undefined) {
      return null;
    }

    const serialized = JSON.stringify(value);
    return serialized === undefined
      ? null
      : (JSON.parse(serialized) as unknown);
  }
}
