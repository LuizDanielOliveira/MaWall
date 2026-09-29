import type { Prisma } from '@prisma/client';
import { ACTIVE_INCIDENT_STATUSES } from './delivery-incident';

/**
 * AS OCORRENCIAS ATIVAS NO INSTANTANEO DA CENTRAL (Entregas V3 4.8).
 *
 * O instantaneo (`GET /delivery/overview` e `/map-snapshot`) leva o RESUMO das
 * ocorrencias ativas da filial: a pilula da doca ("N ocorrencias"), os chips do
 * cartao de corrida e a ordem da doca (a corrida com ocorrencia nao vista vem
 * primeiro) leem daqui, sem uma consulta por cartao. O detalhe (nota, fio,
 * instrucao) continua em `GET /delivery/incidents/:id`, que so o painel sob
 * demanda pede.
 *
 * SO IDS, CODIGOS E CARIMBOS. Nada de texto livre (nota do motoboy, instrucao
 * da loja): o instantaneo vai para todo mundo com `delivery.view` a cada
 * aviso, e o texto mora na linha e no fio (D10).
 *
 * `version` viaja para o painel saber quando reler o detalhe: o aviso
 * `delivery.incident.updated` ja relê o instantaneo (prefixo `delivery.`), e a
 * versao nova e o que diz ao painel aberto que a ocorrencia mudou — zero byte
 * no roteador de tempo real.
 */

/** Quantas linhas o instantaneo carrega (as mais novas); o total vem a parte. */
export const OVERVIEW_INCIDENT_ROWS = 100;

export type DeliveryIncidentBrief = {
  id: string;
  kind: string;
  severity: string;
  status: string;
  deliveryId: string | null;
  runId: string | null;
  createdAt: string;
  seenAt: string | null;
  version: number;
};

export type DeliveryIncidentOverview = {
  /** Quantas ocorrencias ativas a filial tem agora (todas, nao so as linhas). */
  openCount: number;
  items: DeliveryIncidentBrief[];
};

type Scope = { tenantId: string; branchId: string };

export async function readActiveIncidentOverview(
  db: Pick<Prisma.TransactionClient, 'deliveryIncident'>,
  scope: Scope,
): Promise<DeliveryIncidentOverview> {
  const [openCount, rows] = await Promise.all([
    db.deliveryIncident.count({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        status: { in: [...ACTIVE_INCIDENT_STATUSES] },
      },
    }),
    db.deliveryIncident.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        status: { in: [...ACTIVE_INCIDENT_STATUSES] },
      },
      select: {
        id: true,
        kind: true,
        severity: true,
        status: true,
        deliveryId: true,
        runId: true,
        createdAt: true,
        seenAt: true,
        version: true,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: OVERVIEW_INCIDENT_ROWS,
    }),
  ]);
  return {
    openCount,
    items: rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      severity: row.severity,
      status: row.status,
      deliveryId: row.deliveryId,
      runId: row.runId,
      createdAt: row.createdAt.toISOString(),
      seenAt: row.seenAt?.toISOString() ?? null,
      version: row.version,
    })),
  };
}
