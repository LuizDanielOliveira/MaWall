import type { RealtimeService } from '../../realtime/realtime.service';

/**
 * EVENTOS DE REVISAO DA SINAPSE — o que o painel escuta e o servidor nunca
 * dizia.
 *
 * Desde 05/09/2026 (#206) o roteador de consultas do painel
 * (`apps/web/src/realtime/realtime-query-router.ts`) deixou de invalidar as
 * consultas materializadas da Sinapse (perfil, previsao, estoque, aprendizado,
 * economia, episodios, iniciativa, autonomia, avaliacao) a cada evento
 * operacional — eram consultas pesadas refeitas a cada pedido — e passou a
 * esperar estes eventos de revisao. So que nenhum servico do servidor os
 * emitia: os paineis so atualizavam com F5 ou no proximo poll (5 min).
 *
 * Cada emissor chama `emitAiRevision` logo depois da escrita que muda a
 * materializacao. `RealtimeService.emitToBranch` adia a emissao para depois
 * do commit quando ha transacao ativa, entao chamar de dentro de um
 * `$transaction` e seguro; e `branchEventPermissions` roteia `ai.*` para a
 * sala de `report.view`, a mesma permissao que guarda as rotas lidas.
 *
 * O `RealtimeService` e opcional nos construtores dos emissores: os specs
 * unitarios os constroem sem ele, e sem ele o evento simplesmente nao sai.
 */
export const AI_REVISION_EVENTS = Object.freeze({
  profileUpdated: 'ai.profile.updated',
  forecastUpdated: 'ai.forecast.updated',
  stockUpdated: 'ai.stock.updated',
  feedbackRecorded: 'ai.feedback.recorded',
  outcomeObserved: 'ai.outcome.observed',
  episodeCreated: 'ai.episode.created',
  initiativeUpdated: 'ai.initiative.updated',
  autonomyUpdated: 'ai.autonomy.updated',
  learningUpdated: 'ai.learning.updated',
} as const);

export type AiRevisionEvent =
  (typeof AI_REVISION_EVENTS)[keyof typeof AI_REVISION_EVENTS];

export function emitAiRevision(
  realtime: Pick<RealtimeService, 'emitToBranch'> | null | undefined,
  tenantId: string,
  branchId: string | null | undefined,
  event: AiRevisionEvent,
  data: Record<string, unknown> = {},
  now: Date = new Date(),
): void {
  if (!realtime || !branchId) return;
  realtime.emitToBranch(tenantId, branchId, event, {
    ...data,
    recordedAt: now.toISOString(),
  });
}
