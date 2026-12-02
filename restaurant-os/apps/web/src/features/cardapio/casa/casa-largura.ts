import { useEffect, useLayoutEffect, useMemo, useState, type RefObject } from "react";
import type { CasaAlturaBaixa, CasaLargura } from "./casa-contexto";

/*
 * A FAIXA DA TELA (conceito 4.0, moldura medida). A casa decide pela largura
 * do CONTEINER da casca (`.cdk-area`, o mesmo `container: cdk` que as
 * consultas da folha usam), nao pela janela:
 *   larga   conteiner acima de 1239 (1920: trilho 236, coluna 372);
 *   media   conteiner de 1120 a 1239 (1366: trilho 212, coluna 340 ou faixa de 56);
 *   tablet  conteiner abaixo de 1120 com janela de computador (trilho de icones, coluna em folha);
 *   celular janela ate 767 (as tres camadas).
 * A altura conta pela janela: ate 959 (partes do produto viram "Partes"), ate
 * 860 (destinos de 44) e ate 799 (a pergunta da area some). Os limites sao os
 * mesmos numeros das consultas de `casa-kit.css`.
 * Comentario sem acento (catraca de i18n).
 */

export const LIMITE_DA_MEDIA = 1239;
export const LIMITE_DO_TABLET = 1119;
export const LIMITE_DO_CELULAR = 767;

/* A casca come 128 da janela ate o conteiner (trilho do app de 80, respiros
   de 16 e 20 e a calha de 12): so vale ate a primeira medida de verdade. */
const MOLDURA_DA_CASCA = 128;

/** A faixa pelo conteiner e pela janela, com os limites das consultas da folha. */
export function faixaDaLargura(conteiner: number, janelaDeCelular: boolean): CasaLargura {
  if (janelaDeCelular) return "celular";
  if (conteiner <= LIMITE_DO_TABLET) return "tablet";
  if (conteiner <= LIMITE_DA_MEDIA) return "media";
  return "larga";
}

export function alturaBaixaDe(altura: number): CasaAlturaBaixa {
  return { ate959: altura <= 959, ate860: altura <= 860, ate799: altura <= 799 };
}

type Faixa = { largura: CasaLargura; ate959: boolean; ate860: boolean; ate799: boolean };

function confere(consulta: string): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(consulta).matches;
}

function faixaDe(conteiner: number): Faixa {
  if (typeof window === "undefined") return { largura: "larga", ate959: false, ate860: false, ate799: false };
  return {
    largura: faixaDaLargura(conteiner, confere(`(max-width: ${LIMITE_DO_CELULAR}px)`)),
    ate959: confere("(max-height: 959px)"),
    ate860: confere("(max-height: 860px)"),
    ate799: confere("(max-height: 799px)"),
  };
}

function mesmaFaixa(a: Faixa, b: Faixa): boolean {
  return a.largura === b.largura && a.ate959 === b.ate959 && a.ate860 === b.ate860 && a.ate799 === b.ate799;
}

const usarEfeitoDeLayout = typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * A faixa da casa, medida no conteiner por `ResizeObserver` e na janela por
 * `matchMedia`. So muda o estado quando a faixa muda: arrastar a janela nao
 * redesenha a casa a cada quadro. `raiz` e o hospedeiro da casa; o conteiner
 * e o `.cdk-area` dentro dele.
 */
export function useLarguraDaCasa(raiz: RefObject<HTMLElement | null>): { largura: CasaLargura; alturaBaixa: CasaAlturaBaixa } {
  const [faixa, setFaixa] = useState<Faixa>(() => faixaDe(typeof window === "undefined" ? 0 : window.innerWidth - MOLDURA_DA_CASCA));

  usarEfeitoDeLayout(() => {
    if (typeof window === "undefined") return;
    const area = raiz.current?.querySelector<HTMLElement>(".cdk-area") ?? null;
    let conteiner = area ? area.getBoundingClientRect().width : window.innerWidth - MOLDURA_DA_CASCA;
    const atualizar = () => {
      const proxima = faixaDe(conteiner);
      setFaixa((antes) => (mesmaFaixa(antes, proxima) ? antes : proxima));
    };
    atualizar();
    const observador =
      area && typeof ResizeObserver === "function"
        ? new ResizeObserver((entradas) => {
            const caixa = entradas[0]?.contentRect;
            if (!caixa) return;
            conteiner = caixa.width;
            atualizar();
          })
        : null;
    if (area && observador) observador.observe(area);
    const aoMudarJanela = () => {
      if (!area) conteiner = window.innerWidth - MOLDURA_DA_CASCA;
      atualizar();
    };
    window.addEventListener("resize", aoMudarJanela);
    return () => {
      observador?.disconnect();
      window.removeEventListener("resize", aoMudarJanela);
    };
  }, [raiz]);

  return useMemo(
    () => ({ largura: faixa.largura, alturaBaixa: { ate959: faixa.ate959, ate860: faixa.ate860, ate799: faixa.ate799 } }),
    [faixa],
  );
}
