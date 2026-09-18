/**
 * ZONAS DE ENTREGA — núcleo PURO, determinístico, testável.
 * A loja define faixas de distância com uma taxa cada ("até 3 km = R$5, até 6 km
 * = R$8…") + um raio máximo. Dada a distância real (km) da entrega, decide a
 * taxa e se está DENTRO do raio atendido. Sem isso, o pedido não sabe cobrar.
 */

import {
  EMPTY_SERVICE_AREA,
  normalizeServiceArea,
  type ServiceArea,
} from './service-area';

export interface DeliveryZone {
  maxKm: number;
  feeCents: number;
}
export interface DeliveryConfig {
  maxKm: number;
  zones: DeliveryZone[];
  /**
   * A CIDADE QUE ESTA LOJA ATENDE — a regra que prende a busca de endereço.
   *
   * Mora aqui, e não numa coluna nova, porque `Branch.deliveryConfig` já é
   * JSON: a regra entrou sem migração e do lado das outras regras de entrega,
   * que é onde o dono vai procurar por ela.
   *
   * VAZIO SIGNIFICA "AINDA NÃO SEI", e nunca "atendo tudo" — quem filtra
   * contra lista vazia recusa até a casa em frente à loja. A semântica inteira
   * está em `service-area.ts`; aqui ela só é carregada e devolvida intacta.
   */
  serviceArea: ServiceArea;
}

export const DEFAULT_DELIVERY_CONFIG: DeliveryConfig = {
  maxKm: 10,
  zones: [
    { maxKm: 3, feeCents: 500 },
    { maxKm: 6, feeCents: 800 },
    { maxKm: 10, feeCents: 1200 },
  ],
  // A loja nova nao sabe a cidade dela ate alguem dizer (ou ate o servidor
  // deduzir do endereco da propria loja). Ate la, nada e recusado.
  serviceArea: EMPTY_SERVICE_AREA,
};

export interface FeeResult {
  feeCents: number;
  zoneIndex: number; // -1 quando fora do raio
  outOfRange: boolean;
  distanceKm: number;
}

/** Normaliza/ordena a config (zonas ascendentes por km), com defaults seguros. */
export function normalizeConfig(raw: unknown): DeliveryConfig {
  const cfg = (raw ?? {}) as Partial<DeliveryConfig>;
  const zones = Array.isArray(cfg.zones)
    ? cfg.zones
    : DEFAULT_DELIVERY_CONFIG.zones;
  const clean = zones
    .filter(
      (z): z is DeliveryZone =>
        z &&
        Number.isFinite(z.maxKm) &&
        Number.isFinite(z.feeCents) &&
        z.maxKm > 0 &&
        z.feeCents >= 0,
    )
    .map((z) => ({
      maxKm: Math.round(z.maxKm * 10) / 10,
      feeCents: Math.round(z.feeCents),
    }))
    .sort((a, b) => a.maxKm - b.maxKm);
  const finalZones = clean.length > 0 ? clean : DEFAULT_DELIVERY_CONFIG.zones;
  const maxKm =
    Number.isFinite(cfg.maxKm) && (cfg.maxKm as number) > 0
      ? Math.round((cfg.maxKm as number) * 10) / 10
      : finalZones[finalZones.length - 1].maxKm;
  return {
    maxKm,
    zones: finalZones,
    serviceArea: normalizeServiceArea(
      (cfg as { serviceArea?: unknown }).serviceArea,
    ),
  };
}

/**
 * Taxa para uma distância (km): a primeira zona cujo maxKm cobre a distância.
 * Fora do raio máximo → outOfRange (a última zona serve de referência de taxa).
 */
export function feeForDistance(
  distanceKm: number,
  config: DeliveryConfig,
): FeeResult {
  const cfg = normalizeConfig(config);
  const km = Math.max(0, distanceKm);
  const outOfRange = km > cfg.maxKm;
  let zoneIndex = cfg.zones.findIndex((z) => km <= z.maxKm);
  if (zoneIndex === -1) zoneIndex = cfg.zones.length - 1; // além da última faixa
  const feeCents = cfg.zones[zoneIndex]?.feeCents ?? 0;
  return {
    feeCents,
    zoneIndex: outOfRange ? -1 : zoneIndex,
    outOfRange,
    distanceKm: Math.round(km * 10) / 10,
  };
}
