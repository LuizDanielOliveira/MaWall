import type { BillStatus } from '../../lib/api';

export type BillingPeriod = 'today' | '24h' | '7d';

/*
 * OS DOIS RECORTES DA CONTA.
 *
 * `live` e a FILA — toda conta viva da filial, sem janela de data. `closed` e o
 * HISTORICO, e la a janela e pela data de FECHAMENTO (`closedAt`), que e a
 * coluna que a pergunta usa. Ate 17/09/2026 havia um recorte so, por
 * `createdAt`, e ele respondia as duas perguntas errado: escondia da fila a
 * conta aberta ha 62 dias e contava como "fechada no periodo" a conta que so
 * tinha sido ABERTA no periodo.
 */
export type BillingScope = 'live' | 'closed';
export type BillingSortMode =
  | 'recent'
  | 'oldest'
  | 'highest'
  | 'lowest'
  | 'remaining'
  | 'table'
  | 'status';

export type BillingFilters = {
  scope: BillingScope;
  status: 'ALL' | BillStatus;
  tableId: string;
  period: BillingPeriod;
  search: string;
  sort: BillingSortMode;
};

export type BillTimelineEntry = {
  id: string;
  at: string;
  label: string;
  detail?: string;
  tone?: 'neutral' | 'info' | 'warning' | 'success' | 'danger';
};

export type BillWorkflowState = {
  state: BillStatus;
  title: string;
  description: string;
  primaryAction:
    | 'request-payment'
    | 'register-payment'
    | 'close-bill'
    | 'close-session'
    | null;
  blockedReasons: string[];
};
