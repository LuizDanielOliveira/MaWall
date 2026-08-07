import type {
  IntegrationAuthorityMode,
  IntegrationConnectionStatus,
} from '@prisma/client';
import {
  resolveAuthority,
  type AuthorityDecision,
  type AuthorityPolicyInput,
} from './integration-authority';

/**
 * Kill switch granular provider x capability x tenant (INT-KERNEL-001).
 *
 * Antes deste modulo o "pause" existia em DUAS meias-verdades que nao se
 * falavam: o status da conexao (PAUSED/DISCONNECTED) parava a SINCRONIZACAO,
 * e a matriz de autoridade (IntegrationAuthorityPolicy) decidia os EFEITOS —
 * mas cada servico consultava uma das duas, raramente as duas. O buraco
 * pratico: rebaixar a politica para modo espelho NAO congelava os comandos ja
 * enfileirados no diario (o drain os enviava mesmo assim), e as escritas de
 * merchant (pausar loja, horarios) nao consultavam politica nenhuma.
 *
 * Este modulo e a decisao UNICA: status vivo E autoridade concedida, por
 * capability. Quem produz efeito — drain de comandos, materializacao,
 * escrita de merchant — pergunta aqui, com o MESMO vocabulario, e a resposta
 * carrega o motivo auditavel da negativa.
 *
 * A funcao e PURA de proposito: o chamador diz qual status e qual politica
 * valem no instante da decisao (dentro da transacao dele, quando houver), e o
 * teste prova a matriz inteira sem banco. `loadKillSwitchInput` e o leitor
 * padrao para quem esta fora de uma transacao que ja tenha os dados.
 */

/** Status em que a conexao esta VIVA para qualquer trabalho de integracao. */
export const LIVE_CONNECTION_STATUSES = ['ACTIVE', 'DEGRADED'] as const;

export function isConnectionLive(
  status: IntegrationConnectionStatus | null | undefined,
): boolean {
  return (LIVE_CONNECTION_STATUSES as readonly string[]).includes(status ?? '');
}

/**
 * As capacidades que o kill switch governa — uma por tipo de efeito.
 *
 * `MIRROR` (ler o parceiro e espelhar) e a unica que a matriz de autoridade
 * sempre permite; ainda assim ela passa por aqui porque conexao pausada nao
 * espelha. As cinco do meio sao os efeitos locais da matriz; COMMAND_PROVIDER
 * e a escrita NO provedor (aceitar pedido, pausar loja, publicar catalogo).
 */
export const INTEGRATION_EFFECT_CAPABILITIES = [
  'MIRROR',
  'MATERIALIZE_ORDER',
  'STOCK_EFFECTS',
  'KITCHEN_TICKETS',
  'BILLING',
  'FISCAL',
  'COMMAND_PROVIDER',
] as const;

export type IntegrationEffectCapability =
  (typeof INTEGRATION_EFFECT_CAPABILITIES)[number];

export type KillSwitchInput = {
  /** `null` = conexao nao encontrada (ja removida): tudo negado. */
  status: IntegrationConnectionStatus | null;
  /** Linha da matriz de autoridade, ou `null` quando ninguem decidiu. */
  policy: AuthorityPolicyInput | null;
};

export type KillSwitchDecision = {
  allowed: boolean;
  capability: IntegrationEffectCapability;
  /**
   * Codigo auditavel do motivo. Vem de `AUTHORITY_REASONS` quando a decisao
   * foi da matriz, ou de `kill_switch_connection_*` quando foi o status.
   * Negativa sem motivo vira "o sistema nao quis" — que ninguem investiga.
   */
  reason: string;
  /** A decisao completa da matriz, para quem precisa de mais de um flag. */
  authority: AuthorityDecision;
};

const CAPABILITY_FLAG: Record<
  Exclude<IntegrationEffectCapability, 'MIRROR'>,
  keyof Pick<
    AuthorityDecision,
    | 'mayMaterializeOrder'
    | 'mayApplyStockEffects'
    | 'mayCreateKitchenTickets'
    | 'mayCreateBilling'
    | 'mayIssueFiscal'
    | 'mayCommandProvider'
  >
> = {
  MATERIALIZE_ORDER: 'mayMaterializeOrder',
  STOCK_EFFECTS: 'mayApplyStockEffects',
  KITCHEN_TICKETS: 'mayCreateKitchenTickets',
  BILLING: 'mayCreateBilling',
  FISCAL: 'mayIssueFiscal',
  COMMAND_PROVIDER: 'mayCommandProvider',
};

/** Motivo de negativa por status, no mesmo formato dos AUTHORITY_REASONS. */
function statusReason(status: IntegrationConnectionStatus | null): string {
  return `kill_switch_connection_${(status ?? 'missing').toLowerCase()}`;
}

/**
 * Decisao de autoridade JA FILTRADA pelo status da conexao.
 *
 * Conexao fora do ar nega todos os efeitos independentemente da matriz —
 * inclusive numa linha SOR completa. `mayMirror` continua `true` por contrato
 * de tipo (`AuthorityDecision`), mas `resolveKillSwitch('MIRROR')` nega
 * espelho de conexao morta; quem consome a decisao crua esta DENTRO de um
 * fluxo que ja provou a conexao viva (persistPage a re-verifica na mesma
 * transacao).
 */
export function effectAuthorityDecision(
  input: KillSwitchInput,
): AuthorityDecision {
  const authority = resolveAuthority(input.policy);
  if (isConnectionLive(input.status)) return authority;
  return {
    mode: authority.mode,
    mayMirror: true,
    mayMaterializeOrder: false,
    mayApplyStockEffects: false,
    mayCreateKitchenTickets: false,
    mayCreateBilling: false,
    mayIssueFiscal: false,
    mayCommandProvider: false,
    reason: statusReason(input.status),
  };
}

/**
 * A decisao do kill switch para UMA capability.
 *
 * Ordem das negativas: status primeiro, matriz depois. O motivo reflete quem
 * negou — "pausada pelo operador" e "matriz nao concede" pedem reacoes
 * diferentes de quem investiga.
 */
export function resolveKillSwitch(
  input: KillSwitchInput,
  capability: IntegrationEffectCapability,
): KillSwitchDecision {
  const authority = resolveAuthority(input.policy);
  if (!isConnectionLive(input.status)) {
    return {
      allowed: false,
      capability,
      reason: statusReason(input.status),
      authority: effectAuthorityDecision(input),
    };
  }
  if (capability === 'MIRROR') {
    return { allowed: true, capability, reason: authority.reason, authority };
  }
  const allowed = authority[CAPABILITY_FLAG[capability]];
  return { allowed, capability, reason: authority.reason, authority };
}

/**
 * O minimo de banco que o leitor padrao precisa — estrutural de proposito,
 * para servir `PrismaService`, `Prisma.TransactionClient` e os doubles de
 * teste sem importar nenhum dos tres.
 */
export type KillSwitchReader = {
  integrationConnection: {
    findUnique(args: {
      where: { id: string; tenantId: string };
      select: { status: true };
    }): Promise<{ status: IntegrationConnectionStatus } | null>;
  };
  integrationAuthorityPolicy: {
    findUnique(args: {
      where: {
        connectionId_entityType: {
          connectionId: string;
          entityType: 'ORDER';
        };
        tenantId: string;
      };
    }): Promise<
      | (AuthorityPolicyInput & {
          authorityMode: IntegrationAuthorityMode;
        })
      | null
    >;
  };
};

export type KillSwitchScope = { tenantId: string; connectionId: string };

/**
 * Le status + politica ORDER da conexao, escopados ao tenant.
 *
 * Leitura FRESCA de proposito: o chamador tipico (drain de comandos) recebeu a
 * conexao eleita minutos antes, e o kill switch existe exatamente para que um
 * pause ou um rebaixamento de politica no meio do caminho venca a eleicao.
 */
export async function loadKillSwitchInput(
  db: KillSwitchReader,
  scope: KillSwitchScope,
): Promise<KillSwitchInput> {
  const [connection, policy] = await Promise.all([
    db.integrationConnection.findUnique({
      where: { id: scope.connectionId, tenantId: scope.tenantId },
      select: { status: true },
    }),
    db.integrationAuthorityPolicy.findUnique({
      where: {
        connectionId_entityType: {
          connectionId: scope.connectionId,
          entityType: 'ORDER',
        },
        tenantId: scope.tenantId,
      },
    }),
  ]);
  return { status: connection?.status ?? null, policy };
}
