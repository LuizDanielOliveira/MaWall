import { useEffect, useRef, type RefObject } from "react";
import { rosMotion } from "../../../../../design-system/v2/motion-config";
import { readDurationToken, readEasingToken } from "../../../../../ui/flip";
import type { CodigoDoErroDaFoto, EnvioEmCurso } from "../../envios-de-foto";
import { semMovimento, voar } from "../../movimento/voo";

/*
 * A FOTO ASSENTA (conceito 11, cena 3): o envio terminou e a foto nova entra
 * de 1,08 a 1 (opacidade .6 a 1) em 360 na curva de entrar, e uma copia
 * pequena voa da foto ate o cartao do produto no celular (o voo da casa, 520).
 * So com evento real: a montagem, a releitura e outro produto ("Proximo") nao
 * animam. Sem movimento (reduzido ou modo leve): um esmaecer de 140, sem voo.
 * Teto: um elemento com transform por vez (a foto assenta; quando ela termina,
 * o ponto voa), porque a mesma gravacao acende a faixa "Quem recebe" (cena 4)
 * e arma o pavio do Desfazer, e o evento inteiro cabe em 3 (conceito 11).
 * Duracoes e curvas pelos tokens, com o espelho JS como reserva.
 * Comentario sem acento (catraca de i18n).
 */

const ENTRAR_RESERVA = `cubic-bezier(${rosMotion.ease.enter.join(", ")})`;
const PADRAO_RESERVA = `cubic-bezier(${rosMotion.ease.standard.join(", ")})`;

function escapar(valor: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") return CSS.escape(valor);
  return valor.replace(/["\\]/g, "\\$&");
}

/** O cartao (ou a foto grande) deste produto no celular da coluna. */
function fotoNoCelular(produtoId: string): HTMLElement | null {
  if (typeof document === "undefined") return null;
  return document.querySelector<HTMLElement>(`.cdk-preview [data-hot="p:${escapar(produtoId)}"][data-hot-tab="foto"]`);
}

/** Anima a foto que acabou de chegar na moldura e manda a copia voar ate o celular. */
export function assentarFoto(caixa: HTMLElement | null, produtoId: string): void {
  const moldura = caixa?.querySelector<HTMLElement>(".cdf-photo__frame") ?? null;
  const foto = moldura?.querySelector<HTMLImageElement>("img") ?? null;
  if (!moldura || !foto || typeof foto.animate !== "function") return;
  const correr = () => {
    if (semMovimento()) {
      foto.animate([{ opacity: 0.6 }, { opacity: 1 }], {
        duration: readDurationToken(foto, "--ros-duration-fast", Math.round(rosMotion.duration.fast * 1000)),
        easing: readEasingToken(foto, "--ros-ease-standard", PADRAO_RESERVA),
      });
      return;
    }
    const assenta = foto.animate(
      [
        { transform: "scale(1.08)", opacity: 0.6 },
        { transform: "none", opacity: 1 },
      ],
      {
        duration: readDurationToken(foto, "--ros-duration-context", Math.round(rosMotion.duration.context * 1000)),
        easing: readEasingToken(foto, "--ros-ease-enter", ENTRAR_RESERVA),
      },
    );
    /* O ponto so voa quando a foto assentou (cancelada: a pagina saiu, nada voa). */
    assenta.finished.then(
      () => {
        if (moldura.isConnected && !semMovimento()) voar(moldura, fotoNoCelular(produtoId));
      },
      () => undefined,
    );
  };
  if (foto.complete && foto.naturalWidth > 0) correr();
  else foto.addEventListener("load", correr, { once: true });
}

/**
 * Toca a cena quando o envio desta montagem termina bem e a foto mudou: o que
 * terminou com erro, o cancelado e o que voltou com a mesma foto ficam quietos.
 */
export function useFotoQueAssenta(
  caixa: RefObject<HTMLElement | null>,
  produtoId: string,
  envio: EnvioEmCurso | null,
  erro: CodigoDoErroDaFoto | null,
  cancelado: boolean,
  url: string | null,
): void {
  const subindo = useRef(false);
  const antes = useRef(url);
  useEffect(() => {
    if (envio) {
      subindo.current = true;
      return;
    }
    const terminou = subindo.current;
    subindo.current = false;
    const mudou = url !== antes.current;
    antes.current = url;
    if (terminou && mudou && url && !erro && !cancelado) assentarFoto(caixa.current, produtoId);
  }, [envio, erro, cancelado, url, produtoId, caixa]);
}
