/*
 * Fora de lib/map-quality.ts de proposito: so o motor Mapbox pergunta, e o
 * medidor tambem viaja com o Leaflet, numa rota que mora no teto do orcamento
 * de script (`check-web-bundle-budget.mjs`).
 */

/** Memoria anunciada (GB) e nucleos logicos, no maximo, de um aparelho modesto. */
export const MODEST_DEVICE_MEMORY_GB = 4;
export const MODEST_HARDWARE_CONCURRENCY = 2;

/**
 * O APARELHO SE ANUNCIA MODESTO? (18/10/2026). So vale onde o navegador
 * anuncia a memoria (`navigator.deviceMemory`: Chromium, arredondado e
 * limitado a 8): ate 4 GB — o tablet de balcao e o celular de entrada — ou,
 * com a memoria anunciada, ate 2 nucleos logicos. Sem `deviceMemory` (Safari,
 * Firefox, jsdom) nao presume nada, nem pelos nucleos: um portatil de 4
 * nucleos nao e, por isso, fraco.
 *
 * Vira o MESMO piso do Mac Intel (`deviceLite` em lib/map-quality.ts): o mapa
 * nasce leve (sem MSAA, sem 3D, sem tracejado andando) em vez de nascer
 * completo e so cair depois de 3 janelas ruins seguidas — ~6 s travando na
 * abertura, que e quando o operador mais olha. No banco com CPU 4x mais lenta
 * (`scripts/bench-delivery-mapbox-load.mjs`) o medidor terminava no leve nas
 * 5 execucoes de 5. A escolha explicita "Completo" do operador continua
 * vencendo.
 */
export function looksLikeModestHardware(
  nav: { deviceMemory?: unknown; hardwareConcurrency?: unknown } | null | undefined =
    typeof navigator === "undefined" ? null : navigator,
): boolean {
  const memory = Number(nav?.deviceMemory);
  if (!Number.isFinite(memory) || memory <= 0) return false;
  if (memory <= MODEST_DEVICE_MEMORY_GB) return true;
  const cores = Number(nav?.hardwareConcurrency);
  return Number.isFinite(cores) && cores > 0 && cores <= MODEST_HARDWARE_CONCURRENCY;
}
