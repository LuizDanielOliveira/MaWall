/**
 * Paleta do Cerebro Imersivo — materializa os tokens `--ros-brain-*` do design
 * system (design-system/v2/tokens.css) para o mundo WebGL/canvas, onde
 * `var(--...)` nao resolve (THREE.Color e 2D canvas exigem valores concretos).
 *
 * Os fallbacks sao os hex historicos da identidade azul-violeta do cerebro —
 * identicos aos tokens — para testes/ambientes sem o CSS aplicado. Trocar a
 * identidade do cerebro passa a ser editar tokens, nao cacar literais.
 */

export type BrainPalette = {
  /** Hubs em risco / agente danger. */
  danger: string;
  /** Hubs em atencao / agente amber. */
  warm: string;
  /** Hubs saudaveis / agente success. */
  ok: string;
  /** No/hub neutro da rede neural. */
  node: string;
  /** Tom "bar", orbe do painel e barras. */
  violet: string;
  /** Agente info. */
  info: string;
  /** Agente cyan. */
  cyan: string;
  /** Destaque padrao de agentes/sinapses. */
  accent: string;
  /** Texto meta dos rotulos 3D. */
  muted: string;
  /** Estrelas do fundo (5 tons, do nucleo ao crepusculo). */
  stars: readonly [string, string, string, string, string];
};

const FALLBACK: BrainPalette = {
  danger: "#ff7368",
  warm: "#ffcf72",
  ok: "#5fe6a6",
  node: "#8fb0ff",
  violet: "#b79cff",
  info: "#5aa9d6",
  cyan: "#6fd8e6",
  accent: "#8f9dff",
  muted: "#8ea0b2",
  stars: ["#ffffff", "#cfe4ff", "#bcd0ff", "#e9f3ff", "#a9c6ff"],
};

/** Le a paleta viva dos tokens; qualquer token ausente cai no hex historico. */
export function readBrainPalette(): BrainPalette {
  if (typeof document === "undefined" || typeof getComputedStyle !== "function") {
    return FALLBACK;
  }
  const host =
    document.querySelector('[data-ui-version="2"]') ?? document.documentElement;
  const styles = getComputedStyle(host);
  const read = (token: string, fallback: string): string =>
    styles.getPropertyValue(token).trim() || fallback;
  return {
    danger: read("--ros-brain-danger", FALLBACK.danger),
    warm: read("--ros-brain-warm", FALLBACK.warm),
    ok: read("--ros-brain-ok", FALLBACK.ok),
    node: read("--ros-brain-node", FALLBACK.node),
    violet: read("--ros-brain-violet", FALLBACK.violet),
    info: read("--ros-brain-info", FALLBACK.info),
    cyan: read("--ros-brain-cyan", FALLBACK.cyan),
    accent: read("--ros-brain-accent", FALLBACK.accent),
    muted: read("--ros-brain-muted", FALLBACK.muted),
    stars: [
      read("--ros-brain-star-core", FALLBACK.stars[0]),
      read("--ros-brain-star-ice", FALLBACK.stars[1]),
      read("--ros-brain-star-veil", FALLBACK.stars[2]),
      read("--ros-brain-star-halo", FALLBACK.stars[3]),
      read("--ros-brain-star-dusk", FALLBACK.stars[4]),
    ],
  };
}
