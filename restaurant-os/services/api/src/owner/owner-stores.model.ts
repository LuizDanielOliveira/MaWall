import { IntegrationConnectionStatus } from '@prisma/client';
import {
  isMawallPauseDescription,
  type MerchantInterruption,
} from '../integrations/channel-merchant.service';
import type { StorePartnerState } from '../public-store/storefront-stores.service';
import { NOTE } from './owner-text';
import {
  MAIN_STORE_ID,
  type ChannelKey,
  type ChannelState,
  type OwnerCan,
  type OwnerStore,
  type OwnerStoreChannel,
  type OwnerStoreIssue,
} from './owner.types';

/**
 * A MATRIZ LOJA x CANAL DO APP DO DONO, EM REGRA PURA.
 *
 * Quem le e o servico: as marcas e as pausas da loja online (banco), o estado
 * de cada conexao no parceiro (`ChannelMerchantService`, com o cache e o
 * escopo dele, pela MESMA regra `partnerStateOf` da central por loja), as
 * pausas vivas do parceiro e a trilha de auditoria das pausas. Aqui nada vai
 * ao banco nem a rede.
 *
 * `since`/`byName` so saem quando o dado EXISTE: a linha de auditoria da
 * pausa (quem e quando) ou o inicio que o proprio parceiro informou. Sem
 * prova, `null` — nunca "por voce" de brinde.
 */

/** As conexoes que podem estar vendendo (a mesma lista da central por loja). */
export const LIVE_CONNECTION_STATUSES: readonly IntegrationConnectionStatus[] =
  [IntegrationConnectionStatus.ACTIVE, IntegrationConnectionStatus.DEGRADED];

/** O canal do app que cada parceiro alimenta; outro provedor nao aparece. */
export const PROVIDER_CHANNEL: Readonly<
  Record<string, Exclude<ChannelKey, 'online'>>
> = { ifood: 'ifood', 'ninetynine-food': 'ninetynine' };

/** As acoes de auditoria que gravam QUEM pausou a loja online. */
export const ONLINE_PAUSE_ACTIONS = {
  brand: 'storefront.brand_paused',
  main: 'storefront.main_store_paused',
  branch: 'storefront.paused',
} as const;

/** As acoes de auditoria que gravam QUEM criou uma pausa no parceiro. */
export const PARTNER_PAUSE_ACTIONS = {
  connection: 'channel_merchant.interruption_created',
  stores: 'storefront.brand_partner_stores_closed',
} as const;

export const PAUSE_AUDIT_ACTIONS: readonly string[] = [
  ONLINE_PAUSE_ACTIONS.brand,
  ONLINE_PAUSE_ACTIONS.main,
  ONLINE_PAUSE_ACTIONS.branch,
  PARTNER_PAUSE_ACTIONS.connection,
  PARTNER_PAUSE_ACTIONS.stores,
];

export type StoreConnection = {
  id: string;
  publicId: string;
  provider: string;
  brandId: string | null;
  status: IntegrationConnectionStatus;
  partner: StorePartnerState;
  /** As pausas do parceiro (lista crua normalizada); `null` = nao se sabe. */
  interruptions: MerchantInterruption[] | null;
};

export type StoreBrandRow = {
  id: string;
  name: string;
  logoUrl: string | null;
  isActive: boolean;
  publicPausedUntil: Date | null;
};

export type PauseAuditRow = {
  action: string;
  entity: string;
  entityId: string | null;
  userId: string | null;
  after: unknown;
  createdAt: Date;
};

export type StoresInput = {
  now: Date;
  can: OwnerCan;
  /** A loja online existe neste ambiente (`PUBLIC_STOREFRONT`). */
  onlineEnabled: boolean;
  /** A agenda da loja agora, sem contar pausa. */
  schedule: 'open' | 'closed';
  branchId: string;
  branchName: string;
  branchPausedUntil: Date | null;
  mainPausedUntil: Date | null;
  /** Na ordem da casa (criacao). */
  brands: StoreBrandRow[];
  connections: StoreConnection[];
  /** Da mais nova para a mais velha. */
  audit: PauseAuditRow[];
  userNames: ReadonlyMap<string, string>;
};

/** O que a escrita e a leitura precisam saber de cada loja. */
export type StoreFrame = {
  id: string;
  name: string;
  logoUrl: string | null;
  brandId: string | null;
  active: boolean;
};

const RANK: Record<ChannelState, number> = {
  paused: 5,
  closed: 4,
  unknown: 3,
  offline: 2,
  open: 1,
};

function future(value: Date | null, now: Date): Date | null {
  return value && value.getTime() > now.getTime() ? value : null;
}

function laterOf(a: Date | null, b: Date | null): Date | null {
  if (!a) return b;
  if (!b) return a;
  return a.getTime() >= b.getTime() ? a : b;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * As lojas, na ordem do app: marcas ligadas (ordem da casa), a loja sem marca
 * quando ela existe como loja (conexao sem marca, casa sem marca ligada ou
 * pausa viva nela) e, por ultimo, as marcas desligadas, so para ver.
 */
export function storeFrames(input: StoresInput): StoreFrame[] {
  const active = input.brands.filter((brand) => brand.isActive);
  const inactive = input.brands.filter((brand) => !brand.isActive);
  const frames: StoreFrame[] = active.map((brand) => ({
    id: brand.id,
    name: brand.name,
    logoUrl: brand.logoUrl,
    brandId: brand.id,
    active: true,
  }));
  const mainHasConnections = input.connections.some(
    (connection) =>
      connection.brandId === null &&
      PROVIDER_CHANNEL[connection.provider] !== undefined,
  );
  if (
    mainHasConnections ||
    active.length === 0 ||
    future(input.mainPausedUntil, input.now) !== null
  ) {
    frames.push({
      id: MAIN_STORE_ID,
      name: input.branchName,
      logoUrl: null,
      brandId: null,
      active: true,
    });
  }
  for (const brand of inactive) {
    frames.push({
      id: brand.id,
      name: brand.name,
      logoUrl: brand.logoUrl,
      brandId: brand.id,
      active: false,
    });
  }
  return frames;
}

/** As conexoes de um canal de parceiro numa loja. */
export function connectionsOf(
  input: Pick<StoresInput, 'connections'>,
  frame: Pick<StoreFrame, 'brandId'>,
  channel: Exclude<ChannelKey, 'online'>,
): StoreConnection[] {
  return input.connections.filter(
    (connection) =>
      connection.brandId === frame.brandId &&
      PROVIDER_CHANNEL[connection.provider] === channel,
  );
}

export function buildStores(input: StoresInput): OwnerStore[] {
  return storeFrames(input).map((frame) => {
    const channels: OwnerStoreChannel[] = [];
    if (input.onlineEnabled) channels.push(onlineChannel(frame, input));
    for (const key of ['ifood', 'ninetynine'] as const) {
      const connections = connectionsOf(input, frame, key);
      if (connections.length === 0) continue;
      channels.push(partnerChannel(key, connections, frame, input));
    }
    return {
      id: frame.id,
      name: frame.name,
      logoUrl: frame.logoUrl,
      channels,
    };
  });
}

/** A pausa da loja online que vale agora para a loja (a propria e a de todas). */
export function onlinePauseOf(
  frame: Pick<StoreFrame, 'brandId'>,
  input: Pick<
    StoresInput,
    'now' | 'brands' | 'mainPausedUntil' | 'branchPausedUntil'
  >,
) {
  const own = future(
    frame.brandId
      ? (input.brands.find((brand) => brand.id === frame.brandId)
          ?.publicPausedUntil ?? null)
      : input.mainPausedUntil,
    input.now,
  );
  const branch = future(input.branchPausedUntil, input.now);
  return { own, branch, until: laterOf(own, branch) };
}

function onlineChannel(
  frame: StoreFrame,
  input: StoresInput,
): OwnerStoreChannel {
  const base = {
    key: 'online' as const,
    since: null,
    byName: null,
    until: null,
  };
  if (!frame.active) {
    return {
      ...base,
      state: 'offline',
      canPause: false,
      canReopen: false,
      note: NOTE.onlineOff,
    };
  }
  const pause = onlinePauseOf(frame, input);
  if (pause.until) {
    const branchWins =
      pause.branch !== null &&
      (pause.own === null || pause.branch.getTime() >= pause.own.getTime());
    const proof = branchWins
      ? findAudit(
          input.audit,
          (row) =>
            row.action === ONLINE_PAUSE_ACTIONS.branch &&
            row.entityId === input.branchId &&
            auditedUntil(row) === pause.branch?.toISOString(),
        )
      : findAudit(
          input.audit,
          (row) =>
            row.action ===
              (frame.brandId
                ? ONLINE_PAUSE_ACTIONS.brand
                : ONLINE_PAUSE_ACTIONS.main) &&
            row.entityId === (frame.brandId ?? input.branchId) &&
            auditedUntil(row) === pause.own?.toISOString(),
        );
    return {
      ...base,
      state: 'paused',
      until: pause.until.toISOString(),
      since: proof?.createdAt.toISOString() ?? null,
      byName: nameOf(proof, input.userNames),
      canPause: input.can.storesPause,
      canReopen: input.can.storesPause,
      note: branchWins ? NOTE.onlineAllTogether : null,
    };
  }
  const closed = input.schedule === 'closed';
  return {
    ...base,
    state: closed ? 'closed' : 'open',
    canPause: input.can.storesPause,
    canReopen: false,
    note: closed ? NOTE.onlineOutsideHours : null,
  };
}

/** O que uma conexao diz, ja com a prova de quem pausou. */
export type ConnectionView = {
  state: ChannelState;
  until: string | null;
  since: string | null;
  byName: string | null;
  /** Ha pausa viva criada pelo MaWall (descricao-base ou auditoria). */
  ours: boolean;
  /** Ha pausa viva que NAO e do MaWall. */
  external: boolean;
  /** Pausa do proprio parceiro que nao reabre pela API. */
  penalty: boolean;
  /** As pausas vivas, com a marca de quem e. */
  live: Array<MerchantInterruption & { ours: boolean }>;
};

export function livePauses(
  interruptions: readonly MerchantInterruption[],
  nowMs: number,
): MerchantInterruption[] {
  return interruptions.filter((pause) => {
    const start = pause.start ? Date.parse(pause.start) : NaN;
    const end = pause.end ? Date.parse(pause.end) : NaN;
    return (
      (!Number.isFinite(start) || start <= nowMs) &&
      (!Number.isFinite(end) || end > nowMs)
    );
  });
}

export function connectionView(
  connection: StoreConnection,
  input: Pick<StoresInput, 'now' | 'audit' | 'userNames'>,
): ConnectionView {
  const empty = {
    until: null,
    since: null,
    byName: null,
    ours: false,
    external: false,
    penalty: false,
    live: [],
  };
  if (
    !LIVE_CONNECTION_STATUSES.includes(connection.status) ||
    connection.partner.reason === 'CONNECTION_NOT_LIVE'
  ) {
    return { ...empty, state: 'offline' };
  }
  const partner = connection.partner;
  if (partner.state === 'OPEN') return { ...empty, state: 'open' };
  if (partner.state === 'CLOSED') return { ...empty, state: 'closed' };
  if (partner.state === 'UNKNOWN') return { ...empty, state: 'unknown' };

  const nowMs = input.now.getTime();
  const proofOf = (pause: MerchantInterruption) =>
    findAudit(input.audit, (row) => auditCreated(row, connection, pause.id));
  if (!connection.interruptions) {
    // Sem a lista, so a descricao da pausa mais longa decide.
    const ours = isMawallPauseDescription(partner.pauseDescription ?? '');
    return {
      ...empty,
      state: 'paused',
      until: partner.pausedUntil,
      ours,
      external: !ours,
    };
  }
  const live = livePauses(connection.interruptions, nowMs).map((pause) => ({
    ...pause,
    ours:
      isMawallPauseDescription(pause.description) || proofOf(pause) !== null,
  }));
  const top =
    [...live].sort(
      (a, b) =>
        (b.end ? Date.parse(b.end) : Infinity) -
        (a.end ? Date.parse(a.end) : Infinity),
    )[0] ?? null;
  const proof = top ? proofOf(top) : null;
  return {
    state: 'paused',
    until: top ? top.end : partner.pausedUntil,
    // Quem pausou: a auditoria (nossa) ou, na pausa de fora, o inicio que o
    // proprio parceiro informou. Sem nenhum dos dois, nulo.
    since: proof
      ? proof.createdAt.toISOString()
      : top && !top.ours
        ? top.start
        : null,
    byName: nameOf(proof, input.userNames),
    ours: live.some((pause) => pause.ours),
    external: live.some((pause) => !pause.ours),
    penalty: live.some((pause) => pause.reopenable === false),
    live,
  };
}

function partnerChannel(
  key: Exclude<ChannelKey, 'online'>,
  connections: StoreConnection[],
  frame: StoreFrame,
  input: StoresInput,
): OwnerStoreChannel {
  const views = connections.map((connection) =>
    connectionView(connection, input),
  );
  const top = views.reduce((a, b) => (RANK[b.state] > RANK[a.state] ? b : a));
  const paused = views.filter((view) => view.state === 'paused');
  const until =
    top.state === 'paused'
      ? paused.some((view) => view.until === null)
        ? null
        : paused
            .map((view) => view.until as string)
            .reduce((a, b) => (Date.parse(b) > Date.parse(a) ? b : a))
      : null;
  const ours = views.some((view) => view.ours);
  const external = views.some((view) => view.external);
  const penalty = views.some((view) => view.penalty);
  const allowed = input.can.partnerPause && frame.active;
  const canPause =
    allowed &&
    (top.state === 'open' ||
      top.state === 'unknown' ||
      (top.state === 'paused' && !external && !penalty));
  const canReopen = allowed && top.state === 'paused' && ours;
  return {
    key,
    state: top.state,
    until,
    since: top.since,
    byName: top.byName,
    canPause,
    canReopen,
    note: partnerNote(
      key,
      top.state,
      { ours, external, penalty },
      frame,
      input,
    ),
  };
}

function partnerNote(
  key: Exclude<ChannelKey, 'online'>,
  state: ChannelState,
  flags: { ours: boolean; external: boolean; penalty: boolean },
  frame: StoreFrame,
  input: StoresInput,
): string | null {
  if (!frame.active) return NOTE.onlineOff;
  if (state === 'closed') return NOTE.partnerClosed(key);
  if (state === 'offline') return NOTE.partnerOff(key);
  if (state === 'unknown') return NOTE.partnerSilent(key);
  if (state === 'paused' && flags.penalty) return NOTE.partnerPenalty(key);
  if (state === 'paused' && flags.external && !flags.ours) {
    return NOTE.pausedOutside(key);
  }
  if (input.can.storesPause && !input.can.partnerPause) {
    return NOTE.partnerNotAllowed(key);
  }
  if (key === 'ninetynine' && input.can.partnerPause) {
    return NOTE.ninetynineNoDeadline;
  }
  return null;
}

/** O que NAO esta vendendo, canal a canal (so lojas ligadas). */
export function storeIssues(
  stores: readonly OwnerStore[],
  frames: readonly StoreFrame[],
): OwnerStoreIssue[] {
  const activeIds = new Set(
    frames.filter((frame) => frame.active).map((frame) => frame.id),
  );
  return stores
    .filter((store) => activeIds.has(store.id))
    .flatMap((store) =>
      store.channels
        .filter((channel) => channel.state !== 'open')
        .map((channel) => ({
          storeId: store.id,
          storeName: store.name,
          channel: channel.key,
          state: channel.state as OwnerStoreIssue['state'],
          until: channel.until,
          since: channel.since,
          byName: channel.byName,
        })),
    );
}

/** Lojas ligadas e quantas tem ao menos um canal vendendo. */
export function sellingCount(
  stores: readonly OwnerStore[],
  frames: readonly StoreFrame[],
) {
  const activeIds = new Set(
    frames.filter((frame) => frame.active).map((frame) => frame.id),
  );
  const active = stores.filter((store) => activeIds.has(store.id));
  return {
    total: active.length,
    selling: active.filter((store) =>
      store.channels.some((channel) => channel.state === 'open'),
    ).length,
  };
}

function findAudit(
  rows: readonly PauseAuditRow[],
  predicate: (row: PauseAuditRow) => boolean,
): PauseAuditRow | null {
  return rows.find(predicate) ?? null;
}

function auditedUntil(row: PauseAuditRow): string | null {
  const until = record(row.after)?.until;
  return typeof until === 'string' ? until : null;
}

/** A linha de auditoria que CRIOU esta pausa nesta conexao. */
export function auditCreated(
  row: PauseAuditRow,
  connection: Pick<StoreConnection, 'id' | 'publicId'>,
  pauseId: string,
): boolean {
  const after = record(row.after);
  if (!after) return false;
  if (
    row.action === PARTNER_PAUSE_ACTIONS.connection &&
    row.entity === 'IntegrationConnection' &&
    row.entityId === connection.id
  ) {
    return after.interruptionId === pauseId;
  }
  if (
    row.action === PARTNER_PAUSE_ACTIONS.stores &&
    Array.isArray(after.stores)
  ) {
    return after.stores.some((entry) => {
      const store = record(entry);
      return (
        store?.publicId === connection.publicId &&
        store.interruptionId === pauseId
      );
    });
  }
  return false;
}

function nameOf(
  row: PauseAuditRow | null,
  names: ReadonlyMap<string, string>,
): string | null {
  if (!row?.userId) return null;
  return names.get(row.userId) ?? null;
}
