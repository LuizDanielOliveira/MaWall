import type { StoreCard, StoresOverview } from "../../lib/storefront-admin-api";

/*
 * OS CANAIS NA BARRA DA TELA DE TUDO (27/11/2026).
 *
 * A loja recebe pedido por tres portas: a loja online (o link), o iFood e a
 * 99Food. O botao da loja mostrava so a primeira. Este modulo e a decisao
 * pura: junta o retrato das lojas (`GET /v1/storefront/stores/overview`) com a
 * pausa do link e diz, por canal, se esta recebendo, em pausa ou fechado, e o
 * que o botao escreve. Sem React e sem rede: `tudo-channels.test.mjs` prova.
 *
 * O que cada porta aceita HOJE no servidor (por isso as acoes diferem):
 *  - loja online: pausa com hora, ate 480 min (`PUT /v1/storefront/config/pause`);
 *  - iFood: pausa com hora por loja (interrupcao com inicio e fim);
 *  - 99Food: so fecha e reabre -- nao ha pausa com hora, e nada a reabre
 *    sozinha. Oferecer "Pausar 15 min" nela deixaria a loja fechada.
 */

export type ChannelKey = "link" | "ifood" | "ninetynine";

/** `unknown`: a conexao nao respondeu, entao nao se afirma nem aberto nem fechado. */
export type ChannelStatus = "open" | "paused" | "closed" | "unknown";

export type ChannelStore = {
  publicId: string;
  name: string;
  status: ChannelStatus;
  /** ISO do fim da pausa; `null` na pausa sem hora (99Food). */
  until: string | null;
};

export type ChannelState = {
  key: ChannelKey;
  status: ChannelStatus;
  /** O fim comum da pausa: `null` quando as lojas param em horas diferentes ou sem hora. */
  until: string | null;
  /** Lojas do parceiro (uma por marca). Vazio na loja online. */
  stores: ChannelStore[];
  /** Quantas lojas do canal estao em pausa (o canal pode estar pela metade). */
  pausedStores: number;
};

const PROVIDER: Record<string, ChannelKey> = {
  ifood: "ifood",
  "ninetynine-food": "ninetynine",
};

export const CHANNEL_ORDER: readonly ChannelKey[] = ["link", "ifood", "ninetynine"];

/** A 99Food nao tem pausa com hora: so fecha e reabre. */
export function channelTakesTimedPause(key: ChannelKey): boolean {
  return key !== "ninetynine";
}

function storeStatus(card: StoreCard, nowMs: number): ChannelStatus {
  const partner = card.partner;
  if (partner.state === "PAUSED") {
    // Pausa vencida que o parceiro ainda nao limpou do retrato: ja reabriu.
    if (partner.pausedUntil && Date.parse(partner.pausedUntil) <= nowMs) return "open";
    return "paused";
  }
  if (partner.state === "OPEN") return "open";
  if (partner.state === "CLOSED") return "closed";
  return "unknown";
}

/**
 * As pausas de tres marcas sao criadas uma depois da outra: os fins diferem
 * por segundos. Para a tela, "a mesma hora" e o mesmo MINUTO (o que o relogio
 * mostra); a hora devolvida e a mais cedo, a que vale para "volta as".
 */
export function sharedUntil(untils: ReadonlyArray<string | null>): string | null {
  if (untils.length === 0 || untils.some((until) => !until)) return null;
  const times = untils.map((until) => Date.parse(until as string));
  if (times.some(Number.isNaN)) return null;
  const minute = (time: number) => Math.floor(time / 60_000);
  if (!times.every((time) => minute(time) === minute(times[0]))) return null;
  return untils[times.indexOf(Math.min(...times))];
}

function commonUntil(stores: readonly ChannelStore[]): string | null {
  return sharedUntil(stores.filter((store) => store.status === "paused").map((store) => store.until));
}

function statusOf(stores: readonly ChannelStore[]): ChannelStatus {
  if (stores.some((store) => store.status === "paused")) return "paused";
  if (stores.some((store) => store.status === "open")) return "open";
  if (stores.every((store) => store.status === "closed")) return "closed";
  return "unknown";
}

/**
 * Os canais que existem nesta filial, na ordem da barra. A loja online entra
 * quando ha link; um parceiro entra quando ha pelo menos uma conexao dele.
 */
export function channelsFromOverview(input: {
  overview: StoresOverview | null | undefined;
  hasStorefront: boolean;
  /** Fim da pausa do link (`storefront-opening-hours`), ja filtrado pelo relogio. */
  linkPausedUntil: string | null;
  nowMs: number;
}): ChannelState[] {
  const out: ChannelState[] = [];
  if (input.hasStorefront) {
    const paused = Boolean(input.linkPausedUntil);
    out.push({
      key: "link",
      status: paused ? "paused" : "open",
      until: input.linkPausedUntil,
      stores: [],
      pausedStores: paused ? 1 : 0,
    });
  }
  const byKey = new Map<ChannelKey, ChannelStore[]>();
  for (const card of input.overview?.stores ?? []) {
    const key = PROVIDER[card.connection.provider];
    if (!key) continue;
    const status = storeStatus(card, input.nowMs);
    const list = byKey.get(key) ?? [];
    list.push({
      publicId: card.connection.publicId,
      name: card.connection.brandName ?? card.connection.displayName,
      status,
      until: status === "paused" ? card.partner.pausedUntil : null,
    });
    byKey.set(key, list);
  }
  for (const key of CHANNEL_ORDER) {
    const stores = byKey.get(key);
    if (!stores) continue;
    out.push({
      key,
      status: statusOf(stores),
      until: commonUntil(stores),
      stores,
      pausedStores: stores.filter((store) => store.status === "paused").length,
    });
  }
  return out;
}

/**
 * O que o botao da loja escreve. `kind` escolhe a frase (a tela traduz):
 *  - `open`: todos recebendo;
 *  - `allPaused`: todos em pausa, com a mesma hora (`until`) ou sem hora comum;
 *  - `one`: so um canal parado (`channel`);
 *  - `some`: dois ou mais parados, mas nao todos (`count`).
 * Canal `closed` (fora do horario do parceiro) ou `unknown` nao conta como
 * parado por nos: o botao nao acusa uma pausa que ninguem fez. Mas tambem nao
 * diz "recebendo" quando NENHUM canal recebe: ai e `idle`.
 */
export type ChannelPill =
  | { kind: "open" }
  | { kind: "idle" }
  | { kind: "allPaused"; until: string | null }
  | { kind: "one"; channel: ChannelKey; until: string | null }
  | { kind: "some"; count: number };

export function channelPill(channels: readonly ChannelState[]): ChannelPill {
  const paused = channels.filter((channel) => channel.status === "paused");
  if (paused.length === 0) {
    return channels.some((channel) => channel.status === "open") ? { kind: "open" } : { kind: "idle" };
  }
  if (paused.length === channels.length) {
    return { kind: "allPaused", until: sharedUntil(paused.map((channel) => channel.until)) };
  }
  if (paused.length === 1) return { kind: "one", channel: paused[0].key, until: paused[0].until };
  return { kind: "some", count: paused.length };
}

/** Os canais abertos que aceitam pausa com hora: o alvo do "Pausar 15 min". */
export function timedPauseTargets(channels: readonly ChannelState[]): ChannelKey[] {
  return channels
    .filter((channel) => channel.status === "open" && channelTakesTimedPause(channel.key))
    .map((channel) => channel.key);
}

/**
 * Depois de pausar, o parceiro leva alguns segundos para contar a mesma
 * historia. O retrato local ja mostra a pausa: quem pausou nao ve o canal
 * "recebendo" ate a proxima leitura.
 */
export function patchOverviewPause(
  overview: StoresOverview,
  publicIds: readonly string[],
  until: string | null,
  paused: boolean,
): StoresOverview {
  const ids = new Set(publicIds);
  return {
    ...overview,
    stores: overview.stores.map((card) =>
      ids.has(card.connection.publicId)
        ? {
            ...card,
            partner: {
              ...card.partner,
              state: paused ? "PAUSED" : "OPEN",
              pausedUntil: paused ? until : null,
            },
          }
        : card,
    ),
  };
}
