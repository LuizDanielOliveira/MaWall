import { formatDateTime, formatMoney } from "@restaurant-os/money-core";
import type { SettingField, SettingGroup } from "../settings.config";

/*
 * O QUE A ABA GERAL CALCULA — funcoes puras, testadas sem React
 * (`settings-general.behavior.test.mjs`).
 *
 * As opcoes NAO sao uma segunda lista: saem do grupo "general" de
 * `settings.config.ts` (o mesmo que o formulario generico desenhava), com as
 * mesmas chaves de rotulo. O servidor aceita exatamente estas
 * (`SUPPORTED_TIME_ZONES`, `SUPPORTED_CURRENCIES`, `SUPPORTED_LOCALES`).
 *
 * Os campos chegam POR PROP de `SettingsCenter` (que ja le `settings.config`):
 * se este chunk importasse o modulo tambem, o Rolldown o tiraria do chunk de
 * Configuracoes para um chunk proprio — uma resposta a mais na rota e uma
 * entrada a mais na lista de pre-carga que TODA tela baixa (medido em
 * 06/10/2026: +29 bytes no fecho da entrada, que ja estava no teto).
 */
export type GeneralFields = {
  timezone: SettingField;
  currency: SettingField;
  locale: SettingField;
};

/** Os tres campos do grupo "general", na forma que a aba le. */
export function generalFieldsOf(
  groups: readonly SettingGroup[],
): GeneralFields {
  const rows = groups.find((group) => group.id === "general")?.rows ?? [];
  const pick = (key: "timezone" | "currency" | "locale") => {
    const field = rows.find((row) => row.key === key);
    if (!field) throw new Error(`SETTINGS_GENERAL_FIELD_MISSING:${key}`);
    return field;
  };
  return {
    timezone: pick("timezone"),
    currency: pick("currency"),
    locale: pick("locale"),
  };
}

export type Regional = { timeZone: string; currency: string; locale: string };

/** A chave do rotulo de uma opcao ("Sao Paulo (BRT)"), ou null se nao existe. */
export function optionLabelKey(
  field: SettingField,
  value: string | null | undefined,
): string | null {
  return (
    field.options?.find((option) => option.value === value)?.labelKey ?? null
  );
}

/*
 * O TEXTO FORMATADO E GUARDADO POR MINUTO. Abrir um painel redesenha o
 * Inicio, os cartoes e a previa, e cada um pedia a mesma hora e a mesma data
 * de novo — cada pedido construia um `Intl.DateTimeFormat`, e no Mac Intel
 * emulado (CPU 4x) eram dezenas por clique (medido em 10/10/2026: o primeiro
 * "abrir painel" levava 176 ms, teto 100). O relogio so muda no minuto: a
 * chave leva o minuto, o fuso e o idioma, e o texto sai da memoria.
 */
const memo = new Map<string, string>();
function remember(key: string, make: () => string): string {
  const cached = memo.get(key);
  if (cached !== undefined) return cached;
  // Poucas centenas de chaves cobrem horas de tela aberta; passou disso,
  // recomeca (nunca cresce sem teto).
  if (memo.size > 400) memo.clear();
  const value = make();
  memo.set(key, value);
  return value;
}
const minuteOf = (now: Date) => Math.floor(now.getTime() / 60_000);

/** "UTC-3" (com o sinal de menos tipografico) para um fuso, agora. */
export function utcOffset(timeZone: string, now: Date): string {
  return remember(`o|${minuteOf(now)}|${timeZone}`, () =>
    readUtcOffset(timeZone, now),
  );
}

function readUtcOffset(timeZone: string, now: Date): string {
  try {
    const part = new Intl.DateTimeFormat("en-US", {
      timeZone,
      timeZoneName: "shortOffset",
    })
      .formatToParts(now)
      .find((item) => item.type === "timeZoneName")?.value;
    if (!part || part === "GMT") return "UTC";
    return part.replace("GMT", "UTC").replace("-", "−");
  } catch {
    return "UTC";
  }
}

/** A hora de parede (HH:mm) num fuso e idioma. */
export function clockText(
  now: Date,
  regional: Pick<Regional, "timeZone" | "locale">,
): string {
  return remember(
    `c|${minuteOf(now)}|${regional.timeZone}|${regional.locale}`,
    () => formatDateTime(now, regional, { hour: "2-digit", minute: "2-digit" }),
  );
}

/** "segunda-feira, 6 de outubro de 2026" no idioma e no fuso da filial. */
export function longDateText(
  now: Date,
  regional: Pick<Regional, "timeZone" | "locale">,
): string {
  return remember(
    `l|${minuteOf(now)}|${regional.timeZone}|${regional.locale}`,
    () =>
      formatDateTime(now, regional, {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
      }),
  );
}

/** "seg., 6 de out." — a data curta das miniaturas. */
export function shortDateText(
  now: Date,
  regional: Pick<Regional, "timeZone" | "locale">,
): string {
  return remember(
    `s|${minuteOf(now)}|${regional.timeZone}|${regional.locale}`,
    () =>
      formatDateTime(now, regional, {
        weekday: "short",
        day: "numeric",
        month: "short",
      }),
  );
}

/** A data numerica dos relatorios ("06/10/2026" ou "10/06/2026"). */
export function numericDateText(
  now: Date,
  regional: Pick<Regional, "timeZone" | "locale">,
): string {
  return remember(
    `n|${minuteOf(now)}|${regional.timeZone}|${regional.locale}`,
    () =>
      formatDateTime(now, regional, {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
      }),
  );
}

/** O preco de exemplo das miniaturas, na moeda e no idioma pedidos. */
export const SAMPLE_CENTS = 123_456;

export function moneyText(
  cents: number,
  regional: Pick<Regional, "currency" | "locale">,
): string {
  return remember(`m|${cents}|${regional.currency}|${regional.locale}`, () =>
    formatMoney(cents, regional),
  );
}

/** O fuso DESTE aparelho (o do sistema), ou null se o navegador nao diz. */
export function deviceTimeZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

/** "America/Rio_Branco" -> "Rio Branco": o nome que a pessoa reconhece. */
export function zoneCity(timeZone: string): string {
  const last = timeZone.split("/").pop() ?? timeZone;
  return last.replace(/_/g, " ");
}

/**
 * O aparelho marca OUTRA hora agora? Compara a hora de parede dos dois fusos
 * no mesmo instante (fusos diferentes com o mesmo relogio nao contam).
 */
export function deviceClockDiffers(
  now: Date,
  branchTimeZone: string,
  device: string | null,
): boolean {
  if (!device || device === branchTimeZone) return false;
  const wall = (timeZone: string) =>
    remember(`w|${minuteOf(now)}|${timeZone}`, () => {
      try {
        return new Intl.DateTimeFormat("en-US", {
          timeZone,
          hour: "2-digit",
          minute: "2-digit",
          hourCycle: "h23",
        }).format(now);
      } catch {
        return "";
      }
    });
  const mine = wall(device);
  const theirs = wall(branchTimeZone);
  return mine !== "" && theirs !== "" && mine !== theirs;
}

/** O instante da proxima virada de minuto (o relogio so muda la). */
export function msToNextMinute(now: Date): number {
  return 60_000 - (now.getTime() % 60_000) + 25;
}

export type DeliveryZoneRow = { maxKm: number; feeCents: number };
export type DeliveryConfigLike = { maxKm: number; zones: DeliveryZoneRow[] };

/**
 * A TAXA POR DISTANCIA, com a regra do servidor
 * (`services/api/src/delivery/delivery-zones.ts#feeForDistance`): a primeira
 * faixa que cobre a distancia; alem da ultima faixa e dentro do raio, a taxa
 * da ultima; alem do raio, fora. A previa repete a regra para o dono ver o
 * que o pedido vai cobrar — quem cobra continua sendo o servidor.
 */
export function feeForDistance(
  km: number,
  config: DeliveryConfigLike,
): { feeCents: number | null; outOfRange: boolean } {
  const zones = [...config.zones].sort((a, b) => a.maxKm - b.maxKm);
  if (!zones.length) return { feeCents: null, outOfRange: km > config.maxKm };
  const outOfRange = km > config.maxKm;
  const zone =
    zones.find((item) => km <= item.maxKm) ?? zones[zones.length - 1];
  return { feeCents: zone.feeCents, outOfRange };
}

/** O raio passa da ultima faixa? Entre as duas vale a taxa da ultima. */
export function radiusBeyondLastZone(config: DeliveryConfigLike): {
  from: number;
  to: number;
} | null {
  const last = [...config.zones].sort((a, b) => a.maxKm - b.maxKm).at(-1);
  if (!last || config.maxKm <= last.maxKm) return null;
  return { from: last.maxKm, to: config.maxKm };
}

/** O ponto de saida existe? (`GET /delivery/location` sem lat/lng = nao). */
export type OriginState = "ok" | "missing" | "unknown" | "loading";

export function originState(query: {
  isPending: boolean;
  isError: boolean;
  data?: { lat: number | null; lng: number | null } | null;
}): OriginState {
  if (query.isError) return "unknown";
  if (query.isPending || !query.data) return "loading";
  return query.data.lat != null && query.data.lng != null ? "ok" : "missing";
}
