import { Injectable, Logger, Optional } from '@nestjs/common';
import type { Namespace } from 'socket.io';
import { PrismaService } from '../database/prisma.service';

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

  constructor(@Optional() private readonly prisma?: PrismaService) {}

  bindNamespace(namespace: Namespace) {
    this.namespace = namespace;
  }

  tenantRoom(tenantId: string) {
    return `tenant:${tenantId}`;
  }

  branchRoom(tenantId: string, branchId: string) {
    return `tenant:${tenantId}:branch:${branchId}`;
  }

  permissionRoom(tenantId: string, branchId: string, permission: string) {
    return `tenant:${tenantId}:branch:${branchId}:permission:${permission}`;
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

  sessionPermissionRoom(
    tenantId: string,
    branchId: string,
    tableSessionId: string,
    permission: string,
  ) {
    return `${this.sessionRoom(tenantId, branchId, tableSessionId)}:permission:${permission}`;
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

    const permissions = this.branchEventPermissions(event);
    const rooms =
      permissions.length > 0
        ? permissions.map((permission) =>
            this.permissionRoom(tenantId, branchId, permission),
          )
        : [this.branchRoom(tenantId, branchId)];

    this.emitToRooms(rooms, event, data, { tenantId, branchId });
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
    tableSessionId: string | null | undefined,
    event: string,
    data: unknown,
  ) {
    if (!branchId || !tableSessionId) return;

    const permissions = this.branchEventPermissions(event);
    const rooms = permissions.map((permission) =>
      this.sessionPermissionRoom(
        tenantId,
        branchId,
        tableSessionId,
        permission,
      ),
    );

    this.emitToRooms(rooms, event, data, { tenantId, branchId });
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

  /**
   * Revoga sockets locais e remotos (quando o adapter Redis está ativo) de um
   * usuário cuja identidade, status, senha, cargo ou permissões mudou.
   */
  disconnectUser(userId: string, reason = 'authorization_changed') {
    if (!this.namespace) return;
    const room = this.userRoom(userId);
    this.namespace.to(room).emit('realtime.error', {
      message: 'Sessão revogada',
      reason,
    });
    this.namespace.in(room).disconnectSockets(true);
  }

  /** Sala global da plataforma; so super-admins entram (ver gateway). */
  platformRoom() {
    return 'platform';
  }

  /**
   * Emite para o console da plataforma (super-admin). Alimenta o stream de
   * atividade, uma batida por requisicao via PlatformActivityInterceptor.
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
    this.emitToRooms([room], event, data, context);
  }

  private emitToRooms(
    rooms: string[],
    event: string,
    data: unknown,
    context: RealtimeContext = {},
    afterCommit = false,
  ) {
    if (!this.namespace) return;
    const targetRooms = [...new Set(rooms)].filter(Boolean);
    if (targetRooms.length === 0) return;
    if (
      !afterCommit &&
      this.prisma?.deferAfterCommitIfActive(() =>
        this.emitToRooms(targetRooms, event, data, context, true),
      )
    ) {
      return;
    }

    this.namespace
      .to(targetRooms)
      .emit(event, this.envelope(event, withoutReceiptEvidence(data), context));

    if (this.loggedEvents.has(event)) {
      const recipients = targetRooms.reduce(
        (total, room) =>
          total + (this.namespace?.adapter.rooms.get(room)?.size ?? 0),
        0,
      );
      this.logger.log(
        `Event emitted event=${event} roomCount=${targetRooms.length} recipients=${recipients} clients=${this.connectedClientsCount()}`,
      );
    }
  }

  private branchEventPermissions(event: string) {
    // Revisoes da Sinapse (ai.*): as rotas que o painel refaz ao recebe-las
    // (/brain/*, /assistant/eval, /assistant/autopilot) exigem report.view;
    // avisar quem nao pode ler seria disparar consultas que voltam 403.
    if (event.startsWith('ai.')) {
      return ['report.view'];
    }
    if (event.startsWith('cash_register.') || event.startsWith('shift.')) {
      return ['cash_register.view'];
    }
    if (event.startsWith('bill.') || event.includes('payment')) {
      return ['bill.view', 'cash_register.view'];
    }
    if (
      event.startsWith('stock.') ||
      event.startsWith('inventory.') ||
      event.startsWith('ingredient.') ||
      event.startsWith('purchase_order.') ||
      event.startsWith('supplier.') ||
      event.startsWith('recipe.')
    ) {
      return ['inventory.view'];
    }
    if (
      event.startsWith('product.') ||
      event.startsWith('category.') ||
      event.startsWith('modifier.') ||
      event === 'menu.updated'
    ) {
      return ['product.view'];
    }
    if (event.startsWith('customer.')) {
      return ['customer.view'];
    }
    // A posicao REAL do entregador, vinda do portal dele. E dado pessoal de
    // um trabalhador: vai so para quem pode ver o mapa de entregas, nunca
    // para a sala da filial inteira.
    if (event === 'courier.position') {
      return ['delivery.view'];
    }
    if (event.startsWith('reservation.')) {
      return ['reservation.manage'];
    }
    if (event.startsWith('waitlist.')) {
      return ['waitlist.manage'];
    }
    if (event.startsWith('operational_alert.')) {
      return ['alert.view'];
    }
    if (event.startsWith('user.')) {
      return ['user.view'];
    }
    if (event.startsWith('role.')) {
      return ['role.view'];
    }
    if (event.startsWith('settings.')) {
      return ['settings.view'];
    }
    if (event.startsWith('table.') || event.startsWith('table_session.')) {
      return ['table.view'];
    }
    // Antes da regra de `order.`, que nao casa com o prefixo composto. Sem esta
    // entrada o evento cairia no retorno vazio e seria emitido para a sala da
    // FILIAL INTEIRA — todo mundo conectado veria os totais dos pedidos do link,
    // inclusive quem nao tem permissao para ver pedido.
    if (event.startsWith('public_order.')) {
      return ['order.view'];
    }
    if (event.startsWith('order.')) {
      return ['order.view'];
    }
    /*
     * ENTREGA E ENTREGADOR — a familia que faltava no mapa.
     *
     * `delivery.*` e `courier.*` caiam no retorno vazio abaixo e iam para a
     * sala da FILIAL INTEIRA: todo mundo conectado recebia, inclusive quem nao
     * tem `delivery.view`. Passou despercebido porque ate hoje os unicos
     * emissores eram do canal do parceiro; com as transicoes proprias emitindo
     * (`assign`, `dispatch`, `settle`, `confirmReturn`), a frequencia sobe e o
     * vazamento fica constante.
     *
     * `courier.*` importa tanto quanto: nome, telefone e placa do entregador
     * sao dado pessoal de um trabalhador, e nao um detalhe operacional que todo
     * cliente de socket da filial precise ver.
     */
    if (event.startsWith('delivery.') || event.startsWith('courier.')) {
      return ['delivery.view'];
    }
    return [];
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

/**
 * Bill events reach cash-register/table rooms as well as bill.view. Receipt
 * evidence is returned only by authorized REST reads, never by those shared
 * rooms. Traverse envelope relations only (not order items/products), and keep
 * untouched branches by reference so hot kitchen/map events do not get cloned.
 */
function withoutReceiptEvidence(value: unknown): unknown {
  if (Array.isArray(value)) {
    let changed = false;
    const filtered = value.map((child: unknown) => {
      const next = withoutReceiptEvidence(child);
      changed ||= next !== child;
      return next;
    });
    return changed ? filtered : value;
  }
  if (!value || typeof value !== 'object' || value instanceof Date)
    return value;
  const source = value as Record<string, unknown>;
  let filtered: Record<string, unknown> | undefined;
  if (Object.hasOwn(source, 'receiptDeclarations')) {
    filtered = { ...source };
    delete filtered.receiptDeclarations;
  }
  for (const key of [
    'bill',
    'bills',
    'session',
    'sessions',
    'order',
    'orders',
    'table',
    'tables',
    'currentSession',
  ]) {
    if (!Object.hasOwn(source, key)) continue;
    const next = withoutReceiptEvidence(source[key]);
    if (next !== source[key]) {
      filtered ??= { ...source };
      filtered[key] = next;
    }
  }
  return filtered ?? value;
}
