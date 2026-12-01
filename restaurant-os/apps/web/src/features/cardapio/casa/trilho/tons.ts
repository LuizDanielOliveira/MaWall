import { useLayoutEffect, useState, type RefObject } from "react";
import type { CasaAreaId } from "../casa-contexto";
import type { CasaTom } from "../casa-pecas";

/*
 * OS TONS DO TRILHO E A REGRA DOS 20 GRAUS (conceito 3.2; guia 4.4; risco
 * R13). Cada destino tem o ladrilho do icone no tom da area (`cdk-tone--cat2`
 * a `--cat6`, `--muted`), como o trilho da Loja publica. O tom que cair a
 * menos de 20 graus de matiz da cor da lente (`--ros-brand-action` COMPUTADO
 * no trilho, que a lente repinta) vira `--muted`: icone que encosta na cor da
 * acao seria confundido com ela, ou com o aviso ambar. O "brand" (o Inicio) e
 * o "muted" ficam como estao. Cor sem matiz (cinza, quase branco) nunca cai.
 *
 * A conta roda em JS na montagem do trilho e de novo quando a lente ou o tema
 * mudam, sobre o estilo calculado de uma sonda dentro do trilho. A cor da
 * lente chega DEPOIS do trilho: o provedor da lente (um ancestral) pinta no
 * efeito dele, que roda depois do efeito do filho, e a cor da filial chega
 * num efeito comum; as duas trocam o texto de uma folha no <head>, sem mexer
 * em atributo do <html>. Por isso a conta roda de novo no quadro seguinte a
 * cada troca de lente e sempre que a folha da cor nasce, muda ou some.
 * Comentario sem acento (catraca de i18n).
 */

export const LIMITE_DE_MATIZ_GRAUS = 20;

/** Abaixo desta saturacao (0 a 1) a cor nao tem matiz que conte. */
const SATURACAO_MINIMA = 0.12;

export type CorRgb = { r: number; g: number; b: number };

/** Le "rgb(...)", "rgba(...)", "color(srgb ...)" e "#rrggbb". Outra forma: null. */
export function lerCor(valor: string): CorRgb | null {
  const texto = valor.trim();
  let achou = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/.exec(texto);
  if (achou) return { r: Number(achou[1]), g: Number(achou[2]), b: Number(achou[3]) };
  achou = /^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/.exec(texto);
  if (achou) return { r: Number(achou[1]) * 255, g: Number(achou[2]) * 255, b: Number(achou[3]) * 255 };
  achou = /^#([0-9a-f]{6})$/i.exec(texto);
  if (achou) {
    const n = parseInt(achou[1], 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }
  return null;
}

/** O matiz em graus (0 a 360), ou null quando a cor nao tem matiz que conte. */
export function matizDe(cor: CorRgb): number | null {
  const r = cor.r / 255;
  const g = cor.g / 255;
  const b = cor.b / 255;
  const maior = Math.max(r, g, b);
  const menor = Math.min(r, g, b);
  const delta = maior - menor;
  const luz = (maior + menor) / 2;
  const saturacao = delta === 0 ? 0 : delta / (1 - Math.abs(2 * luz - 1));
  if (saturacao < SATURACAO_MINIMA) return null;
  let matiz: number;
  if (maior === r) matiz = ((g - b) / delta) % 6;
  else if (maior === g) matiz = (b - r) / delta + 2;
  else matiz = (r - g) / delta + 4;
  return (matiz * 60 + 360) % 360;
}

/** A menor distancia entre dois matizes, em graus (0 a 180). */
export function distanciaDeMatiz(a: number, b: number): number {
  const diferenca = Math.abs(a - b) % 360;
  return diferenca > 180 ? 360 - diferenca : diferenca;
}

/** O tom que o destino usa: o dele, ou "muted" quando cai perto demais da cor da lente. */
export function tomSeguro(tom: CasaTom, matizDoTom: number | null, matizDaLente: number | null): CasaTom {
  if (tom === "brand" || tom === "muted") return tom;
  if (matizDoTom === null || matizDaLente === null) return tom;
  return distanciaDeMatiz(matizDoTom, matizDaLente) < LIMITE_DE_MATIZ_GRAUS ? "muted" : tom;
}

const TOKEN_DO_TOM: Readonly<Record<CasaTom, string | null>> = {
  brand: null,
  muted: null,
  cat1: "--ros-cat-1",
  cat2: "--ros-cat-2",
  cat3: "--ros-cat-3",
  cat4: "--ros-cat-4",
  cat5: "--ros-cat-5",
  cat6: "--ros-cat-6",
};

/** A cor calculada de um token de cor no lugar onde ele vale (uma sonda com `color: var(token)`). */
function corDoToken(lugar: HTMLElement, token: string): CorRgb | null {
  const sonda = lugar.ownerDocument.createElement("span");
  sonda.setAttribute("aria-hidden", "true");
  sonda.style.position = "absolute";
  sonda.style.pointerEvents = "none";
  sonda.style.color = `var(${token})`;
  lugar.appendChild(sonda);
  const lida = lugar.ownerDocument.defaultView?.getComputedStyle(sonda).color ?? "";
  sonda.remove();
  return lerCor(lida);
}

type Destino = { id: CasaAreaId; tom: CasaTom };

/** Os tons de cada destino depois da regra dos 20 graus, medidos no trilho. */
export function tonsMedidos(lugar: HTMLElement, destinos: readonly Destino[]): Record<string, CasaTom> {
  const lente = corDoToken(lugar, "--ros-brand-action");
  const matizDaLente = lente ? matizDe(lente) : null;
  const saida: Record<string, CasaTom> = {};
  for (const destino of destinos) {
    const token = TOKEN_DO_TOM[destino.tom];
    const cor = token ? corDoToken(lugar, token) : null;
    saida[destino.id] = tomSeguro(destino.tom, cor ? matizDe(cor) : null, matizDaLente);
  }
  return saida;
}

function iguais(a: Readonly<Record<string, CasaTom>>, b: Readonly<Record<string, CasaTom>>): boolean {
  const chaves = Object.keys(a);
  return chaves.length === Object.keys(b).length && chaves.every((chave) => a[chave] === b[chave]);
}

/**
 * Os tons do trilho pela regra dos 20 graus. `lente` e a loja da lente (a cor
 * da acao muda com ela); o tema muda os tokens e e ouvido no <html>; a cor da
 * conta e da marca mora numa folha do <head>, ouvida tambem.
 */
export function useTonsDoTrilho(lugar: RefObject<HTMLElement | null>, destinos: readonly Destino[], lente: string | null): Record<string, CasaTom> {
  const [tons, setTons] = useState<Record<string, CasaTom>>(() => Object.fromEntries(destinos.map((destino) => [destino.id, destino.tom])));
  useLayoutEffect(() => {
    const elemento = lugar.current;
    if (!elemento || typeof window === "undefined") return;
    const documento = elemento.ownerDocument;
    const janela = documento.defaultView;
    const medir = () => {
      const proximos = tonsMedidos(elemento, destinos);
      setTons((antes) => (iguais(antes, proximos) ? antes : proximos));
    };
    medir();
    /* No quadro seguinte a cor nova da lente ja esta pintada (o efeito do
       provedor, que roda depois deste, e o da filial). */
    const quadro = janela && typeof janela.requestAnimationFrame === "function" ? janela.requestAnimationFrame(medir) : null;
    const observador = typeof MutationObserver === "function" ? new MutationObserver(medir) : null;
    if (observador) {
      observador.observe(documento.documentElement, { attributes: true, attributeFilter: ["data-theme", "style", "data-ros-power"] });
      if (documento.head) observador.observe(documento.head, { childList: true, subtree: true, characterData: true });
    }
    return () => {
      observador?.disconnect();
      if (quadro !== null && janela) janela.cancelAnimationFrame(quadro);
    };
  }, [lugar, destinos, lente]);
  return tons;
}
