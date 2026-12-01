import { useCallback, useEffect, useState } from "react";
import { rosMotion } from "../../../../design-system/v2/motion-config";

/*
 * O VEREDITO NO ELEMENTO (conceito 11): o anel verde em pseudo-elemento, so
 * opacidade, por 1400 ms (o `hold` da casa, --ros-duration-hold), na linha que
 * voltou do produto, no campo que gravou e na linha nova que pousou. Nunca o
 * anel por box-shadow de antes (`cdp-okring`). `acender` liga; o anel apaga
 * sozinho, e acender de novo recomeca a conta. Quem recebe o anel e
 * posicionado (a linha e o campo ja sao).
 *
 * O ANEL DA FALTA ("Falta: categoria"): o botao que nunca morre leva o foco
 * ao campo, e a caixa do campo acende o anel ambar de 3 px por 1100 ms, no
 * mesmo jeito (pseudo-elemento, so opacidade).
 * Comentario sem acento (catraca de i18n).
 */

export const CLASSE_DO_VEREDITO = "cdk-veredito";
export const CLASSE_DO_VEREDITO_ACESO = "cdk-veredito--aceso";
export const CLASSE_DA_FALTA = "cdk-falta-acesa";

/** Quanto o veredito fica aceso (o espelho JS de --ros-duration-hold). */
export const VEREDITO_MS = Math.round(rosMotion.duration.hold * 1000);

/** Quanto o anel da falta fica aceso (regra da casa, conceito 11: nao ha token de 1100). */
export const ANEL_DA_FALTA_MS = 1100;

/** Quanto o anel da falta espera o campo receber o foco (o pedaco da pagina pode estar chegando). */
const ESPERA_DO_CAMPO_MS = 2000;

export function useVeredito(): { aceso: boolean; acender: () => void; classe: string } {
  const [vez, setVez] = useState(0);
  const [aceso, setAceso] = useState(false);
  const acender = useCallback(() => setVez((atual) => atual + 1), []);
  useEffect(() => {
    if (vez === 0) return;
    setAceso(true);
    const prazo = window.setTimeout(() => setAceso(false), VEREDITO_MS);
    return () => window.clearTimeout(prazo);
  }, [vez]);
  const classe = aceso ? `${CLASSE_DO_VEREDITO} ${CLASSE_DO_VEREDITO_ACESO}` : CLASSE_DO_VEREDITO;
  return { aceso, acender, classe };
}

function escapar(valor: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") return CSS.escape(valor);
  return valor.replace(/["\\]/g, "\\$&");
}

/** A caixa que recebe o anel: a do controle de campo (passo e segmentado inclusive), ou o proprio elemento. */
function caixaDoCampo(elemento: HTMLElement): HTMLElement {
  return elemento.closest<HTMLElement>(".cdf-ctl, .cdf-stepper, .cdf-seg") ?? elemento;
}

/** Acende o anel ambar na caixa do campo por 1100 ms. */
export function acenderAnelDaFalta(elemento: HTMLElement): void {
  const caixa = caixaDoCampo(elemento);
  caixa.style.setProperty("--cdk-falta", `${ANEL_DA_FALTA_MS}ms`);
  caixa.classList.remove(CLASSE_DA_FALTA);
  /* Ler a caixa entre tirar e por a classe recomeca a animacao. */
  void caixa.offsetWidth;
  caixa.classList.add(CLASSE_DA_FALTA);
  window.setTimeout(() => caixa.classList.remove(CLASSE_DA_FALTA), ANEL_DA_FALTA_MS);
}

/**
 * Quando o foco chegar ao campo `[data-campo="<campo>"]` (agora, ou nos
 * proximos 2 s, enquanto a pagina do produto chega), acende o anel dele.
 * Devolve quem desiste da espera.
 */
export function anelQuandoOCampoChegar(campo: string): () => void {
  if (typeof document === "undefined") return () => undefined;
  const seletor = `[data-campo="${escapar(campo)}"]`;
  const noCampo = (alvo: EventTarget | null): HTMLElement | null =>
    alvo instanceof HTMLElement ? (alvo.closest<HTMLElement>(seletor) ?? null) : null;
  const ja = noCampo(document.activeElement);
  if (ja) {
    acenderAnelDaFalta(ja);
    return () => undefined;
  }
  const aoFocar = (evento: FocusEvent) => {
    const chegou = noCampo(evento.target);
    if (!chegou) return;
    parar();
    acenderAnelDaFalta(chegou);
  };
  const prazo = window.setTimeout(() => parar(), ESPERA_DO_CAMPO_MS);
  function parar() {
    document.removeEventListener("focusin", aoFocar, true);
    window.clearTimeout(prazo);
  }
  document.addEventListener("focusin", aoFocar, true);
  return parar;
}
