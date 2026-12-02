import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  AlertSeverity,
  AlertStatus,
  KitchenTicketStatus,
  type OperationalAlert as OperationalAlertRecord,
  PaymentChargeStatus,
  Prisma,
  ReservationStatus,
  TableSessionStatus,
  TableStatus,
  UserStatus,
  WaitlistStatus,
} from '@prisma/client';
import { localDateKey } from '@restaurant-os/money-core';
import type { JwtPayload } from '../auth/auth.types';
import { AlertDeliveryService } from './alert-delivery.service';
import type { AssignAlertDto } from './dto/assign-alert.dto';
import type { NoteAlertDto } from './dto/note-alert.dto';
import type { SnoozeAlertDto } from './dto/snooze-alert.dto';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from '../settings/settings.service';
import {
  ALERT_MODULE_PERMISSIONS,
  CHANNEL_ORDER_HELD,
  CHANNEL_ORDER_NO_KITCHEN,
  CHANNEL_POLLING_FAILING,
  CHANNEL_POLLING_SILENT,
  DELIVERY_PHYSICAL_EFFECT_PENDING,
  MODULES,
  PARTNER_STORE_CLOSED,
  ORDER_READY_OVERDUE,
  PAYMENT_CHARGE_DISPUTED,
  PAYMENT_REFUND_DEAD_LETTER,
  PRINT_FEED_UNATTENDED,
  SEVERITY_ORDER,
  moduleOfType,
  readyOverdueVerdict,
  type AlertModule,
} from './alert.constants';
import { readyOverdueTarget } from './ready-overdue-alert';
import { readyClockConfigOf } from '../kitchen/ready-clock';
import { PrintFeedWatchService } from '../edge-print/print-feed-watch.service';
import { findPendingPhysicalEffects } from '../delivery/physical-completion-selector';

export type AlertInput = {
  tenantId: string;
  branchId: string;
  type: string;
  severity: AlertSeverity;
  title: string;
  message: string;
  entity?: string | null;
  entityId?: string | null;
  metadata?: Record<string, unknown>;
};

export type AlertTarget = {
  section:
    | 'floor'
    | 'kitchen'
    | 'bar'
    | 'billing'
    | 'cash'
    | 'inventory'
    | 'reservations'
    | 'integrations'
    | 'alerts'
    /** O Cardapio: ligar a praca de um pedido que ficou sem comanda. */
    | 'menu'
    /**
     * A Tela de Tudo (pronto pelo tempo, 15/11/2026): confirmar o pronto do
     * pedido que passou do prazo. So para pedido das ultimas 24 h, a janela
     * que a Tela de Tudo enxerga; o mais velho vai para a cozinha.
     */
    | 'tudo'
    /** A Central de entregas (Entregas V3 4.8): a ocorrencia da entrega. */
    | 'delivery';
  entity: string | null;
  entityId: string | null;
  label: string;
  date?: string;
  /**
   * O ENDERECO do destino, quando ele e mais que a secao: a ocorrencia da
   * entrega abre em `/app/delivery?run=<corrida>&incident=<ocorrencia>`
   * (Entregas V3 4.8, §2.6 do projeto do inc. 4). So ids.
   */
  href?: string;
};

export type AlertView = OperationalAlertRecord & {
  module: AlertModule;
  target: AlertTarget;
};

export type AlertContext = {
  alert: AlertView;
  conditionActive: boolean;
  target: AlertTarget;
  message: string;
  details: Record<string, unknown>;
};

const ACTIVE: AlertStatus[] = [AlertStatus.OPEN, AlertStatus.ACKNOWLEDGED];
type OperationalAlertsDb = PrismaService | Prisma.TransactionClient;

@Injectable()
export class OperationalAlertsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogService: AuditLogService,
    private readonly realtimeService: RealtimeService,
    private readonly settingsService: SettingsService,
    /**
     * OPCIONAL de proposito. Dezenas de specs constroem este servico com quatro
     * argumentos; exigir o quinto quebraria todas elas e, pior, o conserto
     * seria mecanico — cada spec ganharia um dublê vazio, e um dublê vazio em
     * massa e como nao ter o campo. Ausente, `interromperQuemPrecisaSaber`
     * simplesmente nao avisa ninguem, que e o comportamento correto para um
     * teste que nao esta olhando para entrega.
     */
    private readonly alertDelivery?: AlertDeliveryService,
    /**
     * OPCIONAL pelo mesmo motivo do de cima. Ausente, o contexto do alerta de
     * impressao desassistida cai no padrao ("condicao ainda ativa"), que e a
     * leitura conservadora certa para quem nao consegue perguntar.
     */
    @Optional()
    private readonly printFeedWatch?: PrintFeedWatchService,
  ) {}

  /** Cria, ou atualiza se já existe um alerta ativo igual (anti-duplicidade). */
  async createOrUpdate(
    input: AlertInput,
    db: OperationalAlertsDb = this.prisma,
    publishRealtime = true,
  ) {
    const where: Prisma.OperationalAlertWhereInput = {
      tenantId: input.tenantId,
      branchId: input.branchId,
      type: input.type,
      entity: input.entity ?? null,
      entityId: input.entityId ?? null,
      status: { in: ACTIVE },
    };
    const metadata = {
      ...(input.metadata ?? {}),
      module: moduleOfType(input.type),
    };

    // O indice parcial de alertas ativos decide a corrida entre replicas. A
    // perdedora rele o vencedor P2002 e segue pelo mesmo caminho de update.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const existing = await db.operationalAlert.findFirst({ where });
      if (existing) {
        return this.refreshExisting(
          db,
          existing,
          input,
          metadata,
          publishRealtime,
        );
      }

      try {
        const created = await db.operationalAlert.create({
          data: {
            tenantId: input.tenantId,
            branchId: input.branchId,
            type: input.type,
            severity: input.severity,
            status: AlertStatus.OPEN,
            title: input.title,
            message: input.message,
            entity: input.entity ?? null,
            entityId: input.entityId ?? null,
            metadata: this.toJson(metadata),
          },
        });
        if (publishRealtime) {
          this.emit(
            input.tenantId,
            input.branchId,
            'operational_alert.created',
            {
              alertId: created.id,
              severity: created.severity,
              type: created.type,
            },
          );
          this.interromperQuemPrecisaSaber(created);
        }
        return created;
      } catch (error) {
        if (!isPrismaUniqueViolation(error) || db !== this.prisma) throw error;
      }
    }
    throw new Error('Operational alert uniqueness race did not converge');
  }

  private async refreshExisting(
    db: OperationalAlertsDb,
    existing: OperationalAlertRecord,
    input: AlertInput,
    metadata: Record<string, unknown>,
    publishRealtime: boolean,
  ) {
    if (
      existing.severity === input.severity &&
      existing.message === input.message
    ) {
      return existing;
    }
    // Escalada = nova severidade mais crítica (ordem menor) que a atual. Ao
    // piorar, o adiamento perde a validade e o alerta volta a exigir atenção.
    const escalated =
      SEVERITY_ORDER[input.severity] < SEVERITY_ORDER[existing.severity];
    const updated = await db.operationalAlert.update({
      where: { id: existing.id },
      data: {
        severity: input.severity,
        title: input.title,
        message: input.message,
        metadata: this.toJson(metadata),
        ...(escalated ? { snoozedUntil: null, snoozedBy: null } : {}),
      },
    });
    if (publishRealtime) {
      this.emit(input.tenantId, input.branchId, 'operational_alert.updated', {
        alertId: updated.id,
      });
      this.interromperQuemPrecisaSaber(updated);
    }
    return updated;
  }

  publishUpsert(input: AlertInput, alert: OperationalAlertRecord): void {
    this.emit(input.tenantId, input.branchId, 'operational_alert.updated', {
      alertId: alert.id,
      severity: alert.severity,
      type: alert.type,
    });
    this.interromperQuemPrecisaSaber(alert);
  }

  /**
   * Depois do commit, quando so o ALVO do aviso mudou (o metadado), sem
   * gravidade nem texto novos: a Central rele, e ninguem e interrompido por
   * push. E o caso da comanda de substituicao no aviso do pronto vencido.
   */
  publishRetarget(
    tenantId: string,
    branchId: string,
    alert: Pick<OperationalAlertRecord, 'id' | 'severity' | 'type'>,
  ): void {
    this.emit(tenantId, branchId, 'operational_alert.updated', {
      alertId: alert.id,
      severity: alert.severity,
      type: alert.type,
    });
  }

  /**
   * Avisa um HUMANO fora da tela — se a politica da filial mandar.
   *
   * MORA AQUI, e nao em cada motor que cria alerta, porque este e o unico ponto
   * por onde os quatro criadores passam (caixa, IA, prazos e o motor de
   * varredura). Espalhar a chamada faria um deles nascer mudo no dia em que um
   * quinto aparecesse.
   *
   * DEPOIS DO COMMIT, SEMPRE. Os chamadores que escrevem dentro de transacao
   * passam `publishRealtime = false` e chamam `publishUpsert` depois que ela
   * fecha; os que escrevem direto ja estao fora. Mandar pacote pela rede com
   * transacao aberta prenderia a linha do alerta esperando a internet.
   *
   * SEM `await` DE PROPOSITO: entrega e efeito de borda. Se o servico de push
   * estiver fora do ar, o alerta ainda precisa ser criado, aparecer na tela e
   * tocar o som. O `catch` existe porque promessa solta que rejeita derruba o
   * processo no Node.
   */
  private interromperQuemPrecisaSaber(alerta: OperationalAlertRecord): void {
    if (!this.alertDelivery) return;
    void this.alertDelivery
      .entregar({
        id: alerta.id,
        tenantId: alerta.tenantId,
        branchId: alerta.branchId,
        severity: alerta.severity,
        title: alerta.title,
        message: alerta.message,
      })
      .catch(() => undefined);
  }

  publishResolvedStale(
    tenantId: string,
    branchId: string,
    types: string[],
  ): void {
    this.emit(tenantId, branchId, 'operational_alert.resolved', { types });
  }

  /** Resolve automaticamente alertas ativos cuja condição não vale mais. */
  async resolveByReference(
    tenantId: string,
    branchId: string,
    types: string[],
    entity: string,
    entityId: string,
    db: OperationalAlertsDb = this.prisma,
    publishRealtime = true,
  ) {
    const result = await db.operationalAlert.updateMany({
      where: {
        tenantId,
        branchId,
        type: { in: types },
        entity,
        entityId,
        status: { in: ACTIVE },
      },
      data: {
        status: AlertStatus.RESOLVED,
        resolvedAt: new Date(),
        autoResolved: true,
        resolvedReason: 'A condição deixou de existir.',
      },
    });
    if (result.count > 0 && publishRealtime) {
      this.emit(tenantId, branchId, 'operational_alert.resolved', {
        entity,
        entityId,
      });
    }
    return result.count;
  }

  /**
   * Resolve os alertas ativos de EXATAMENTE estas entidades — e de nenhuma
   * outra. E o contrario de `resolveStale` (que fecha tudo o que NAO esta na
   * lista): serve a quem so pode afirmar que a condicao sumiu para o que ele
   * mesmo reconferiu, como a varredura da pendencia fisica, que le os abertos
   * com teto e convive com o nucleo abrindo alertas no meio dela.
   */
  async resolveByReferences(
    tenantId: string,
    branchId: string,
    types: string[],
    entity: string,
    entityIds: readonly string[],
    db: OperationalAlertsDb = this.prisma,
    publishRealtime = true,
  ) {
    if (entityIds.length === 0) return 0;
    const result = await db.operationalAlert.updateMany({
      where: {
        tenantId,
        branchId,
        type: { in: types },
        entity,
        entityId: { in: [...entityIds] },
        status: { in: ACTIVE },
      },
      data: {
        status: AlertStatus.RESOLVED,
        resolvedAt: new Date(),
        autoResolved: true,
        resolvedReason: 'A condição deixou de existir.',
      },
    });
    if (result.count > 0 && publishRealtime) {
      this.emit(tenantId, branchId, 'operational_alert.resolved', { types });
    }
    return result.count;
  }

  /**
   * Resolve EXATAMENTE estes avisos, pelo id, e so os que ainda estao ativos
   * nesta conta e filial (pronto pelo tempo, 15/11/2026).
   *
   * Para quem releu cada aviso pelo que ele aponta e concluiu que a condicao
   * sumiu: o vigia do pronto vencido le os avisos abertos da frota, rele o
   * pedido de cada um e fecha so os que conferiu. Nunca fecha por ausencia
   * numa lista (o contrario de `resolveStale`): com o teto da eleicao
   * atingido, "nao apareceu" nao prova nada.
   */
  async resolveByIds(
    tenantId: string,
    branchId: string,
    ids: readonly string[],
    db: OperationalAlertsDb = this.prisma,
    publishRealtime = true,
  ): Promise<number> {
    if (ids.length === 0) return 0;
    const result = await db.operationalAlert.updateMany({
      where: {
        id: { in: [...new Set(ids)] },
        tenantId,
        branchId,
        status: { in: ACTIVE },
      },
      data: {
        status: AlertStatus.RESOLVED,
        resolvedAt: new Date(),
        autoResolved: true,
        resolvedReason: 'A condição deixou de existir.',
      },
    });
    if (result.count > 0 && publishRealtime) {
      this.emit(tenantId, branchId, 'operational_alert.resolved', {
        alertIds: [...new Set(ids)],
      });
    }
    return result.count;
  }

  /** Resolve alertas de um tipo cujo entityId não está mais na lista de ativos. */
  async resolveStale(
    tenantId: string,
    branchId: string,
    types: string[],
    activeEntityIds: string[],
    db: OperationalAlertsDb = this.prisma,
    publishRealtime = true,
  ) {
    const result = await db.operationalAlert.updateMany({
      where: {
        tenantId,
        branchId,
        type: { in: types },
        status: { in: ACTIVE },
        entityId: {
          notIn: activeEntityIds.length ? activeEntityIds : ['__none__'],
        },
      },
      data: {
        status: AlertStatus.RESOLVED,
        resolvedAt: new Date(),
        autoResolved: true,
        resolvedReason: 'A condição deixou de existir.',
      },
    });
    if (result.count > 0 && publishRealtime) {
      this.emit(tenantId, branchId, 'operational_alert.resolved', { types });
    }
    return result.count;
  }

  async list(
    user: JwtPayload,
    query: {
      status?: AlertStatus;
      severity?: AlertSeverity;
      module?: AlertModule;
    },
  ) {
    const branchId = this.getBranchId(user);
    const allowed = this.allowedModules(
      await this.userPermissions(user.tenantId, user.sub),
    );

    const alerts = await this.prisma.operationalAlert.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        ...(query.status
          ? { status: query.status }
          : { status: { in: ACTIVE } }),
        ...(query.severity ? { severity: query.severity } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });

    return alerts
      .map((alert) => this.serialize(alert))
      .filter((alert) => allowed.has(alert.module))
      .filter((alert) => !query.module || alert.module === query.module)
      .sort(
        (a, b) =>
          SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
          b.createdAt.getTime() - a.createdAt.getTime(),
      );
  }

  async summary(user: JwtPayload) {
    const branchId = this.getBranchId(user);
    const allowed = this.allowedModules(
      await this.userPermissions(user.tenantId, user.sub),
    );
    const alerts = await this.prisma.operationalAlert.findMany({
      where: { tenantId: user.tenantId, branchId, status: { in: ACTIVE } },
      select: { type: true, severity: true },
    });

    const visible = alerts.filter((a) => allowed.has(moduleOfType(a.type)));
    const byModule = {} as Record<AlertModule, number>;
    const bySeverity: Record<AlertSeverity, number> = {
      CRITICAL: 0,
      WARNING: 0,
      INFO: 0,
    };
    for (const module of MODULES) byModule[module] = 0;
    for (const alert of visible) {
      byModule[moduleOfType(alert.type)] += 1;
      bySeverity[alert.severity] += 1;
    }

    return {
      totalOpen: visible.length,
      totalCritical: bySeverity.CRITICAL,
      totalWarning: bySeverity.WARNING,
      byModule,
      bySeverity,
    };
  }

  async acknowledge(user: JwtPayload, id: string) {
    return this.transition(
      user,
      id,
      AlertStatus.ACKNOWLEDGED,
      'alert.acknowledged',
      {
        acknowledgedBy: user.sub,
        acknowledgedAt: new Date(),
      },
    );
  }

  async context(user: JwtPayload, id: string): Promise<AlertContext> {
    const alert = await this.findVisibleAlert(user, id);
    return this.inspect(user, alert);
  }

  async resolve(user: JwtPayload, id: string) {
    const alert = await this.findVisibleAlert(user, id);
    const inspection = await this.inspect(user, alert);
    /*
     * A DISPUTA ENTRA NO MESMO ATALHO DA DIFERENCA DE CAIXA (02/09/2026).
     *
     * Um chargeback consumado e causa PERMANENTE: o dinheiro saiu e nenhum
     * clique aqui dentro o traz de volta. Exigir "condicao inativa" para
     * encerrar deixaria o cartao critico imortal — e a licao do estorno morto
     * e que alerta que nao fecha ensina a apertar "Ignorar". O que encerra a
     * ocorrencia e um humano que conferiu o painel do provedor e o razao, e
     * o encerramento fica auditado como revisao financeira.
     */
    const canCloseAsReviewed =
      alert.type === 'CASH_REGISTER_DIFFERENCE' ||
      alert.type === PAYMENT_CHARGE_DISPUTED;

    if (inspection.conditionActive && !canCloseAsReviewed) {
      return {
        ...inspection,
        resolved: false,
      };
    }

    const updated = await this.transition(
      user,
      id,
      AlertStatus.RESOLVED,
      'alert.resolved',
      {
        resolvedBy: user.sub,
        resolvedAt: new Date(),
        autoResolved: false,
        resolvedReason: 'Encerrada manualmente pelo operador.',
      },
    );
    return {
      ...inspection,
      alert: updated,
      conditionActive: false,
      resolved: true,
      message: canCloseAsReviewed
        ? 'Ocorrência financeira revisada e encerrada com registro de auditoria.'
        : 'A causa não está mais ativa. Alerta resolvido.',
    };
  }

  async dismiss(user: JwtPayload, id: string, reason?: string) {
    const cleanReason = reason?.trim() || null;
    return this.transition(
      user,
      id,
      AlertStatus.DISMISSED,
      'alert.dismissed',
      {
        resolvedBy: user.sub,
        resolvedAt: new Date(),
        autoResolved: false,
        resolvedReason: cleanReason ?? 'Ignorada pelo operador.',
      },
      { reason: cleanReason },
    );
  }

  /** Atribui/desatribui um responsável. Não altera o status do alerta. */
  async assign(user: JwtPayload, id: string, dto: AssignAlertDto) {
    const branchId = this.getBranchId(user);
    await this.ensureMutable(user, id);

    const assignedTo = dto.assignedTo ?? null;
    if (assignedTo) {
      const assignee = await this.prisma.user.findFirst({
        where: {
          id: assignedTo,
          tenantId: user.tenantId,
          branchId,
          status: UserStatus.ACTIVE,
        },
        select: { id: true },
      });
      if (!assignee) {
        throw new BadRequestException('Responsável inválido.');
      }
    }

    return this.commitOperatorUpdate(
      user,
      id,
      {
        assignedTo,
        assignedAt: assignedTo ? new Date() : null,
      },
      'alert.assigned',
      { assignedTo, assignedBy: user.sub },
    );
  }

  /** Adia até `until` (ISO no futuro) ou retoma quando nulo. Não muda status. */
  async snooze(user: JwtPayload, id: string, dto: SnoozeAlertDto) {
    await this.ensureMutable(user, id);

    const until = dto.until ?? null;
    if (until) {
      const untilMs = new Date(until).getTime();
      if (!Number.isFinite(untilMs) || untilMs <= Date.now()) {
        throw new BadRequestException('Horário de adiamento inválido.');
      }
    }

    return this.commitOperatorUpdate(
      user,
      id,
      {
        snoozedUntil: until ? new Date(until) : null,
        snoozedBy: until ? user.sub : null,
      },
      'alert.snoozed',
      { until, snoozedBy: until ? user.sub : null },
    );
  }

  /** Grava/limpa a observação livre do operador. Não muda status. */
  async note(user: JwtPayload, id: string, dto: NoteAlertDto) {
    await this.ensureMutable(user, id);

    const note = dto.note.trim() || null;
    return this.commitOperatorUpdate(user, id, { note }, 'alert.noted', {
      hasNote: note !== null,
    });
  }

  /** Usuários ativos da filial/tenant, para o dropdown de atribuição. */
  async assignableUsers(user: JwtPayload) {
    const branchId = this.getBranchId(user);
    return this.prisma.user.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        status: UserStatus.ACTIVE,
      },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
  }

  /** Valida visibilidade e bloqueia alertas já encerrados. */
  private async ensureMutable(user: JwtPayload, id: string) {
    const alert = await this.findVisibleAlert(user, id);
    if (
      alert.status === AlertStatus.RESOLVED ||
      alert.status === AlertStatus.DISMISSED
    ) {
      throw new BadRequestException('Este alerta já foi encerrado.');
    }
    return alert;
  }

  /**
   * Update de campos operacionais (sem mudar status) + AuditLog + realtime.
   * A validação de visibilidade/encerramento deve rodar antes via ensureMutable.
   */
  private async commitOperatorUpdate(
    user: JwtPayload,
    id: string,
    data: Prisma.OperationalAlertUpdateInput,
    action: string,
    metadata: Record<string, unknown>,
  ) {
    const branchId = this.getBranchId(user);
    const updated = await this.prisma.operationalAlert.update({
      where: { id },
      data,
    });
    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action,
      entity: 'OperationalAlert',
      entityId: id,
      metadata: this.toJson(metadata),
    });
    this.emit(user.tenantId, branchId, 'operational_alert.updated', {
      alertId: id,
    });
    return this.serialize(updated);
  }

  private async transition(
    user: JwtPayload,
    id: string,
    status: AlertStatus,
    action: string,
    extra: Prisma.OperationalAlertUpdateInput,
    auditMetadata: Record<string, unknown> = {},
  ) {
    const branchId = this.getBranchId(user);
    const alert = await this.prisma.operationalAlert.findFirst({
      where: { id, tenantId: user.tenantId, branchId },
    });
    if (!alert) throw new NotFoundException('Alerta não encontrado.');
    if (
      alert.status === AlertStatus.RESOLVED ||
      alert.status === AlertStatus.DISMISSED
    ) {
      throw new BadRequestException('Este alerta já foi encerrado.');
    }

    const updated = await this.prisma.operationalAlert.update({
      where: { id },
      data: { status, ...extra },
    });
    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action,
      entity: 'OperationalAlert',
      entityId: id,
      metadata: this.toJson({
        type: alert.type,
        severity: alert.severity,
        statusBefore: alert.status,
        statusAfter: status,
        ...auditMetadata,
      }),
    });
    this.emit(user.tenantId, branchId, 'operational_alert.updated', {
      alertId: id,
    });
    return this.serialize(updated);
  }

  private async findVisibleAlert(user: JwtPayload, id: string) {
    const branchId = this.getBranchId(user);
    const alert = await this.prisma.operationalAlert.findFirst({
      where: { id, tenantId: user.tenantId, branchId },
    });
    if (!alert) throw new NotFoundException('Alerta não encontrado.');

    const allowed = this.allowedModules(
      await this.userPermissions(user.tenantId, user.sub),
    );
    if (!allowed.has(moduleOfType(alert.type))) {
      throw new NotFoundException('Alerta não encontrado.');
    }
    return alert;
  }

  private async inspect(
    user: JwtPayload,
    alert: OperationalAlertRecord,
  ): Promise<AlertContext> {
    const branchId = this.getBranchId(user);
    const target = this.targetFor(alert);
    const settings = await this.settingsService.ensureBranchSettings(
      user.tenantId,
      branchId,
    );
    let conditionActive = true;
    let message = 'Abra o módulo indicado e conclua a ação operacional.';
    let details: Record<string, unknown> = {};

    if (
      alert.type === 'KITCHEN_TICKET_LATE' ||
      alert.type === 'KITCHEN_TICKET_CRITICAL' ||
      alert.type === 'BAR_TICKET_LATE' ||
      alert.type === 'BAR_TICKET_CRITICAL'
    ) {
      const ticket = alert.entityId
        ? await this.prisma.kitchenTicket.findFirst({
            where: {
              id: alert.entityId,
              tenantId: user.tenantId,
              branchId,
            },
            select: {
              status: true,
              createdAt: true,
              kitchenStation: { select: { type: true, name: true } },
            },
          })
        : null;
      const threshold = alert.type.endsWith('_CRITICAL')
        ? settings.criticalOrderThresholdMinutes
        : settings.lateOrderThresholdMinutes;
      const elapsedMinutes = ticket ? minutesSince(ticket.createdAt) : 0;
      conditionActive = Boolean(
        ticket &&
        (ticket.status === KitchenTicketStatus.OPEN ||
          ticket.status === KitchenTicketStatus.IN_PREPARATION) &&
        elapsedMinutes >= threshold,
      );
      details = {
        status: ticket?.status ?? null,
        station: ticket?.kitchenStation.name ?? null,
        stationType: ticket?.kitchenStation.type ?? null,
        elapsedMinutes,
        thresholdMinutes: threshold,
      };
      message = conditionActive
        ? 'O ticket continua atrasado. Abra a fila destacada e avance o preparo até retirar a pendência.'
        : 'O ticket já avançou ou saiu da fila ativa.';
    } else if (
      alert.type === 'TABLE_WAITING_PAYMENT_TOO_LONG' ||
      alert.type === 'TABLE_DIRTY_TOO_LONG' ||
      alert.type === 'TABLE_OCCUPIED_TOO_LONG'
    ) {
      const table = alert.entityId
        ? await this.prisma.restaurantTable.findFirst({
            where: {
              id: alert.entityId,
              tenantId: user.tenantId,
              branchId,
            },
            select: {
              status: true,
              updatedAt: true,
              sessions: {
                where: { status: TableSessionStatus.OPEN },
                select: { openedAt: true },
                take: 1,
                orderBy: { openedAt: 'desc' },
              },
            },
          })
        : null;
      const openedAt = table?.sessions[0]?.openedAt;
      if (alert.type === 'TABLE_WAITING_PAYMENT_TOO_LONG') {
        conditionActive = Boolean(
          table &&
          table.status === TableStatus.WAITING_PAYMENT &&
          settings.waitingPaymentAlertMinutes > 0 &&
          minutesSince(table.updatedAt) >= settings.waitingPaymentAlertMinutes,
        );
        message = conditionActive
          ? 'A conta continua aguardando pagamento. Abra a mesa para registrar o recebimento ou concluir o fechamento.'
          : 'A mesa não está mais aguardando pagamento.';
      } else if (alert.type === 'TABLE_DIRTY_TOO_LONG') {
        conditionActive = Boolean(
          table &&
          table.status === TableStatus.DIRTY &&
          settings.dirtyTableAlertMinutes > 0 &&
          minutesSince(table.updatedAt) >= settings.dirtyTableAlertMinutes,
        );
        message = conditionActive
          ? 'A mesa continua marcada como suja. Abra a mesa e confirme a liberação após a limpeza.'
          : 'A mesa já foi liberada.';
      } else {
        conditionActive = Boolean(
          table &&
          openedAt &&
          settings.occupiedTableAlertMinutes > 0 &&
          minutesSince(openedAt) >= settings.occupiedTableAlertMinutes,
        );
        message = conditionActive
          ? 'O atendimento continua aberto acima do tempo configurado. Revise a mesa antes de encerrar o alerta.'
          : 'O atendimento longo já foi encerrado.';
      }
      details = {
        status: table?.status ?? null,
        occupiedMinutes: openedAt ? minutesSince(openedAt) : null,
        statusMinutes: table ? minutesSince(table.updatedAt) : null,
      };
    } else if (alert.type === 'LOW_STOCK' || alert.type === 'OUT_OF_STOCK') {
      const ingredient = alert.entityId
        ? await this.prisma.ingredient.findFirst({
            where: {
              id: alert.entityId,
              tenantId: user.tenantId,
              branchId,
            },
            select: {
              isActive: true,
              name: true,
              currentStock: true,
              minimumStock: true,
              unit: true,
            },
          })
        : null;
      const current = ingredient ? Number(ingredient.currentStock) : 0;
      const minimum = ingredient ? Number(ingredient.minimumStock) : 0;
      conditionActive = Boolean(
        settings.lowStockAlertEnabled &&
        ingredient?.isActive &&
        (alert.type === 'OUT_OF_STOCK'
          ? current <= 0
          : current > 0 && current <= minimum),
      );
      details = {
        ingredient: ingredient?.name ?? null,
        current,
        minimum,
        unit: ingredient?.unit ?? null,
      };
      message = conditionActive
        ? 'O saldo ainda exige reposição. Abra o ingrediente destacado e registre entrada, compra ou ajuste conferido.'
        : 'O saldo do ingrediente voltou ao nível operacional.';
    } else if (
      alert.type === 'RESERVATION_UPCOMING' ||
      alert.type === 'RESERVATION_ARRIVAL_DELAYED' ||
      alert.type === 'RESERVATION_NO_SHOW_SUGGESTED'
    ) {
      const reservation = alert.entityId
        ? await this.prisma.reservation.findFirst({
            where: {
              id: alert.entityId,
              tenantId: user.tenantId,
              branchId,
            },
            select: { status: true, startsAt: true, name: true },
          })
        : null;
      if (reservation) {
        const regionalization =
          await this.settingsService.getRegionalizationByScope(
            user.tenantId,
            branchId,
          );
        target.date = localDateKey(
          reservation.startsAt,
          regionalization.timeZone,
        );
      }
      const diffMinutes = reservation
        ? Math.round((reservation.startsAt.getTime() - Date.now()) / 60_000)
        : 0;
      const lateBy = -diffMinutes;
      if (alert.type === 'RESERVATION_UPCOMING') {
        conditionActive = Boolean(
          reservation?.status === ReservationStatus.CONFIRMED &&
          diffMinutes >= 0 &&
          diffMinutes <= 30,
        );
      } else if (alert.type === 'RESERVATION_ARRIVAL_DELAYED') {
        conditionActive = Boolean(
          reservation?.status === ReservationStatus.CONFIRMED &&
          lateBy >= settings.reservationArrivalToleranceMinutes &&
          lateBy < settings.reservationNoShowAfterMinutes,
        );
      } else {
        conditionActive = Boolean(
          reservation?.status === ReservationStatus.CONFIRMED &&
          lateBy >= settings.reservationNoShowAfterMinutes,
        );
      }
      details = {
        reservation: reservation?.name ?? null,
        status: reservation?.status ?? null,
        startsAt: reservation?.startsAt ?? null,
        diffMinutes,
      };
      message = conditionActive
        ? 'A reserva ainda requer decisão. Abra o registro destacado para sentar, confirmar, cancelar ou marcar no-show.'
        : 'A situação da reserva já foi atualizada.';
    } else if (alert.type === 'WAITLIST_WAITING_TOO_LONG') {
      const entry = alert.entityId
        ? await this.prisma.waitlistEntry.findFirst({
            where: {
              id: alert.entityId,
              tenantId: user.tenantId,
              branchId,
            },
            select: {
              status: true,
              name: true,
              createdAt: true,
              quotedWaitMinutes: true,
            },
          })
        : null;
      const waitedMinutes = entry ? minutesSince(entry.createdAt) : 0;
      const quotedMinutes = entry?.quotedWaitMinutes ?? 30;
      conditionActive = Boolean(
        entry?.status === WaitlistStatus.WAITING &&
        waitedMinutes >= quotedMinutes,
      );
      details = {
        customer: entry?.name ?? null,
        status: entry?.status ?? null,
        waitedMinutes,
        quotedMinutes,
      };
      message = conditionActive
        ? 'O cliente continua aguardando além da previsão. Abra a fila destacada para chamar, sentar ou encerrar a espera.'
        : 'A entrada não está mais aguardando na fila.';
    } else if (alert.type === 'CASH_REGISTER_DIFFERENCE') {
      const cash = alert.entityId
        ? await this.prisma.cashRegister.findFirst({
            where: {
              id: alert.entityId,
              tenantId: user.tenantId,
              branchId,
            },
            select: {
              name: true,
              status: true,
              differenceCents: true,
              closedAt: true,
            },
          })
        : null;
      conditionActive = Boolean(cash && (cash.differenceCents ?? 0) !== 0);
      details = {
        cashRegister: cash?.name ?? null,
        status: cash?.status ?? null,
        differenceCents: cash?.differenceCents ?? null,
        closedAt: cash?.closedAt ?? null,
      };
      message = conditionActive
        ? 'A diferença pertence a um caixa já fechado. Revise a conferência; ao resolver, a ocorrência ficará encerrada e auditada.'
        : 'O caixa não possui mais diferença pendente.';
    } else if (alert.type === PAYMENT_REFUND_DEAD_LETTER) {
      /*
       * A CAUSA E VERIFICADA AGORA, e nao presumida — o mesmo argumento do
       * vizinho de baixo, com um agravante.
       *
       * Este tipo nao tinha ramo nenhum, entao caia no default
       * `conditionActive = true` e ficava ativo PARA SEMPRE: nada em lugar
       * nenhum limpava `deadLetteredAt`, e `resolve` recusa encerrar com causa
       * ativa (o atalho `canCloseAsReviewed` so vale para caixa). O resultado
       * pratico e o que o dono descreveu: o alerta aparecia e nao tinha como
       * resolver. Sobrava "Ignorar" — que fecha o cartao sem tocar no dinheiro.
       *
       * `deadLetteredAt`, e nao `status`, e a coluna que decide. Ela e a MESMA
       * que `attentionOf` (`payments/payment-attention.query.ts`) usa para
       * contar dinheiro preso: duas telas discordando sobre "isto ainda esta
       * preso?" seria pior do que uma delas estar errada sozinha.
       *
       * Intent inexistente desliga a causa em vez de mante-la. Um `entityId`
       * que nao aponta para nada nao e evidencia de problema ativo — e com o
       * default anterior seria um cartao critico imortal.
       */
      const intent = alert.entityId
        ? await this.prisma.refundIntent.findFirst({
            where: {
              id: alert.entityId,
              tenantId: user.tenantId,
              branchId,
            },
            select: {
              status: true,
              outcome: true,
              amountCents: true,
              attempts: true,
              lastErrorCode: true,
              deadLetteredAt: true,
              nextAttemptAt: true,
            },
          })
        : null;
      conditionActive = Boolean(intent && intent.deadLetteredAt !== null);
      details = {
        refundIntentId: alert.entityId,
        refundStatus: intent?.status ?? null,
        refundOutcome: intent?.outcome ?? null,
        amountCents: intent?.amountCents ?? null,
        attempts: intent?.attempts ?? null,
        lastErrorCode: intent?.lastErrorCode ?? null,
        deadLetteredAt: intent?.deadLetteredAt ?? null,
        nextAttemptAt: conditionActive ? null : (intent?.nextAttemptAt ?? null),
      };
      message = conditionActive
        ? 'A devolucao continua parada. Escolha na ocorrencia: tentar de novo, ou encerrar sem devolver quando a cobranca nunca foi paga.'
        : 'Esta devolucao ja saiu da fila de dinheiro preso.';
    } else if (alert.type === PAYMENT_CHARGE_DISPUTED) {
      /*
       * A CAUSA E LIDA DA COBRANCA REAL, agora — e nao do metadata congelado
       * no dia em que o alerta nasceu. Entre a criacao e o clique a disputa
       * pode ter sido ganha (a cobranca volta a SETTLED) ou consumada (vira
       * CHARGED_BACK), e a tela precisa dizer qual das duas.
       *
       * `status`, e nao um marcador, e a coluna que decide: e a MESMA leitura
       * que `attentionOf` (`payments/payment-attention.query.ts`) faz para
       * listar a cobranca como DISPUTE. Duas telas discordando sobre "isto
       * ainda esta em disputa?" seria pior do que uma delas estar errada.
       */
      const charge = alert.entityId
        ? await this.prisma.paymentCharge.findFirst({
            where: {
              id: alert.entityId,
              tenantId: user.tenantId,
              branchId,
            },
            select: {
              status: true,
              amountCents: true,
              provider: true,
              providerChargeId: true,
              rail: true,
              billId: true,
              publicOrderTicketId: true,
              disputedAt: true,
              chargedBackAt: true,
              disputeDetail: true,
              settleError: true,
            },
          })
        : null;
      const emDisputa = charge?.status === PaymentChargeStatus.DISPUTED;
      const consumado = charge?.status === PaymentChargeStatus.CHARGED_BACK;
      conditionActive = emDisputa || consumado;
      details = {
        status: charge?.status ?? null,
        amountCents: charge?.amountCents ?? null,
        provider: charge?.provider ?? null,
        providerChargeId: charge?.providerChargeId ?? null,
        rail: charge?.rail ?? null,
        billId: charge?.billId ?? null,
        publicOrderTicketId: charge?.publicOrderTicketId ?? null,
        disputedAt: charge?.disputedAt ?? null,
        chargedBackAt: charge?.chargedBackAt ?? null,
        disputeDetail: charge?.disputeDetail ?? null,
        settleError: charge?.settleError ?? null,
      };
      message = consumado
        ? 'O chargeback foi consumado e o valor saiu da conta da filial. Confira o lançamento de estorno na conta e, no painel do Mercado Pago, se ainda cabe recurso. Ao encerrar, a ocorrência fica registrada como revisada.'
        : emDisputa
          ? 'A contestação continua aberta no Mercado Pago. Responda lá, dentro do prazo, com os comprovantes do pedido; a cobrança volta ao normal sozinha se a disputa for ganha.'
          : 'A cobrança não está mais em disputa: ou a contestação foi ganha, ou já foi encerrada.';
    } else if (alert.type === DELIVERY_PHYSICAL_EFFECT_PENDING) {
      /*
       * A PENDENCIA E RELIDA AGORA, pelo MESMO predicado do nucleo, do
       * recolhimento, do reparo e do detector — nunca presumida do metadata
       * gravado quando o alerta nasceu. Entre um e outro a entrada do insumo
       * pode ter acontecido e os efeitos, reaplicados.
       */
      const pending = alert.entityId
        ? await findPendingPhysicalEffects(
            this.prisma,
            { tenantId: user.tenantId, branchId },
            { deliveryIds: [alert.entityId], limit: 1 },
          )
        : [];
      const row = pending[0];
      conditionActive = Boolean(row);
      details = {
        deliveryId: alert.entityId,
        orderStatus: row?.orderStatus ?? null,
        evidence: row?.evidence ?? null,
        readyTickets: row?.readyTickets ?? 0,
        readyItems: row?.readyItems ?? 0,
        dueUnconsumedItems: row?.dueUnconsumedItems ?? 0,
      };
      message = conditionActive
        ? 'A entrega aconteceu e a conclusao do pedido ou a baixa de estoque continua pendente. Registre a entrada do insumo que faltou e reaplique os efeitos da entrega em Rotas & Entregas.'
        : 'Os efeitos desta entrega ja foram aplicados.';
    } else if (alert.type === PRINT_FEED_UNATTENDED) {
      // A condicao e VERIFICADA AGORA, e nao lida do alerta: entre a varredura
      // e o clique do operador o aparelho pode ter voltado, e o padrao do
      // `inspect` (conditionActive = true) faria a tela insistir que a
      // impressao esta parada com a comanda ja saindo.
      const status = this.printFeedWatch
        ? await this.printFeedWatch.status(user.tenantId, branchId)
        : null;
      conditionActive = status ? !status.attended : true;
      details = {
        watchers: status?.watchers.length ?? null,
        lastBeatAt:
          status?.lastBeatAtMs == null
            ? null
            : new Date(status.lastBeatAtMs).toISOString(),
        mirrorConfigured: status?.configured ?? null,
        mirrorError: status?.error ?? null,
      };
      message = conditionActive
        ? 'Nenhum computador está imprimindo agora. Abra o painel de Pedidos no computador ligado na impressora e ligue a chave "Impressão automática".'
        : 'Já existe computador imprimindo nesta filial. As comandas voltaram a sair.';
    } else if (alert.type === ORDER_READY_OVERDUE) {
      /*
       * O PRONTO QUE PASSOU DO PRAZO (pronto pelo tempo, 15/11/2026). A causa
       * e relida AGORA, pela MESMA regra do vigia que abriu o aviso
       * (`readyOverdueVerdict`): o pedido, o vinculo do parceiro e as comandas
       * vivas com a praca. Entre o aviso e o clique a cozinha pode ter
       * confirmado, o parceiro cancelado ou a filial desligado o aviso. So le:
       * nada aqui muda status de pedido ou comanda.
       */
      const order = alert.entityId
        ? await this.prisma.order.findFirst({
            where: { id: alert.entityId, tenantId: user.tenantId, branchId },
            select: {
              status: true,
              code: true,
              channelLink: { select: { externalStatus: true } },
            },
          })
        : null;
      const live =
        order && alert.entityId
          ? await this.prisma.kitchenTicket.findMany({
              where: {
                tenantId: user.tenantId,
                branchId,
                orderId: alert.entityId,
                status: {
                  in: [
                    KitchenTicketStatus.OPEN,
                    KitchenTicketStatus.IN_PREPARATION,
                  ],
                },
              },
              select: {
                readyDueAt: true,
                readyDeadlineAt: true,
                kitchenStation: { select: { type: true } },
              },
            })
          : [];
      const clock = readyClockConfigOf(settings);
      const verdict = order
        ? readyOverdueVerdict({
            orderStatus: order.status,
            partnerStatus: order.channelLink?.externalStatus ?? null,
            live: live.map((ticket) => ({
              readyDueAt: ticket.readyDueAt,
              readyDeadlineAt: ticket.readyDeadlineAt,
              stationType: ticket.kitchenStation.type,
            })),
            alert: clock.overdueAlert,
            alertsEnabled: settings.enableOperationalAlerts,
            now: new Date(),
          })
        : null;
      conditionActive = verdict?.overdue === true;
      details = {
        orderId: alert.entityId,
        orderCode: order?.code ?? null,
        orderStatus: order?.status ?? null,
        liveTickets: live.length,
        deadlineAt: verdict?.deadlineAt ?? null,
        overdueAlert: clock.overdueAlert,
        reason: verdict && !verdict.overdue ? verdict.reason : null,
      };
      message = conditionActive
        ? 'O pedido passou do prazo e ninguém confirmou o pronto. Confira com a cozinha e confirme o pronto quando a comida estiver pronta. O aviso só avisa: nada muda no pedido sozinho.'
        : 'O pronto deste pedido já foi confirmado, ou o pedido saiu da produção.';
    }

    return {
      alert: this.serialize(alert),
      conditionActive,
      target,
      message,
      details,
    };
  }

  private targetFor(alert: OperationalAlertRecord): AlertTarget {
    const base = {
      entity: alert.entity,
      entityId: alert.entityId,
    };
    // Pedido do iFood retido: a saida e vincular o item, e isso mora em
    // Integracoes, nao na ocorrencia. O modulo continua 'SYSTEM' (visivel a
    // todo o turno); so o destino da acao e proprio.
    if (alert.type === CHANNEL_ORDER_HELD) {
      return {
        ...base,
        section: 'integrations',
        label: 'Vincular o item em Integrações',
      };
    }
    // Loja que parou de ler: quem confere e testa a conexao esta em Integracoes.
    if (
      alert.type === CHANNEL_POLLING_SILENT ||
      alert.type === CHANNEL_POLLING_FAILING
    ) {
      return {
        ...base,
        section: 'integrations',
        label: 'Conferir a loja em Integrações',
      };
    }
    // Loja fechada (ou pausada por fora) no parceiro (app do dono, S2): no
    // painel, e em Integracoes que se ve o estado da loja no parceiro e se
    // reabre (a pausa e o "Reabrir agora" da conexao).
    if (alert.type === PARTNER_STORE_CLOSED) {
      return {
        ...base,
        section: 'integrations',
        label: 'Conferir e reabrir a loja em Integrações',
      };
    }
    // Sem comanda: a saida e ligar uma praca, e isso mora no Cardapio.
    if (alert.type === CHANNEL_ORDER_NO_KITCHEN) {
      return { ...base, section: 'menu', label: 'Ligar uma praça no Cardápio' };
    }
    /*
     * O PRONTO QUE PASSOU DO PRAZO (pronto pelo tempo, 15/11/2026): o modulo e
     * KITCHEN (quem ve o aviso), mas o alvo e o PEDIDO, onde o pronto se
     * confirma. A Tela de Tudo so enxerga as ultimas 24 h pela criacao do
     * pedido; o mais velho vai para a cozinha. A conta e feita na LEITURA,
     * com a criacao gravada no aviso (`metadata.orderCreatedAt`): o mesmo
     * aviso aberto de madrugada muda de destino quando o pedido faz 24 h. Na
     * cozinha (ou no bar) o alvo e a COMANDA que o vigia anotou
     * (`metadata.kitchenTicketId`): o KDS foca pelo id da comanda (R2-3).
     */
    if (alert.type === ORDER_READY_OVERDUE && alert.entityId) {
      const orderCreatedAt =
        this.metadataDate(alert.metadata, 'orderCreatedAt') ?? alert.createdAt;
      const ticketId = this.metadataString(alert.metadata, 'kitchenTicketId');
      return readyOverdueTarget({
        orderId: alert.entityId,
        orderCreatedAt,
        now: new Date(),
        ticket: ticketId
          ? {
              id: ticketId,
              stationType: this.metadataString(alert.metadata, 'stationType'),
            }
          : null,
      });
    }
    /*
     * A OCORRENCIA DA ENTREGA (Entregas V3 4.8): nao vista a tempo, pagamento
     * pendente ou encaminhada ao dono. O MODULO continua o do dono (BILLS,
     * INVENTORY, SYSTEM) — e ele que decide quem ve o alerta —, mas o alvo e a
     * OCORRENCIA, e ela so tem contexto na Central de entregas: a mesa, o
     * ingrediente ou a lista de alertas nao a mostram. O painel da ocorrencia
     * diz o que aconteceu, o que a conta deve e o que o dono ja fez.
     */
    if (alert.entity === 'DeliveryIncident' && alert.entityId) {
      const runId = this.metadataString(alert.metadata, 'runId');
      const query = new URLSearchParams();
      if (runId) query.set('run', runId);
      query.set('incident', alert.entityId);
      return {
        ...base,
        section: 'delivery',
        label: 'Abrir a ocorrência na Central de entregas',
        href: `/app/delivery?${query.toString()}`,
      };
    }
    // A entrega que nao concluiu: o modulo e INVENTORY (quem age e o estoque),
    // mas o alvo e a ENTREGA, e nao um ingrediente.
    if (alert.type === DELIVERY_PHYSICAL_EFFECT_PENDING) {
      return {
        ...base,
        section: 'inventory',
        label: 'Registrar a entrada do insumo e reaplicar a entrega',
      };
    }
    switch (moduleOfType(alert.type)) {
      case 'KITCHEN':
        return {
          ...base,
          section: 'kitchen',
          label: 'Abrir ticket na Cozinha',
        };
      case 'BAR':
        return { ...base, section: 'bar', label: 'Abrir ticket no Bar' };
      case 'TABLES':
      case 'BILLS':
        return { ...base, section: 'floor', label: 'Abrir mesa no mapa' };
      case 'CASH':
        return {
          ...base,
          section: 'cash',
          label: 'Abrir conferência do caixa',
        };
      case 'INVENTORY':
        return {
          ...base,
          section: 'inventory',
          label: 'Abrir ingrediente no estoque',
        };
      case 'RESERVATIONS':
      case 'WAITLIST':
        return {
          ...base,
          section: 'reservations',
          label: 'Abrir registro em Reservas e fila',
        };
      default:
        return { ...base, section: 'alerts', label: 'Abrir ocorrência' };
    }
  }

  /** Um id de texto do `metadata` gravado (so ids moram la), ou nulo. */
  private metadataString(
    metadata: OperationalAlertRecord['metadata'],
    key: string,
  ): string | null {
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
      return null;
    }
    const value = (metadata as Record<string, unknown>)[key];
    return typeof value === 'string' && value.length > 0 ? value : null;
  }

  /** Um instante ISO do `metadata` gravado, ou nulo se ausente ou torto. */
  private metadataDate(
    metadata: OperationalAlertRecord['metadata'],
    key: string,
  ): Date | null {
    const raw = this.metadataString(metadata, key);
    if (!raw) return null;
    const parsed = new Date(raw);
    return Number.isFinite(parsed.getTime()) ? parsed : null;
  }

  private serialize(alert: OperationalAlertRecord): AlertView {
    return {
      ...alert,
      module: moduleOfType(alert.type),
      target: this.targetFor(alert),
    };
  }

  private async userPermissions(
    tenantId: string,
    userId: string,
  ): Promise<Set<string>> {
    const roles = await this.prisma.userRole.findMany({
      // `UserRole` e tenant-scoped: consultar so por `userId` deixava a leitura
      // fora do escopo do tenant autenticado. Todos os chamadores ja tem o
      // JwtPayload em maos, entao passar o tenant nao custa nada.
      where: { tenantId, userId },
      select: {
        role: {
          select: {
            permissions: { select: { permission: { select: { key: true } } } },
          },
        },
      },
    });
    const set = new Set<string>();
    for (const userRole of roles) {
      for (const rp of userRole.role.permissions) set.add(rp.permission.key);
    }
    return set;
  }

  private allowedModules(permissions: Set<string>) {
    const set = new Set<AlertModule>();
    for (const module of MODULES) {
      const required = ALERT_MODULE_PERMISSIONS[module];
      if (required.length === 0 || required.some((p) => permissions.has(p))) {
        set.add(module);
      }
    }
    return set;
  }

  private emit(
    tenantId: string,
    branchId: string,
    event: string,
    data: unknown,
  ) {
    this.realtimeService.emitToBranch(tenantId, branchId, event, data);
    this.realtimeService.emitToBranch(
      tenantId,
      branchId,
      'operational_alert.summary_updated',
      {},
    );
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

function minutesSince(date: Date): number {
  return Math.max(0, Math.floor((Date.now() - date.getTime()) / 60_000));
}

function isPrismaUniqueViolation(error: unknown): boolean {
  return (error as { code?: unknown })?.code === 'P2002';
}
