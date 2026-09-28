import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import {
  appendIncidentEntryWithin,
  lockIncidentsWithin,
  type IncidentNotice,
} from './delivery-incident-write';

type Scope = { tenantId: string; branchId: string };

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
  ) {}

  /**
   * Avisa a Central das ocorrencias que um comando abriu, repetiu ou mudou. Com
   * transacao ambiente (o kernel), o aviso e pendurado para DEPOIS do commit —
   * um rollback nao deixa aviso de pe; sem ela, a transacao do chamador ja
   * commitou e o aviso sai agora.
   */
  async notify(scope: Scope, notices: readonly IncidentNotice[]) {
    const latest = new Map<string, IncidentNotice>();
    for (const notice of notices) {
      const seen = latest.get(notice.incidentId);
      if (!seen || notice.version >= seen.version) {
        latest.set(notice.incidentId, notice);
      }
    }
    if (latest.size === 0) return;
    const items = [...latest.values()];
    if (this.prisma.hasAmbientTransaction()) {
      this.prisma.deferAfterCommit(() => this.emitAndStamp(scope, items));
      return;
    }
    await this.emitAndStamp(scope, items);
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
