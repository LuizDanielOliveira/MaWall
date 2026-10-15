import { SINAPSE_MASCOT_ENABLED } from "./sinapse-mascot-enabled";

export { SINAPSE_MASCOT_ENABLED } from "./sinapse-mascot-enabled";

/*
 * O CONTRATO DO MASCOTE DA SINAPSE.
 *
 * O app publica estados reais e interacoes; o renderizador nativo anima as
 * cinco camadas originais da personagem sem React por quadro. A coreografia
 * e compilada dos scripts de autoria em art/sinapse-mascot.
 *
 *   status          o que a Sinapse esta fazendo (enum): parada, lendo o que a
 *                   pessoa digita, pensando, pesquisando fora, respondendo,
 *                   feito, erro
 *   variant         hero (centro da tela) ou sidebar (icone compacto)
 *   lookX / lookY   para onde o ponteiro esta, de -1 a 1
 *   hovered         ponteiro por perto
 *   pressed         ponteiro apertando
 *   motionIntensity 0 a 1: quanto ele acompanha o ponteiro
 *   reducedMotion   pose neutra, sem movimento continuo
 *   greet/blink/tap/celebrate   reacoes pontuais (gatilhos)
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */

export type SinapseMascotStatus =
  | "idle"
  | "focused"
  | "thinking"
  | "searching"
  | "responding"
  | "success"
  | "error";

export type SinapseMascotVariant = "hero" | "sidebar";

export type SinapseMascotTrigger = "greet" | "blink" | "tap" | "celebrate";

/*
 * `public/assets/*` sai com cache imutavel e sem hash no nome: quem trocar um
 * destes arquivos sobe o `v` junto (mesma regra do poster do login).
 */
export const SINAPSE_MASCOT_STILL_URL =
  "/assets/sinapse/sinapse-mascot-still.webp?v=3";

export const SINAPSE_MASCOT_LAYER_URLS = {
  body: "/assets/sinapse/native/body.webp?v=0a84e262cdf76c41",
  "lobe-big": "/assets/sinapse/native/lobe-big.webp?v=a4de04996b871021",
  "lobe-small": "/assets/sinapse/native/lobe-small.webp?v=a4cd900073ec19de",
  "eye-left": "/assets/sinapse/native/eye-left.webp?v=516284f1c0931bdc",
  "eye-right": "/assets/sinapse/native/eye-right.webp?v=2d5af056d623d51e",
} as const;

/*
 * A prancheta tem 960 x 960 e o personagem ocupa so uma parte dela: a folga e
 * o espaco do salto, das inclinacoes e dos aderecos em volta dele. Estes numeros dizem onde o personagem
 * esta parado, para a caixa do layout casar com o corpo e nao com a folga.
 */
export const SINAPSE_MASCOT_FRAME = {
  width: 960,
  height: 960,
  bodyWidth: 573,
  bodyCenterX: 480,
  ground: 905,
} as const;

/*
 * A flag controla movimento; a identidade visual permanece no fallback.
 * Para conferir antes de ligar para todo mundo, sem trocar o codigo:
 * `localStorage.setItem("ros:sinapse-mascot", "1")` e recarregar.
 */
function readLocalOverride(): boolean {
  try {
    return (
      typeof window !== "undefined" &&
      window.localStorage.getItem("ros:sinapse-mascot") === "1"
    );
  } catch {
    return false;
  }
}

export const SINAPSE_MASCOT_ACTIVE: boolean =
  SINAPSE_MASCOT_ENABLED || readLocalOverride();
