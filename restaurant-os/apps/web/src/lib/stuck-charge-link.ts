import { dashboardReportPath } from "./dashboard-route";
import { CHARGE_ATTENTION_KINDS, type ChargeAttentionKind } from "./api";

/**
 * O ENDERECO DE UMA COBRANCA PRESA — o fio entre a campainha e a linha.
 *
 * O alerta `PAYMENT_CHARGE_STUCK` carrega `metadata.attention` com a MESMA
 * chave que a listagem `GET /payments/charges` usa para classificar a linha
 * (`payments/payment-attention.query.ts`). Sem isso, o aviso diria "ha dinheiro
 * preso" e o operador teria de procurar qual — que e o estado que a rota de
 * leitura foi criada para acabar.
 *
 * Este modulo existe SEPARADO das duas telas de proposito: quem monta o link e
 * a central de alertas, quem o le e o extrato do gateway, e as duas vivem em
 * pedacos diferentes do app (o painel de relatorios e carregado sob demanda).
 * Com o formato do link escrito nos dois lados, um `?attention=` renomeado
 * continuaria compilando e a navegacao simplesmente cairia na lista inteira,
 * sem erro nenhum para acusar.
 */

/**
 * O TIPO DO ALERTA, escrito uma vez.
 *
 * Espelha `PAYMENT_CHARGE_STUCK` de `payments/payment-charges.service.ts`. E o
 * unico tipo de alerta cuja acao principal nao pertence ao alvo que o servidor
 * calcula: ele cai no modulo SYSTEM, e SYSTEM aponta de volta para a propria
 * central de ocorrencias.
 */
export const PAYMENT_CHARGE_STUCK_TYPE = "PAYMENT_CHARGE_STUCK";

/**
 * O ALERTA DE DISPUTA/CHARGEBACK (02/09/2026). Espelha `PAYMENT_CHARGE_DISPUTED`
 * de `operational-alerts/alert.constants.ts`. Carrega o MESMO
 * `metadata.attention` (`DISPUTE`) e o mesmo `entityId` (a cobranca), entao a
 * acao principal abre o extrato do gateway na linha certa pelo mesmo fio.
 */
export const PAYMENT_CHARGE_DISPUTED_TYPE = "PAYMENT_CHARGE_DISPUTED";

/** Os tipos de alerta cuja acao principal e abrir a cobranca no extrato. */
export function apontaParaCobranca(type: string): boolean {
  return (
    type === PAYMENT_CHARGE_STUCK_TYPE || type === PAYMENT_CHARGE_DISPUTED_TYPE
  );
}

/** A classe de dinheiro preso, na URL. Mesmo vocabulario do servidor. */
export const STUCK_KIND_PARAM = "attention";
/** A cobranca EXATA — o alerta sabe o id, e a tela rola ate a linha. */
export const STUCK_CHARGE_PARAM = "charge";

export function stuckChargeHref(
  kind: ChargeAttentionKind | null,
  chargeId?: string | null,
): string {
  const params = new URLSearchParams();
  if (kind) params.set(STUCK_KIND_PARAM, kind);
  if (chargeId) params.set(STUCK_CHARGE_PARAM, chargeId);
  const query = params.toString();
  return `${dashboardReportPath("gateway")}${query ? `?${query}` : ""}`;
}

/**
 * A classe escrita na URL, se for uma das conhecidas.
 *
 * Filtrar contra o vocabulario conhecido nao e paranoia: um `?attention=` com
 * lixo iria direto para a query string da API, e a rota responderia 400 — a
 * tela mostraria erro de rede para quem so digitou um link errado.
 */
export function stuckKindFromSearch(
  search: string,
): ChargeAttentionKind | null {
  const raw = new URLSearchParams(search).get(STUCK_KIND_PARAM);
  return CHARGE_ATTENTION_KINDS.find((kind) => kind === raw) ?? null;
}

/** O id da cobranca escrito na URL, quando o alerta apontou uma linha. */
export function stuckChargeIdFromSearch(search: string): string | null {
  const raw = new URLSearchParams(search).get(STUCK_CHARGE_PARAM);
  return raw && raw.trim().length > 0 ? raw : null;
}

/**
 * A CLASSE QUE O ALERTA CARREGA — lida do metadata, nunca adivinhada.
 *
 * `metadata` chega como `Record<string, unknown>`: o servidor o grava como JSON
 * livre e o cliente nao tem como prometer o formato. Um valor que nao esteja no
 * vocabulario vira `null` e o link abre a lista inteira, que continua sendo uma
 * resposta util — melhor do que um filtro inventado que devolve vazio e diz ao
 * operador que nao ha nada preso.
 */
export function stuckKindOfAlert(
  metadata: Record<string, unknown> | null,
): ChargeAttentionKind | null {
  const raw = metadata?.[STUCK_KIND_PARAM];
  return CHARGE_ATTENTION_KINDS.find((kind) => kind === raw) ?? null;
}
