/**
 * As formas que `/owner/*` devolve: copia, campo a campo, do contrato do
 * cliente (`apps/web/src/dono/contract.ts`, parte "servidor"). O cliente e
 * escrito contra aquele arquivo; mudar um nome aqui sem mudar la quebra o app
 * do dono em silencio. O spec `owner-contract.spec.ts` le os dois arquivos e
 * compara os nomes dos campos.
 */

export type ChannelKey = 'online' | 'ifood' | 'ninetynine';
export type ChannelState = 'open' | 'paused' | 'closed' | 'offline' | 'unknown';
export type StoreId = string;
export type Iso = string;

export const CHANNEL_KEYS: readonly ChannelKey[] = [
  'online',
  'ifood',
  'ninetynine',
];

/** A loja sem marca (pedidos e conexoes sem marca). */
export const MAIN_STORE_ID = 'main';

export type OwnerCan = {
  sales: boolean;
  orders: boolean;
  menu: boolean;
  menuEdit: boolean;
  stores: boolean;
  storesPause: boolean;
  partnerPause: boolean;
  alerts: boolean;
  alertsAct: boolean;
  settings: boolean;
};

export type OwnerBootstrap = {
  serverTime: Iso;
  appVersion: string;
  user: { id: string; name: string; email: string };
  branch: { id: string; name: string };
  region: { timeZone: string; currency: string; locale: string };
  can: OwnerCan;
  brands: Array<{
    id: string;
    name: string;
    logoUrl: string | null;
    isActive: boolean;
  }>;
};

export type OwnerStoreIssue = {
  storeId: StoreId;
  storeName: string;
  channel: ChannelKey;
  state: Exclude<ChannelState, 'open'>;
  until: Iso | null;
  since: Iso | null;
  byName: string | null;
};

export type OwnerNeedKind =
  | 'partner_store_closed'
  | 'late_order'
  | 'low_stock'
  | 'cash_difference'
  | 'other';

export type OwnerNeed = {
  id: string;
  kind: OwnerNeedKind;
  severity: 'critical' | 'warning' | 'info';
  title: string;
  detail: string;
  since: Iso;
  target: { type: 'store' | 'order' | 'product' | 'alert'; id: string };
};

export type OwnerHome = {
  asOf: Iso;
  day: string;
  open: {
    state: 'open' | 'closed' | 'unknown';
    opensAt: Iso | null;
    closesAt: Iso | null;
  };
  stores: { selling: number; total: number; issues: OwnerStoreIssue[] };
  need: { open: number; top: OwnerNeed[] };
  sales: {
    revenueCents: number;
    orders: number;
    avgTicketCents: number;
    cancelled: number;
    compare: {
      label: string;
      untilNowCents: number;
      totalCents: number;
    } | null;
    hours: Array<{ h: Iso; cents: number; orders: number }>;
  };
  live: { active: number; late: number };
  hot: Array<{
    productId: string;
    name: string;
    thumbUrl: string | null;
    qty: number;
  }>;
  yesterday: {
    revenueCents: number;
    orders: number;
    compareCents: number;
  } | null;
};

export type OwnerStoreChannel = {
  key: ChannelKey;
  state: ChannelState;
  until: Iso | null;
  since: Iso | null;
  byName: string | null;
  canPause: boolean;
  canReopen: boolean;
  note: string | null;
};

export type OwnerStore = {
  id: StoreId;
  name: string;
  logoUrl: string | null;
  channels: OwnerStoreChannel[];
};

export type OwnerStores = {
  asOf: Iso;
  stores: OwnerStore[];
  closesAt: Iso | null;
};

export type OwnerWriteResultRow = {
  storeId: StoreId;
  channel: ChannelKey;
  ok: boolean;
  state: ChannelState;
  until: Iso | null;
  error: { code: string; message: string } | null;
};

export type OwnerStoreWriteResult = {
  results: OwnerWriteResultRow[];
  stores: OwnerStores;
};
