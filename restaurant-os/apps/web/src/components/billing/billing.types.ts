import type { BillStatus } from '../../lib/api';

export type BillingPeriod = 'today' | '24h' | '7d';
export type BillingSortMode =
  | 'recent'
  | 'oldest'
  | 'highest'
  | 'lowest'
  | 'remaining'
  | 'table'
  | 'status';

export type BillingFilters = {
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
