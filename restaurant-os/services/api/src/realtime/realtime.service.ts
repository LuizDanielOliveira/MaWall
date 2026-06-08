import { Injectable } from '@nestjs/common';
import type { Server } from 'socket.io';

@Injectable()
export class RealtimeService {
  private server: Server | null = null;

  bindServer(server: Server) {
    this.server = server;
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
    if (!this.server) return;

    this.server.to(this.tenantRoom(tenantId)).emit(
      event,
      this.envelope(event, data),
    );
  }

  emitToBranch(
    tenantId: string,
    branchId: string | null | undefined,
    event: string,
    data: unknown,
  ) {
    if (!this.server || !branchId) return;

    this.server.to(this.branchRoom(tenantId, branchId)).emit(
      event,
      this.envelope(event, data),
    );
  }

  emitToTable(
    tenantId: string,
    branchId: string | null | undefined,
    tableId: string,
    event: string,
    data: unknown,
  ) {
    if (!this.server || !branchId) return;

    this.server.to(this.tableRoom(tenantId, branchId, tableId)).emit(
      event,
      this.envelope(event, data),
    );
  }

  emitToSession(
    tenantId: string,
    branchId: string | null | undefined,
    tableSessionId: string,
    event: string,
    data: unknown,
  ) {
    if (!this.server || !branchId) return;

    this.server.to(this.sessionRoom(tenantId, branchId, tableSessionId)).emit(
      event,
      this.envelope(event, data),
    );
  }

  emitToKitchen(
    tenantId: string,
    branchId: string | null | undefined,
    event: string,
    data: unknown,
  ) {
    if (!this.server || !branchId) return;

    this.server.to(this.kitchenRoom(tenantId, branchId)).emit(
      event,
      this.envelope(event, data),
    );
  }

  emitToBar(
    tenantId: string,
    branchId: string | null | undefined,
    event: string,
    data: unknown,
  ) {
    if (!this.server || !branchId) return;

    this.server.to(this.barRoom(tenantId, branchId)).emit(
      event,
      this.envelope(event, data),
    );
  }

  emitToUser(userId: string, event: string, data: unknown) {
    if (!this.server) return;

    this.server.to(this.userRoom(userId)).emit(
      event,
      this.envelope(event, data),
    );
  }

  private envelope(event: string, data: unknown) {
    return {
      event,
      data: this.safeJson(data),
      emittedAt: new Date().toISOString(),
    };
  }

  private safeJson(value: unknown) {
    if (value === undefined) {
      return null;
    }

    return JSON.parse(JSON.stringify(value));
  }
}