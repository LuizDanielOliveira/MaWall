import { SINAPSE_MASCOT_ENABLED } from "./sinapse-mascot-enabled";

export { SINAPSE_MASCOT_ENABLED } from "./sinapse-mascot-enabled";

/*
 * O CONTRATO DO MASCOTE DA SINAPSE.
 *
 * Os nomes abaixo sao os do arquivo Rive (art/sinapse-mascot): a prancheta, a
 * maquina de estados e o View Model `SinapseMascot`. O app so escreve estas
 * propriedades e dispara estes gatilhos; todo o movimento mora no .riv.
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

export const SINAPSE_MASCOT_ARTBOARD = "Mascot";
export const SINAPSE_MASCOT_STATE_MACHINE = "Mascot";

/*
 * `public/assets/*` sai com cache imutavel e sem hash no nome: quem trocar um
 * destes arquivos sobe o `v` junto (mesma regra do poster do login).
 */
export const SINAPSE_MASCOT_RIV_URL = "/assets/sinapse/sinapse-mascot.riv?v=1";
export const SINAPSE_MASCOT_STILL_URL =
  "/assets/sinapse/sinapse-mascot-still.webp?v=3";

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
 * DESLIGADO de proposito ate existir um .riv exportado sem a marca d'agua do
 * Rive (a exportacao para runtime e de plano pago; o arquivo do plano gratis
 * abre com a marca do Rive em tela cheia por alguns segundos, a cada carga,
 * antes de mostrar o mascote). Com a chave desligada a tela continua com a
 * esfera e o icone de sempre.
 *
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
