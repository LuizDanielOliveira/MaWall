/**
 * CONTRATO DA BASE DO APP DO DONO (v2).
 *
 * So tipos: a forma do que o servidor devolve em `/api/owner/*` e a assinatura
 * do que cada area do app oferece as outras. Quem constroi uma area programa
 * contra este arquivo; mudar algo aqui e decisao do arquiteto, nao de uma area.
 * A especificacao em prosa mora fora do repositorio (espec-base.md da v2).
 */

/* ------------------------------------------------------------ servidor */

export type ChannelKey = "online" | "ifood" | "ninetynine";
export type ChannelState = "open" | "paused" | "closed" | "offline" | "unknown";
export type StoreId = "main" | (string & {});
export type Iso = string;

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
  brands: Array<{ id: string; name: string; logoUrl: string | null; isActive: boolean }>;
};

export type OwnerStoreIssue = {
  storeId: StoreId;
  storeName: string;
  channel: ChannelKey;
  state: Exclude<ChannelState, "open">;
  until: Iso | null;
  since: Iso | null;
  byName: string | null;
};

export type OwnerNeedKind =
  | "partner_store_closed"
  | "late_order"
  | "low_stock"
  | "cash_difference"
  | "other";

export type OwnerNeed = {
  id: string;
  kind: OwnerNeedKind;
  severity: "critical" | "warning" | "info";
  title: string;
  detail: string;
  since: Iso;
  target: { type: "store" | "order" | "product" | "alert"; id: string };
};

export type OwnerHome = {
  asOf: Iso;
  /** Dia da loja no fuso dela, AAAA-MM-DD. */
  day: string;
  open: { state: "open" | "closed" | "unknown"; opensAt: Iso | null; closesAt: Iso | null };
  stores: { selling: number; total: number; issues: OwnerStoreIssue[] };
  need: { open: number; top: OwnerNeed[] };
  sales: {
    revenueCents: number;
    orders: number;
    avgTicketCents: number;
    cancelled: number;
    compare: { label: string; untilNowCents: number; totalCents: number } | null;
    hours: Array<{ h: Iso; cents: number; orders: number }>;
  };
  live: { active: number; late: number };
  hot: Array<{ productId: string; name: string; thumbUrl: string | null; qty: number }>;
  yesterday: { revenueCents: number; orders: number; compareCents: number } | null;
};

export type OwnerStoreChannel = {
  key: ChannelKey;
  state: ChannelState;
  until: Iso | null;
  since: Iso | null;
  byName: string | null;
  canPause: boolean;
  canReopen: boolean;
  /** Frase pronta para o dono quando o canal nao pode ser operado daqui. */
  note: string | null;
};

export type OwnerStore = {
  id: StoreId;
  name: string;
  logoUrl: string | null;
  channels: OwnerStoreChannel[];
};

export type OwnerStores = { asOf: Iso; stores: OwnerStore[]; closesAt: Iso | null };

export type OwnerPauseRequest =
  | { storeIds: StoreId[]; channels: ChannelKey[]; minutes: number }
  | { storeIds: StoreId[]; channels: ChannelKey[]; untilClose: true };

export type OwnerReopenRequest = { storeIds: StoreId[]; channels: ChannelKey[] };

export type OwnerStoreWriteResult = {
  results: Array<{
    storeId: StoreId;
    channel: ChannelKey;
    ok: boolean;
    state: ChannelState;
    until: Iso | null;
    error: { code: string; message: string } | null;
  }>;
  stores: OwnerStores;
};

/* ------------------------------------------------- entrada e partida (ENT) */

/**
 * `dono/boot/early.ts`: as duas leituras que saem ANTES do React montar.
 * Cada funcao devolve a mesma promessa em toda chamada; `null` quando a
 * partida nao disparou (ex.: sem sessao conhecida).
 */
export type EarlyReads = {
  bootstrap(): Promise<OwnerBootstrap> | null;
  home(): Promise<OwnerHome> | null;
};

/** `dono/boot/session.ts`. */
export type SessionApi = {
  /** Um refresh por vez, compartilhado. `false` = a sessao acabou de verdade. */
  refresh(): Promise<boolean>;
  signOut(): Promise<void>;
  /** Chamado quando a sessao acabou de verdade (nunca por erro de rede). */
  onLost(listener: () => void): () => void;
};

/** `dono/boot/lifecycle.ts`: um coordenador so para a volta ao app. */
export type LifecycleApi = {
  /** `listener` roda UMA vez por volta (visivel, pageshow ou online). */
  onResume(listener: () => void): () => void;
  /** Folha aberta segura a recarga por versao nova. */
  holdReload(reason: string): () => void;
};

/**
 * `dono/i18n/index.ts`. Cada area guarda os proprios textos (`texts.pt-BR.ts`
 * + `texts.en-US.ts` com as MESMAS chaves, conferidas pelo tipo) e cria o seu
 * `t` com `defineTexts`. Formatadores com `Intl` em cache por chave.
 */
export type TextVars = Record<string, string | number>;
export type I18nApi = {
  defineTexts<T extends Record<string, string>>(
    pt: T,
    en: () => Promise<{ default: T }>,
  ): (key: keyof T & string, vars?: TextVars) => string;
  setRegion(region: OwnerBootstrap["region"]): void;
  money(cents: number): string;
  moneyParts(cents: number): { symbol: string; whole: string; cents: string };
  count(value: number): string;
  /** HH:MM no fuso da loja. */
  clock(iso: Iso): string;
  /** "hoje", "ontem", "sexta", "13/11". */
  dayLabel(iso: Iso): string;
  /** "ha 12 min", "ha 2 h". */
  ago(iso: Iso, now?: number): string;
};
