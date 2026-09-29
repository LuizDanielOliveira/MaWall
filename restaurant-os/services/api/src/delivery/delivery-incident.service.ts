import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  PreconditionFailedException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { lockDeliveryForUpdate } from '../database/transaction-locks';
import { OperationalAlertsService } from '../operational-alerts/operational-alerts.service';
import { RealtimeService } from '../realtime/realtime.service';
import {
  ACTIVE_INCIDENT_STATUSES,
  deliveryIncidentFacts,
  incidentResolutionAllowed,
  isActiveIncidentStatus,
  type DeliveryIncidentKind,
  type DeliveryIncidentResolution,
  type DeliveryIncidentStatus,
  type IncidentEvidenceType,
  type IncidentResolveAction,
  type IncidentRouteTarget,
} from './delivery-incident';
import { routedAlertInput } from './delivery-incident-alerts';
import { evidenceMatches } from './delivery-incident-evidence';
import {
  appendIncidentEntryWithin,
  incidentNotice,
  INCIDENT_ROW_SELECT,
  lockIncidentsWithin,
  transitionIncidentWithin,
  type IncidentNotice,
  type IncidentRow,
} from './delivery-incident-write';

type Scope = { tenantId: string; branchId: string };

/** A lista da Central: ativas agora, ou tudo o que mexeu nas ultimas 12 h. */
const RECENT_WINDOW_MS = 12 * 60 * 60 * 1_000;
const LIST_ROWS = 100;
const THREAD_ROWS = 200;

/** A ocorrencia como a Central a le (a loja ve a nota do motoboy). */
export type StaffDeliveryIncident = {
  id: string;
  kind: string;
  status: string;
  severity: string;
  source: string;
  deliveryId: string | null;
  deliveryCode: string | null;
  runId: string | null;
  attemptNo: number;
  courierId: string | null;
  courierName: string | null;
  reasonCode: string | null;
  note: string | null;
  requestedAction: string | null;
  goodsCustody: string | null;
  routedTo: string | null;
  resolution: string | null;
  createdAt: string;
  notifiedAt: string | null;
  seenAt: string | null;
  resolvedAt: string | null;
  /** Enviada, recebida no celular, vista pelo entregador (INC04). */
  instruction: {
    text: string;
    seq: number;
    sentAt: string;
    stage: 'SENT' | 'FETCHED' | 'ACKED';
    fetchedAt: string | null;
    ackedAt: string | null;
  } | null;
  version: number;
};

export type StaffIncidentCommandResult = {
  ok: true;
  incidentId: string;
  status: string;
  version: number;
};

/** O recibo da correcao do destino (4.6): ids, estado e versoes, sem endereco. */
export type DestinationCorrectionResult = {
  ok: true;
  deliveryId: string;
  version: number;
  incidentId: string;
  incidentStatus: string;
  incidentVersion: number;
};

/** O que a correcao do destino le da entrega travada. */
const DESTINATION_SELECT = {
  status: true,
  version: true,
  runId: true,
  courierReportedDeliveredAt: true,
  addressLine: true,
  neighborhood: true,
  latitude: true,
  longitude: true,
  legTargetLatitude: true,
  attemptEndedAt: true,
  distanceMeters: true,
  deliveryFeeCents: true,
} satisfies Prisma.DeliveryOrderSelect;

/**
 * O antes e o depois no fio, em texto (o `body` e o campo que a retencao e a
 * anonimizacao alcancam). O ponto vai junto: e ele que o mapa e o motoboy
 * seguiram.
 */
function destinationText(
  before: {
    addressLine: string;
    neighborhood: string | null;
    latitude: number;
    longitude: number;
  },
  after: {
    addressLine: string;
    neighborhood: string | null;
    lat: number;
    lng: number;
  },
  note: string | null,
): string {
  const line = (
    address: string,
    district: string | null,
    lat: number,
    lng: number,
  ) => `${address}${district ? ` · ${district}` : ''} (${lat}, ${lng})`;
  return [
    `Antes: ${line(before.addressLine, before.neighborhood, before.latitude, before.longitude)}`,
    `Depois: ${line(after.addressLine, after.neighborhood, after.lat, after.lng)}`,
    ...(note ? [`Observação: ${note}`] : []),
  ].join('\n');
}

/**
 * AS OCORRENCIAS DA ENTREGA — o servico (Entregas V3 4.4/4.5).
 *
 * A escrita que acompanha um fato (o conflito do recolhimento, o "nao recebi"
 * do "Concluir") mora no modulo puro `delivery-incident-write`, dentro da
 * transacao de quem tem o fato. Aqui fica o que vem DEPOIS do commit: o aviso
 * a Central (§2.6).
 *
 * NOTIFICADA NAO E VISTA. `notifiedAt` quer dizer "o aviso foi EMITIDO para a
 * sala da loja" — nao que alguem recebeu, e muito menos que alguem abriu. Ele
 * e carimbado numa transacao pequena, depois do commit do fato e depois do
 * emit, so onde ainda e nulo, com a entrada `NOTIFIED` no fio. O detector do
 * motor de alertas reemite o que ficou sem carimbo (§2.6, 30 s).
 */
@Injectable()
export class DeliveryIncidentService {
  private readonly logger = new Logger(DeliveryIncidentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
    /*
     * A trilha e o alerta do encaminhamento (4.5). `@Optional()` no FIM pelo
     * contrato de construcao por posicao dos specs; em producao o Nest injeta
     * os reais (`grafo-de-injecao.spec.ts`).
     */
    @Optional() private readonly audit?: AuditLogService,
    @Optional() private readonly alerts?: OperationalAlertsService,
  ) {}

  // ======================================================================
  // A CENTRAL (Entregas V3 4.5, §3): ler, dar ciencia, instruir, resolver
  // ======================================================================

  /** `GET /delivery/incidents` — ativas (padrao) ou recentes. */
  async list(
    scope: Scope,
    query: { scope?: 'active' | 'recent'; runId?: string; deliveryId?: string },
    now: Date = new Date(),
  ): Promise<{ items: StaffDeliveryIncident[] }> {
    const rows = await this.prisma.deliveryIncident.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        ...(query.scope === 'recent'
          ? { updatedAt: { gte: new Date(now.getTime() - RECENT_WINDOW_MS) } }
          : { status: { in: [...ACTIVE_INCIDENT_STATUSES] } }),
        ...(query.runId ? { runId: query.runId } : {}),
        ...(query.deliveryId ? { deliveryId: query.deliveryId } : {}),
      },
      select: INCIDENT_ROW_SELECT,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: LIST_ROWS,
    });
    return { items: await this.staffViews(scope, rows) };
  }

  /** `GET /delivery/incidents/:id` — a ocorrencia e o fio. */
  async detail(scope: Scope, incidentId: string) {
    const row = await this.prisma.deliveryIncident.findFirst({
      where: {
        id: incidentId,
        tenantId: scope.tenantId,
        branchId: scope.branchId,
      },
      select: INCIDENT_ROW_SELECT,
    });
    if (!row) throw new NotFoundException('Ocorrência não encontrada');
    const entries = await this.prisma.deliveryIncidentEntry.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        incidentId: row.id,
      },
      select: {
        seq: true,
        type: true,
        actor: true,
        body: true,
        data: true,
        createdAt: true,
      },
      orderBy: { seq: 'asc' },
      take: THREAD_ROWS,
    });
    const [incident] = await this.staffViews(scope, [row]);
    return {
      incident,
      thread: entries.map((entry) => ({
        seq: entry.seq,
        type: entry.type,
        actor: entry.actor,
        body: entry.body,
        data: entry.data,
        createdAt: entry.createdAt.toISOString(),
      })),
    };
  }

  /**
   * `POST /delivery/incidents/:id/seen` (D5): alguem da loja ABRIU a
   * ocorrencia. A primeira ciencia vale (`seenAt` so onde nulo) e leva
   * `OPEN -> IN_REVIEW`; as seguintes nao escrevem nada.
   */
  async seen(user: JwtPayload, scope: Scope, incidentId: string) {
    const now = new Date();
    const row = await this.prisma.$transaction(async (tx) => {
      const incident = await this.lockOwn(tx, scope, incidentId);
      if (incident.seenAt !== null) return { row: incident, changed: false };
      const seen = await transitionIncidentWithin(
        tx,
        incident,
        { type: 'SEEN' },
        {
          actor: user.sub,
          now,
          data: { seenAt: now, seenBy: user.sub },
        },
      );
      return { row: seen, changed: true };
    });
    if (row.changed) await this.notify(scope, [incidentNotice(row.row)]);
    return this.commandResult(row.row);
  }

  /**
   * `POST /delivery/incidents/:id/instruction` (INC04): a instrucao numerada,
   * com CAS pela versao que a tela mostrava. A leitura do celular
   * (`instructionFetchedAt`) volta a nulo — a instrucao nova ainda nao foi lida.
   */
  async instruction(
    user: JwtPayload,
    scope: Scope,
    incidentId: string,
    input: { text: string; expectedVersion: number },
  ) {
    const now = new Date();
    const text = input.text.trim();
    const row = await this.prisma.$transaction(async (tx) => {
      const incident = await this.lockOwn(tx, scope, incidentId);
      this.assertVersion(incident, input.expectedVersion);
      return transitionIncidentWithin(
        tx,
        incident,
        { type: 'INSTRUCTION' },
        {
          actor: user.sub,
          now,
          body: text,
          data: {
            instruction: text,
            instructionSeq: incident.instructionSeq + 1,
            instructionAt: now,
            instructionBy: user.sub,
            instructionFetchedAt: null,
          },
          entryData: { instructionSeq: incident.instructionSeq + 1 },
        },
      );
    });
    await this.notify(scope, [incidentNotice(row)]);
    return this.commandResult(row);
  }

  /**
   * `POST /delivery/incidents/:id/resolve` (§2.5). A entrega muda so estado
   * OPERACIONAL:
   *
   *   - `RETRY_NOW` / `NO_ACTION`: fecha (dinheiro pendente nao aceita
   *     `NO_ACTION` — a maquina recusa);
   *   - `RETURN_TO_STORE`: a tentativa acaba (`attemptEndedAt`), a parada
   *     continua DISPATCHED com a comida na moto (`WITH_COURIER`) ate o
   *     Recolher; na de corrida, todas as paradas ainda na rua;
   *   - `ROUTE`: encaminha ao dono (BILLS, INVENTORY, ORDERS, CHANNEL) com o
   *     alerta no modulo dele — NENHUM estorno, ajuste ou movimento sai daqui;
   *   - `CLOSE_WITH_EVIDENCE`: fecha com a prova do que o dono fez, conferida
   *     (mesma loja, mesma conta/pedido, depois da ocorrencia).
   *
   * Travas: ENTREGA(S) -> OCORRENCIA (§6), e so a entrega quando a volta pede.
   */
  async resolve(
    user: JwtPayload,
    scope: Scope,
    incidentId: string,
    input: {
      action: IncidentResolveAction;
      routeTo?: IncidentRouteTarget;
      evidence?: { type: IncidentEvidenceType; id: string };
      note?: string;
      expectedVersion: number;
    },
  ) {
    const now = new Date();
    const note = input.note?.trim() || null;
    const peek = await this.prisma.deliveryIncident.findFirst({
      where: {
        id: incidentId,
        tenantId: scope.tenantId,
        branchId: scope.branchId,
      },
      select: { id: true, deliveryId: true, runId: true },
    });
    if (!peek) throw new NotFoundException('Ocorrência não encontrada');
    const outcome = await this.prisma.$transaction(async (tx) => {
      // A VOLTA mexe na entrega: ela vem ANTES da ocorrencia (§6).
      let returning: string[] = [];
      if (input.action === 'RETURN_TO_STORE' && peek.runId === null) {
        // Sem corrida nao ha Recolher para receber a volta (a parada legada,
        // de antes das corridas): a custodia ficaria presa para sempre.
        throw new ConflictException({
          code: 'DELIVERY_INCIDENT_RETURN_NEEDS_RUN',
          message:
            'Esta entrega saiu sem corrida registrada, e a volta só é recebida no Recolher da corrida. Retire o entregador da entrega ou cancele-a.',
        });
      }
      if (input.action === 'RETURN_TO_STORE') {
        returning = peek.deliveryId
          ? [peek.deliveryId]
          : (
              await tx.deliveryOrder.findMany({
                where: {
                  tenantId: scope.tenantId,
                  branchId: scope.branchId,
                  runId: peek.runId ?? '',
                  status: 'DISPATCHED',
                  courierReportedDeliveredAt: null,
                  attemptEndedAt: null,
                },
                select: { id: true },
              })
            ).map((row) => row.id);
        for (const id of [...returning].sort()) {
          if (
            !(await lockDeliveryForUpdate(
              tx,
              scope.tenantId,
              scope.branchId,
              id,
            ))
          ) {
            throw new NotFoundException('Entrega não encontrada');
          }
        }
      }
      const incident = await this.lockOwn(tx, scope, incidentId);
      this.assertVersion(incident, input.expectedVersion);
      const actor = user.sub;
      const entryData = note ? { note } : null;
      switch (input.action) {
        case 'RETRY_NOW':
        case 'NO_ACTION':
          return {
            row: await transitionIncidentWithin(
              tx,
              incident,
              { type: 'RESOLVE', resolution: input.action },
              { actor, now, body: note },
            ),
            ended: [] as string[],
          };
        case 'ROUTE':
          return {
            row: await transitionIncidentWithin(
              tx,
              incident,
              { type: 'ROUTE' },
              {
                actor,
                now,
                body: note,
                data: { routedTo: input.routeTo ?? null },
                entryData: { routedTo: input.routeTo ?? null },
              },
            ),
            ended: [] as string[],
          };
        case 'CLOSE_WITH_EVIDENCE': {
          const evidence = input.evidence;
          if (
            !evidence ||
            !(await this.evidenceFits(tx, scope, incident, evidence))
          ) {
            throw new ConflictException({
              code: 'DELIVERY_INCIDENT_EVIDENCE_REFUSED',
              message:
                'Este comprovante não fecha esta ocorrência: ele precisa ser desta loja, da mesma conta ou pedido, e posterior à ocorrência.',
            });
          }
          return {
            row: await transitionIncidentWithin(
              tx,
              incident,
              { type: 'RESOLVE', resolution: 'CLOSE_WITH_EVIDENCE' },
              {
                actor,
                now,
                body: note,
                data: {
                  resolutionRef: { type: evidence.type, id: evidence.id },
                },
                entryData: {
                  evidence: { type: evidence.type, id: evidence.id },
                },
              },
            ),
            ended: [] as string[],
          };
        }
        case 'RETURN_TO_STORE': {
          const ended: string[] = [];
          for (const deliveryId of returning) {
            const stamped = await tx.deliveryOrder.updateMany({
              where: {
                id: deliveryId,
                tenantId: scope.tenantId,
                branchId: scope.branchId,
                status: 'DISPATCHED',
                courierReportedDeliveredAt: null,
                attemptEndedAt: null,
                ...(incident.deliveryId
                  ? { attemptNo: incident.attemptNo }
                  : {}),
              },
              data: {
                attemptEndedAt: now,
                attemptEndedBy: actor,
                attemptEndIncidentId: incident.id,
                version: { increment: 1 },
              },
            });
            if (stamped.count === 1) ended.push(deliveryId);
          }
          if (ended.length === 0) {
            throw new ConflictException({
              code: 'DELIVERY_INCIDENT_STOP_NOT_IN_ROUTE',
              message:
                'A mercadoria não está mais na rua nesta tentativa (entregue, cancelada ou já voltando). Atualize a Central.',
            });
          }
          return {
            row: await transitionIncidentWithin(
              tx,
              incident,
              { type: 'RESOLVE', resolution: 'RETURN_TO_STORE' },
              {
                actor,
                now,
                body: note,
                data: { goodsCustody: 'WITH_COURIER' },
                entryData: {
                  goodsCustody: 'WITH_COURIER',
                  attemptEndedDeliveryIds: ended,
                  ...(entryData ?? {}),
                },
              },
            ),
            ended,
          };
        }
      }
    });
    if (this.audit) {
      await this.audit.create({
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        userId: user.sub,
        action: `delivery.incident.${input.action.toLowerCase()}`,
        entity: 'DeliveryIncident',
        entityId: outcome.row.id,
        metadata: {
          kind: outcome.row.kind,
          deliveryId: outcome.row.deliveryId,
          runId: outcome.row.runId,
          status: outcome.row.status,
          resolution: outcome.row.resolution,
          routedTo: outcome.row.routedTo,
          evidence: input.evidence ?? null,
          attemptEndedDeliveryIds: outcome.ended,
        },
      });
    }
    await this.notify(scope, [incidentNotice(outcome.row)]);
    // Sob o recibo HTTP transacional (o kernel), o aviso da entrega e o alerta
    // do dono esperam o COMMIT: um rollback nao deixa aviso nem alerta de pe,
    // e uma falha do alerta nao aborta a transacao do fato.
    const afterCommit = async () => {
      for (const deliveryId of outcome.ended) {
        this.announceDelivery(scope, deliveryId);
      }
      if (input.action === 'ROUTE') await this.alertRouted(scope, outcome.row);
    };
    if (!this.prisma.deferAfterCommitIfActive(afterCommit)) await afterCommit();
    return this.commandResult(outcome.row);
  }

  /**
   * `POST /delivery/:id/destination` (Entregas V3 4.6, INC02): a loja corrige
   * o destino da parada e resolve a ocorrencia com `ADDRESS_CORRECTED`.
   *
   * O QUE MUDA: endereco, bairro, ponto e `version` da entrega. O portal le o
   * destino novo pela propria linha (o gatilho da revisao do portal observa
   * essas colunas) e o link de navegacao sai dele.
   *
   * O QUE NAO MUDA (§2.5): distancia cobrada, taxa, repasse, promessa e a
   * perna planejada. `legTarget*` continua sendo o ponto para onde o plano em
   * vigor mandou o motoboy — e e ele que faz o progresso da corrida acusar
   * `ADDRESS_CHANGED` (a mais de 50 m), recusar a perna velha no mapa e pedir
   * "Rota a revisar". Quem redesenha as pernas (esta e a seguinte) e o
   * replanejamento do inc. 5 com o motivo `ADDRESS_CORRECTED`, que grava a
   * revisao nova sem apagar a anterior. Por isso NAO ha `ROUTE_LEG_RESET` aqui
   * (o projeto o previa antes do inc. 5): limpar `legTarget*` apagaria a
   * unica pista de que a perna ficou velha. Na parada na rua que saiu antes do
   * 5.2 (sem `legTarget*`), o alvo antigo e gravado agora, pelo mesmo motivo.
   *
   * O HISTORICO: o destino antigo e o novo ficam no fio (`ADDRESS_CORRECTED`,
   * texto no `body`, sob a retencao do fio e redigido na anonimizacao) e na
   * trilha (antes/depois, com a redacao de endereco da trilha). O recibo HTTP
   * leva so ids, estado e versoes.
   *
   * Travas: ENTREGA -> OCORRENCIA (§6). A parada vem antes da ocorrencia na
   * conferencia: parada entregue ou cancelada recusa, qualquer que seja a
   * ocorrencia.
   */
  async correctDestination(
    user: JwtPayload,
    scope: Scope,
    deliveryId: string,
    input: {
      address: string;
      neighborhood?: string;
      lat: number;
      lng: number;
      incidentId: string;
      note?: string;
    },
    expectedVersion: number,
  ): Promise<DestinationCorrectionResult> {
    const now = new Date();
    const actor = user.sub;
    const address = input.address.trim();
    const neighborhood = input.neighborhood?.trim() || null;
    const note = input.note?.trim() || null;
    const outcome = await this.prisma.$transaction(async (tx) => {
      if (
        !(await lockDeliveryForUpdate(
          tx,
          scope.tenantId,
          scope.branchId,
          deliveryId,
        ))
      ) {
        throw new NotFoundException('Entrega não encontrada');
      }
      const delivery = await tx.deliveryOrder.findFirst({
        where: {
          id: deliveryId,
          tenantId: scope.tenantId,
          branchId: scope.branchId,
        },
        select: DESTINATION_SELECT,
      });
      if (!delivery) throw new NotFoundException('Entrega não encontrada');
      if (delivery.version !== expectedVersion) {
        throw new PreconditionFailedException({
          code: 'DELIVERY_VERSION_MISMATCH',
          message: 'A entrega mudou. Recarregue antes de corrigir o destino.',
          currentVersion: delivery.version,
        });
      }
      if (
        delivery.status === 'DELIVERED' ||
        delivery.status === 'CANCELLED' ||
        delivery.courierReportedDeliveredAt !== null
      ) {
        throw new ConflictException({
          code: 'DELIVERY_DESTINATION_CLOSED',
          message:
            'Esta entrega já foi concluída ou cancelada: o destino não muda mais.',
        });
      }
      const [incident] = await lockIncidentsWithin(tx, scope, [
        input.incidentId,
      ]);
      if (!incident) throw new NotFoundException('Ocorrência não encontrada');
      if (incident.deliveryId !== deliveryId) {
        throw new ConflictException({
          code: 'DELIVERY_DESTINATION_INCIDENT_MISMATCH',
          message: 'Esta ocorrência é de outra parada.',
        });
      }
      if (!isActiveIncidentStatus(incident.status as DeliveryIncidentStatus)) {
        throw new ConflictException({
          code: 'DELIVERY_DESTINATION_INCIDENT_CLOSED',
          message:
            'Esta ocorrência já foi encerrada. Atualize a Central antes de corrigir o destino.',
        });
      }
      if (
        !incidentResolutionAllowed(
          incident.kind as DeliveryIncidentKind,
          'ADDRESS_CORRECTED',
        )
      ) {
        throw new ConflictException({
          code: 'DELIVERY_DESTINATION_INCIDENT_KIND',
          message:
            'Este tipo de ocorrência não se resolve corrigindo o endereço.',
        });
      }
      // A parada que ainda e destino na rua (tentativa viva, numa corrida)
      // sem alvo gravado (saiu antes do 5.2): o alvo antigo entra agora.
      const onRoadWithoutTarget =
        delivery.status === 'DISPATCHED' &&
        delivery.attemptEndedAt === null &&
        delivery.runId !== null &&
        delivery.legTargetLatitude === null;
      const updated = await tx.deliveryOrder.updateMany({
        where: {
          id: deliveryId,
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          version: expectedVersion,
        },
        data: {
          addressLine: address,
          neighborhood,
          latitude: input.lat,
          longitude: input.lng,
          ...(onRoadWithoutTarget
            ? {
                legTargetLatitude: delivery.latitude,
                legTargetLongitude: delivery.longitude,
              }
            : {}),
          version: { increment: 1 },
        },
      });
      if (updated.count !== 1) {
        throw new PreconditionFailedException({
          code: 'DELIVERY_VERSION_MISMATCH',
          message: 'A entrega mudou. Recarregue antes de corrigir o destino.',
        });
      }
      const version = expectedVersion + 1;
      await appendIncidentEntryWithin(tx, {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        incidentId: incident.id,
        type: 'ADDRESS_CORRECTED',
        actor,
        body: destinationText(
          delivery,
          {
            addressLine: address,
            neighborhood,
            lat: input.lat,
            lng: input.lng,
          },
          note,
        ),
        // Sem endereco nem ponto no `data`: a anonimizacao redige o `body`.
        data: { deliveryVersion: version, runId: delivery.runId },
        now,
      });
      const row = await transitionIncidentWithin(
        tx,
        incident,
        { type: 'RESOLVE', resolution: 'ADDRESS_CORRECTED' },
        { actor, now },
      );
      if (this.audit) {
        await this.audit.createWithin(tx, {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          userId: actor,
          action: 'delivery.destination_corrected',
          entity: 'DeliveryOrder',
          entityId: deliveryId,
          before: {
            addressLine: delivery.addressLine,
            neighborhood: delivery.neighborhood,
            latitude: delivery.latitude,
            longitude: delivery.longitude,
          },
          after: {
            addressLine: address,
            neighborhood,
            latitude: input.lat,
            longitude: input.lng,
          },
          metadata: {
            incidentId: incident.id,
            incidentKind: incident.kind,
            runId: delivery.runId,
            version,
            // O que a correcao NAO mexe, gravado para quem auditar (§2.5).
            distanceMeters: delivery.distanceMeters,
            deliveryFeeCents: delivery.deliveryFeeCents,
          },
        });
      }
      return { row, version };
    });
    await this.notify(scope, [incidentNotice(outcome.row)]);
    // Como a volta autorizada: o aviso da entrega espera o COMMIT.
    const afterCommit = () =>
      this.announceDelivery(scope, deliveryId, 'destination');
    if (!this.prisma.deferAfterCommitIfActive(afterCommit)) afterCommit();
    return {
      ok: true,
      deliveryId,
      version: outcome.version,
      incidentId: outcome.row.id,
      incidentStatus: outcome.row.status,
      incidentVersion: outcome.row.version,
    };
  }

  /**
   * Avisa a Central das ocorrencias que um comando abriu, repetiu ou mudou. Com
   * transacao ambiente (o kernel), o aviso e pendurado para DEPOIS do commit —
   * um rollback nao deixa aviso de pe; sem ela, a transacao do chamador ja
   * commitou e o aviso sai agora.
   */
  notify(scope: Scope, notices: readonly IncidentNotice[]) {
    return notifyIncidentsAfterCommit(
      { prisma: this.prisma, realtime: this.realtime, logger: this.logger },
      scope,
      notices,
    );
  }

  // ---- Apoio da Central ----------------------------------------------------

  private async lockOwn(
    tx: Prisma.TransactionClient,
    scope: Scope,
    incidentId: string,
  ): Promise<IncidentRow> {
    const [incident] = await lockIncidentsWithin(tx, scope, [incidentId]);
    if (!incident) throw new NotFoundException('Ocorrência não encontrada');
    return incident;
  }

  private assertVersion(incident: IncidentRow, expected: number) {
    if (incident.version !== expected) {
      throw new ConflictException({
        code: 'DELIVERY_INCIDENT_VERSION_CONFLICT',
        message: 'Esta ocorrência mudou. Atualize e tente de novo.',
        current: { version: incident.version, status: incident.status },
      });
    }
  }

  /** A prova confere com a conta/pedido da ocorrencia (§2.5). */
  private async evidenceFits(
    tx: Prisma.TransactionClient,
    scope: Scope,
    incident: IncidentRow,
    evidence: { type: IncidentEvidenceType; id: string },
  ): Promise<boolean> {
    const delivery = incident.deliveryId
      ? await tx.deliveryOrder.findFirst({
          where: {
            id: incident.deliveryId,
            tenantId: scope.tenantId,
            branchId: scope.branchId,
          },
          select: { orderId: true },
        })
      : null;
    const bill = delivery?.orderId
      ? await tx.bill.findFirst({
          where: {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            orderId: delivery.orderId,
          },
          select: { id: true },
        })
      : null;
    return evidenceMatches(
      tx,
      {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        incidentId: incident.id,
        incidentCreatedAt: incident.createdAt,
        deliveryId: incident.deliveryId,
        orderId: delivery?.orderId ?? null,
        billId: bill?.id ?? null,
      },
      evidence,
    );
  }

  /** So ids e estado no recibo HTTP: o texto fica na linha e no fio (D10). */
  private commandResult(row: IncidentRow): StaffIncidentCommandResult {
    return {
      ok: true,
      incidentId: row.id,
      status: row.status,
      version: row.version,
    };
  }

  /** O alerta no modulo do dono, depois do commit (o motor o reconfere). */
  private async alertRouted(scope: Scope, row: IncidentRow) {
    if (!this.alerts) return;
    try {
      const delivery = row.deliveryId
        ? await this.prisma.deliveryOrder.findFirst({
            where: {
              id: row.deliveryId,
              tenantId: scope.tenantId,
              branchId: scope.branchId,
            },
            select: { code: true },
          })
        : null;
      await this.alerts.createOrUpdate(
        routedAlertInput(scope, row, delivery?.code ?? null),
      );
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Alerta do encaminhamento nao criado (${detail})`);
    }
  }

  /**
   * A entrega mudou (a volta autorizada, o destino corrigido): a Central re-le
   * o cartao.
   */
  private announceDelivery(
    scope: Scope,
    deliveryId: string,
    transition: 'incident' | 'destination' = 'incident',
  ) {
    try {
      this.realtime.emitToBranch(
        scope.tenantId,
        scope.branchId,
        'delivery.updated',
        {
          deliveryOrderId: deliveryId,
          transition,
        },
      );
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Aviso de entrega nao emitido (${detail})`);
    }
  }

  /** As linhas como a Central as mostra: codigo da entrega e nome do entregador. */
  private async staffViews(
    scope: Scope,
    rows: readonly IncidentRow[],
  ): Promise<StaffDeliveryIncident[]> {
    const deliveryIds = [
      ...new Set(
        rows.map((row) => row.deliveryId).filter((id): id is string => !!id),
      ),
    ];
    const courierIds = [
      ...new Set(
        rows.map((row) => row.courierId).filter((id): id is string => !!id),
      ),
    ];
    const [deliveries, couriers] = await Promise.all([
      deliveryIds.length === 0
        ? Promise.resolve([] as Array<{ id: string; code: string }>)
        : this.prisma.deliveryOrder.findMany({
            where: {
              tenantId: scope.tenantId,
              branchId: scope.branchId,
              id: { in: deliveryIds },
            },
            select: { id: true, code: true },
          }),
      courierIds.length === 0
        ? Promise.resolve([] as Array<{ id: string; name: string }>)
        : this.prisma.courier.findMany({
            where: {
              tenantId: scope.tenantId,
              branchId: scope.branchId,
              id: { in: courierIds },
            },
            select: { id: true, name: true },
          }),
    ]);
    const code = new Map(deliveries.map((row) => [row.id, row.code]));
    const name = new Map(couriers.map((row) => [row.id, row.name]));
    return rows.map((row) => {
      const facts = deliveryIncidentFacts({
        status: row.status as DeliveryIncidentStatus,
        notifiedAt: row.notifiedAt,
        seenAt: row.seenAt,
        instructionSeq: row.instructionSeq,
        instructionAt: row.instructionAt,
        instructionFetchedAt: row.instructionFetchedAt,
        instructionAckAt: row.instructionAckAt,
        resolution: row.resolution as DeliveryIncidentResolution | null,
        resolvedAt: row.resolvedAt,
      });
      return {
        id: row.id,
        kind: row.kind,
        status: row.status,
        severity: row.severity,
        source: row.source,
        deliveryId: row.deliveryId,
        deliveryCode: row.deliveryId
          ? (code.get(row.deliveryId) ?? null)
          : null,
        runId: row.runId,
        attemptNo: row.attemptNo,
        courierId: row.courierId,
        courierName: row.courierId ? (name.get(row.courierId) ?? null) : null,
        reasonCode: row.reasonCode,
        note: row.note,
        requestedAction: row.requestedAction,
        goodsCustody: row.goodsCustody,
        routedTo: row.routedTo,
        resolution: row.resolution,
        createdAt: row.createdAt.toISOString(),
        notifiedAt: row.notifiedAt?.toISOString() ?? null,
        seenAt: row.seenAt?.toISOString() ?? null,
        resolvedAt: row.resolvedAt?.toISOString() ?? null,
        instruction:
          facts.instruction && row.instruction
            ? {
                text: row.instruction,
                seq: facts.instruction.seq,
                sentAt: facts.instruction.sentAt,
                stage: facts.instruction.staffStage,
                fetchedAt: facts.instruction.fetched
                  ? (row.instructionFetchedAt?.toISOString() ?? null)
                  : null,
                ackedAt: facts.instruction.ackedAt,
              }
            : null,
        version: row.version,
      };
    });
  }

  /** O emit e o carimbo (`emitIncidentNotices`), com o Prisma e a sala daqui. */
  emitAndStamp(scope: Scope, notices: readonly IncidentNotice[]) {
    return emitIncidentNotices(
      { prisma: this.prisma, realtime: this.realtime, logger: this.logger },
      scope,
      notices,
    );
  }
}

/**
 * O AVISO DEPOIS DO COMMIT, fora do servico para quem nao pode injeta-lo (o
 * cancelamento em `DeliveryService`): uma vez por ocorrencia (a versao mais
 * nova), pendurado para depois do commit quando ha transacao ambiente (o
 * kernel HTTP) — um rollback nao deixa aviso de pe.
 */
export async function notifyIncidentsAfterCommit(
  deps: {
    prisma: Pick<
      PrismaService,
      '$transaction' | 'hasAmbientTransaction' | 'deferAfterCommit'
    >;
    realtime: Pick<RealtimeService, 'emitToBranch'>;
    logger?: Pick<Logger, 'warn'>;
  },
  scope: Scope,
  notices: readonly IncidentNotice[],
): Promise<void> {
  const latest = new Map<string, IncidentNotice>();
  for (const notice of notices) {
    const seen = latest.get(notice.incidentId);
    if (!seen || notice.version >= seen.version) {
      latest.set(notice.incidentId, notice);
    }
  }
  if (latest.size === 0) return;
  const items = [...latest.values()];
  if (deps.prisma.hasAmbientTransaction()) {
    deps.prisma.deferAfterCommit(() => emitIncidentNotices(deps, scope, items));
    return;
  }
  await emitIncidentNotices(deps, scope, items);
}

/**
 * O EMIT e o CARIMBO, fora do servico para o motor de alertas usar o MESMO
 * caminho (ele nao pode injetar este servico: o modulo de entregas importa o de
 * alertas). O payload e so ids e estado — texto livre nunca vai para a sala
 * (D10). O prefixo `delivery.` cai na sala de `delivery.view` e o roteador do
 * painel ja invalida por ele. O carimbo trava so a ocorrencia (§6).
 */
export async function emitIncidentNotices(
  deps: {
    prisma: Pick<PrismaService, '$transaction'>;
    realtime: Pick<RealtimeService, 'emitToBranch'>;
    logger?: Pick<Logger, 'warn'>;
  },
  scope: Scope,
  notices: readonly IncidentNotice[],
): Promise<void> {
  for (const notice of notices) {
    try {
      deps.realtime.emitToBranch(
        scope.tenantId,
        scope.branchId,
        'delivery.incident.updated',
        {
          incidentId: notice.incidentId,
          deliveryId: notice.deliveryId,
          runId: notice.runId,
          status: notice.status,
          version: notice.version,
        },
      );
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      deps.logger?.warn(`Aviso da ocorrencia nao emitido (${detail})`);
      continue;
    }
    try {
      await stampNotified(deps.prisma, scope, notice.incidentId, new Date());
    } catch (error) {
      // O carimbo e uma afirmacao sobre o aviso, nao o aviso: falhar aqui
      // deixa `notifiedAt` nulo, e o detector reemite em 30 s.
      const detail = error instanceof Error ? error.message : String(error);
      deps.logger?.warn(`Carimbo do aviso da ocorrencia falhou (${detail})`);
    }
  }
}

async function stampNotified(
  prisma: Pick<PrismaService, '$transaction'>,
  scope: Scope,
  incidentId: string,
  now: Date,
) {
  await prisma.$transaction(async (tx) => {
    const [incident] = await lockIncidentsWithin(tx, scope, [incidentId]);
    if (!incident || incident.notifiedAt !== null) return;
    const stamped = await tx.deliveryIncident.updateMany({
      where: {
        id: incidentId,
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        notifiedAt: null,
      },
      data: { notifiedAt: now },
    });
    if (stamped.count !== 1) return;
    await appendIncidentEntryWithin(tx, {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      incidentId,
      type: 'NOTIFIED',
      actor: 'system:incident-notify',
      data: { status: incident.status, version: incident.version },
      now,
    });
  });
}
