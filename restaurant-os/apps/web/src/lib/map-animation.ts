/**
 * CADENCIA DO LACO DE ROTAS (os dois motores).
 *
 * O olho le fluxo num tracejado a 8 quadros por segundo; acima disso cada
 * passo e um repaint do WebGL que so aquece a GPU — e todo repaint do mapa
 * obriga o compositor a reborrar os vidros que flutuam sobre ele. O laco
 * anda, no maximo, um passo a cada `MAP_LOOP_STEP_MS`: a fase do tracejado e
 * o `line-trim-offset` mudam nesse ritmo, e todas as escritas de um passo
 * caem no MESMO repaint. A velocidade da simulacao (10x/60x) acelera o
 * relogio simulado, nunca esta cadencia.
 */
export const MAP_LOOP_STEP_MS = 125;
/**
 * A posicao do veiculo (um marcador HTML, `transform` no DOM) e escrita a no
 * maximo 4 Hz: a 1x, 250 ms de trajeto e uma fracao de pixel na tela; o que
 * o olho ve entre escritas e o halo e o sinal, que sao animacao CSS.
 */
export const MAP_POSITION_STEP_MS = 250;
/**
 * A CADENCIA DO MODO LEVE (26/09/2026, lib/map-quality.ts).
 *
 * Quando o medidor de qualidade conclui que o aparelho nao acompanha (p95 do
 * intervalo entre passos acima do dobro do previsto, ou tarefas longas na
 * janela), o laco passa a andar a METADE do ritmo: 4 passos por segundo e a
 * posicao do marcador a 2 Hz. O que muda e so a frequencia da interpolacao —
 * dado, controle, valor e atualizacao continuam iguais; e a velocidade da
 * simulacao continua multiplicando o tempo decorrido, nunca estas constantes.
 */
export const MAP_LOOP_STEP_LITE_MS = 250;
export const MAP_POSITION_STEP_LITE_MS = 500;

type MapAnimationOptions = {
  /** Render the current wall-clock position and report whether movement remains. */
  render: () => boolean;
  requestFrame: (callback: () => void) => number;
  cancelFrame: (id: number) => void;
  setTimer: (callback: () => void, delayMs: number) => number;
  clearTimer: (id: number) => void;
  reducedMotion: boolean;
  /** Return a positive delay when moving vehicles are outside the viewport. */
  getDelayMs?: () => number;
  /**
   * Chamado a cada `wake()`, antes do primeiro render daquela vida. E o
   * ponto unico em que o motor avisa o medidor de qualidade que houve uma
   * pausa deliberada (camera, aba oculta, laco recriado): o intervalo desde
   * o ultimo passo nao e um passo lento (`MapQualityMeter.markGap`).
   */
  onWake?: () => void;
};

/**
 * Schedule map work only while vehicles are moving. Call wake after data or
 * visibility changes; suspension keeps the loop reusable, disposal does not.
 * Reduced motion still refreshes live positions, without smooth animation.
 */
export function createMapAnimationLoop(options: MapAnimationOptions) {
  let suspended = true;
  let disposed = false;
  let pending: { id: number; kind: "frame" | "timer" } | null = null;

  const cancelPending = () => {
    if (!pending) return;
    if (pending.kind === "frame") options.cancelFrame(pending.id);
    else options.clearTimer(pending.id);
    pending = null;
  };

  const render = () => {
    pending = null;
    if (disposed || suspended) return;
    const moving = options.render();
    if (!moving || disposed || suspended) return;
    const delayMs = options.reducedMotion
      ? 1_000
      : (options.getDelayMs?.() ?? 0);
    pending =
      Number.isFinite(delayMs) && delayMs > 0
        ? { kind: "timer", id: options.setTimer(render, delayMs) }
        : { kind: "frame", id: options.requestFrame(render) };
  };

  return {
    wake() {
      if (disposed) return;
      suspended = false;
      cancelPending();
      options.onWake?.();
      render();
    },
    suspend() {
      suspended = true;
      cancelPending();
    },
    dispose() {
      disposed = true;
      suspended = true;
      cancelPending();
    },
  };
}
