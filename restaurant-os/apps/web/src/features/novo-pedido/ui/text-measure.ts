/*
 * MEDIDA DE TEXTO PARA PAGINAR PELA ALTURA DO CONTEUDO (revisao W0-W3, 10 e
 * 18): a largura de um texto na fonte da folha, pelo canvas, sem desenhar
 * antes. Comentario sem acento (catraca de i18n).
 */

let measureContext: CanvasRenderingContext2D | null | undefined;

/**
 * A largura de um texto numa fonte (canvas). Sem `document.fonts` nao ha
 * fonte para medir (jsdom, por exemplo): 0, e tudo cabe numa linha.
 */
export function textWidth(text: string, font: string) {
  if (measureContext === undefined) {
    measureContext =
      typeof document === "undefined" || !("fonts" in document)
        ? null
        : document.createElement("canvas").getContext("2d");
  }
  if (!measureContext) return 0;
  if (measureContext.font !== font) measureContext.font = font;
  return measureContext.measureText(text).width;
}

/**
 * A fonte da folha para o canvas: o tamanho e a familia podem ser tokens
 * (`--ros-text-sm`, `--ros-font-ui`), lidos do proprio elemento; rem vira px
 * pela raiz.
 */
export function sheetFont(element: Element, weight: number, size: string, family: string) {
  const style = getComputedStyle(element);
  const token = (value: string) => (value.startsWith("--") ? style.getPropertyValue(value).trim() : value);
  const root = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const raw = token(size) || "1rem";
  const px = raw.endsWith("rem") ? Number.parseFloat(raw) * root : Number.parseFloat(raw) || root;
  return `${weight} ${px}px ${token(family) || "sans-serif"}`;
}

/** Algarismos de largura fixa (`tabular-nums`): mede todos como o 0. */
export const tabular = (text: string) => text.replace(/\d/g, "0");
