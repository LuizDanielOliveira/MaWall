import { useEffect, useState } from "react";

/*
 * COMO FICA NO CELULAR (onda R4, achado E12 da R3).
 *
 * A regra do dono vale para a loja inteira: mensagem com no maximo DUAS
 * linhas no celular (360 e 390 px). Os textos que a loja escreve ja sao
 * medidos pelo portao da loja (`messageLinesProbe`), mas os que o DONO
 * escreve aqui — aviso do dia, banner, story, cupom, Clube — so existem em
 * producao, e nenhuma medida os alcanca. Cortar com reticencia esconderia o
 * que ele publicou, e um teto no servidor recusaria o proximo salvamento de
 * um texto ja gravado (decisao do dono na R3, E12). O caminho certo e ele
 * VER, enquanto digita, quantas linhas o texto ocupa no celular — sem toast,
 * sem bloquear o salvar.
 *
 * COMO A CONTA E FEITA. O texto e desenhado fora da tela, num bloco com a
 * MESMA fonte, peso, tamanho, entrelinha, entreletra, caixa e largura que a
 * loja usa naquele lugar a 360 px, e as linhas sao contadas pelas caixas de
 * linha do navegador (a mesma conta do portao da loja). As duas fontes da
 * loja (Space Grotesk e Hanken Grotesk, `@fontsource-variable`, mesma versao)
 * ja sao carregadas pelo painel em `main.tsx`; por isso a quebra daqui e a
 * quebra de la, no mesmo motor.
 *
 * DE ONDE VEM CADA NUMERO. Nada aqui e estimado da folha de estilo: a
 * cascata da loja tem varias folhas e camadas, e so o navegador sabe o
 * resultado. Os numeros abaixo foram MEDIDOS na loja de verdade
 * (`apps/menu/dist`) num celular emulado de 360x800 por
 * `apps/web/scripts/measure-storefront-phone-lines.mjs`, que tambem prova que
 * a conta deste modulo da o mesmo numero de linhas que a loja (03/10/2026:
 * 1.414 frases, de 1 a 5 linhas, 0 divergencia). As larguras tem as casas da
 * unidade de layout do motor (1/64 px), por isso 205.8594 e nao 205.86.
 *
 * Celular de verdade, nao janela de computador: sem a emulacao de celular o
 * Chrome reserva 15 px de barra de rolagem classica e a loja teria 345 px
 * uteis (o aviso mediria 255 px em vez de 270). No aparelho a barra passa por
 * cima do conteudo.
 *
 * Se a loja mudar uma dessas regras, o contrato
 * `storefront-phone-lines.contract.test.mjs` reprova e manda medir de novo —
 * o numero nunca e ajustado a mao.
 */

/** A largura de referencia do celular (a mais estreita das duas da regra). */
export const PHONE_WIDTH_PX = 360;
/** O teto da regra do dono. */
export const PHONE_MAX_LINES = 2;
/**
 * "NO LIMITE" (revisao de UX da R4, m7): a conta roda no navegador de quem
 * administra (Chrome, Edge, Safari do computador), e o iPhone do cliente
 * (WebKit) pode quebrar uma palavra antes na fronteira da segunda linha.
 * Quando o texto da 2 linhas e a ULTIMA passa de 85% da largura, a aba diz
 * que esta no limite: o dono sabe que um aparelho pode quebrar em 3.
 */
export const PHONE_EDGE_FILL = 0.85;
/** Linhas no celular e se a ultima encosta na margem (ver `PHONE_EDGE_FILL`). */
export type PhoneFit = { lines: number; edge: boolean };

const DISPLAY_FONT =
  '"Space Grotesk Variable", "Space Grotesk", system-ui, sans-serif';
const UI_FONT =
  '"Hanken Grotesk Variable", "Hanken Grotesk", system-ui, -apple-system, sans-serif';

export type PhoneSurface = {
  /** Onde o texto aparece na loja (o seletor medido). */
  where: string;
  face: "display" | "ui";
  sizePx: number;
  weight: number;
  lineHeightPx: number;
  letterSpacingPx: number;
  uppercase: boolean;
  /** `overflow-wrap: anywhere` na loja: palavra longa quebra no meio. */
  breakAnywhere: boolean;
  /** A largura do TEXTO na loja a 360 px (sem icone, vao nem respiro). */
  widthPx: number;
  /** `white-space: nowrap` na loja: o texto fica sempre numa linha (rotulo das bolinhas, Loja publica 2.0). */
  nowrap?: boolean;
};

/*
 * A tabela medida a 360x800 (celular, sem barra de rolagem). O banner tem
 * duas larguras: o carrossel da entrada "Capa" (86% do trilho) e o banner
 * grande da entrada "Promocoes" (100%). O Clube tambem: a arte propria
 * estreita a coluna do texto (64% em vez de 66%).
 */
export const PHONE_SURFACES = {
  notice: { where: ".shop-home-aviso > p", face: "ui", sizePx: 14, weight: 400, lineHeightPx: 19.6, letterSpacingPx: 0.08, uppercase: false, breakAnywhere: true, widthPx: 270 },
  bannerEyebrow: { where: ".shop-banner__eyebrow", face: "ui", sizePx: 14, weight: 800, lineHeightPx: 21, letterSpacingPx: 0.84, uppercase: true, breakAnywhere: true, widthPx: 247.1875 },
  bannerTitle: { where: ".shop-banner__copy > strong", face: "display", sizePx: 20, weight: 700, lineHeightPx: 23, letterSpacingPx: 0, uppercase: false, breakAnywhere: true, widthPx: 247.1875 },
  bannerSubtitle: { where: ".shop-banner__copy > span", face: "ui", sizePx: 14, weight: 400, lineHeightPx: 21, letterSpacingPx: 0, uppercase: false, breakAnywhere: true, widthPx: 247.1875 },
  promoEyebrow: { where: ".shop-banners--large .shop-banner__eyebrow", face: "ui", sizePx: 14, weight: 800, lineHeightPx: 21, letterSpacingPx: 0.84, uppercase: true, breakAnywhere: true, widthPx: 243.5938 },
  promoTitle: { where: ".shop-banners--large .shop-banner__copy > strong", face: "display", sizePx: 20, weight: 700, lineHeightPx: 23, letterSpacingPx: 0, uppercase: false, breakAnywhere: true, widthPx: 243.5938 },
  promoSubtitle: { where: ".shop-banners--large .shop-banner__copy > span", face: "ui", sizePx: 14, weight: 400, lineHeightPx: 21, letterSpacingPx: 0, uppercase: false, breakAnywhere: true, widthPx: 243.5938 },
  storyLabel: { where: ".shop-story__label", face: "ui", sizePx: 14, weight: 700, lineHeightPx: 16.8, letterSpacingPx: 0, uppercase: false, breakAnywhere: true, widthPx: 94.1875, nowrap: true },
  // O titulo do cupom aparece tambem no pop-up de boas-vindas (284 px, 16 px
  // 600); o cartao da lista de cupons e mais estreito e mais pesado, entao
  // quem cabe nele cabe no pop-up.
  couponHeadline: { where: ".shop-coupons__body > h2", face: "ui", sizePx: 14, weight: 800, lineHeightPx: 17.5, letterSpacingPx: 0.08, uppercase: false, breakAnywhere: true, widthPx: 216 },
  couponDescription: { where: ".shop-coupons__details > p", face: "ui", sizePx: 14, weight: 400, lineHeightPx: 18.9, letterSpacingPx: 0.08, uppercase: false, breakAnywhere: true, widthPx: 216 },
  clubEyebrow: { where: ".shop-club-teaser__eyebrow", face: "ui", sizePx: 14, weight: 800, lineHeightPx: 18.9, letterSpacingPx: 1.12, uppercase: true, breakAnywhere: true, widthPx: 168.0781 },
  clubTitle: { where: ".shop-club-teaser h3", face: "ui", sizePx: 20, weight: 800, lineHeightPx: 22.4, letterSpacingPx: -0.6, uppercase: false, breakAnywhere: true, widthPx: 190.0781 },
  clubDescription: { where: ".shop-club-teaser__description", face: "ui", sizePx: 14, weight: 400, lineHeightPx: 19.6, letterSpacingPx: 0.08, uppercase: false, breakAnywhere: true, widthPx: 190.0781 },
  clubArtEyebrow: { where: "[data-custom-art=true] .shop-club-teaser__eyebrow", face: "ui", sizePx: 14, weight: 800, lineHeightPx: 18.9, letterSpacingPx: 1.12, uppercase: true, breakAnywhere: true, widthPx: 162.3125 },
  clubArtTitle: { where: "[data-custom-art=true] .shop-club-teaser h3", face: "ui", sizePx: 20, weight: 800, lineHeightPx: 22.4, letterSpacingPx: -0.6, uppercase: false, breakAnywhere: true, widthPx: 184.3125 },
  clubArtDescription: { where: "[data-custom-art=true] .shop-club-teaser__description", face: "ui", sizePx: 14, weight: 400, lineHeightPx: 19.6, letterSpacingPx: 0.08, uppercase: false, breakAnywhere: true, widthPx: 184.3125 },
  // O botao do Clube NAO quebra palavra (`overflow-wrap: normal`): a largura
  // e a do botao no teto (62% do rodape), menos o respiro e a seta.
  // R4 (correcoes): o rodape do Clube quebra a LINHA, e nao o rotulo; a 360 px o botao
  // fica sozinho na linha dele, e a largura util do rotulo e a da linha inteira.
  clubButton: { where: ".shop-club-teaser__footer button", face: "ui", sizePx: 14, weight: 800, lineHeightPx: 16.8, letterSpacingPx: 0, uppercase: false, breakAnywhere: false, widthPx: 240 },
} as const satisfies Record<string, PhoneSurface>;

export type PhoneSurfaceId = keyof typeof PHONE_SURFACES;

/** A fonte no formato do `FontFaceSet.load` ("800 14px <familia>"). */
export function phoneFontSpec(id: PhoneSurfaceId): string {
  const surface: PhoneSurface = PHONE_SURFACES[id];
  return `${surface.weight} ${surface.sizePx}px ${surface.face === "display" ? DISPLAY_FONT : UI_FONT}`;
}

/**
 * As caixas de linha do texto de `root`, agrupadas pelo centro: a mesma conta
 * de `messageLinesProbe` no portao da loja. Sem layout (teste em DOM sem
 * motor de desenho) nao ha caixa nenhuma, e a resposta e 0.
 */
export function countLineBoxes(root: Element): number {
  const doc = root.ownerDocument;
  const boxes: Array<{ top: number; bottom: number }> = [];
  const walker = doc.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (!node.textContent?.trim()) continue;
    const range = doc.createRange();
    range.selectNodeContents(node);
    const rects = typeof range.getClientRects === "function" ? range.getClientRects() : [];
    for (const box of Array.from(rects)) {
      if (box.width < 1 || box.height < 1) continue;
      boxes.push({ top: box.top, bottom: box.bottom });
    }
  }
  boxes.sort((a, b) => a.top + a.bottom - (b.top + b.bottom));
  const lines: Array<{ top: number; bottom: number }> = [];
  for (const box of boxes) {
    const center = (box.top + box.bottom) / 2;
    const line = lines.find(
      (candidate) => center > candidate.top && center < candidate.bottom,
    );
    if (line) {
      line.top = Math.min(line.top, box.top);
      line.bottom = Math.max(line.bottom, box.bottom);
    } else {
      lines.push({ ...box });
    }
  }
  return lines.length;
}

/**
 * Quantas linhas `text` ocupa na loja, no lugar `id`, a 360 px. `null` quando
 * nao da para medir (texto vazio, sem documento, ou sem motor de desenho):
 * quem chama nao mostra nada, em vez de inventar um numero.
 *
 * Toda propriedade de fonte que herda e redefinida no bloco de medida: o
 * painel pode ter numeros tabulares ou outra variante no corpo, e a loja nao.
 */
export function measurePhoneLines(
  text: string,
  id: PhoneSurfaceId,
  doc: Document | undefined = typeof document === "undefined" ? undefined : document,
): number | null {
  return measurePhoneFit(text, id, doc)?.lines ?? null;
}

/**
 * A mesma medida, com o "no limite": a largura da ULTIMA caixa de linha do
 * texto contra a largura do lugar. So vale para quem esta no maximo (2
 * linhas): com 1, sobra uma linha inteira; com 3 ou mais, o aviso ja e outro.
 */
export function measurePhoneFit(
  text: string,
  id: PhoneSurfaceId,
  doc: Document | undefined = typeof document === "undefined" ? undefined : document,
): PhoneFit | null {
  if (!doc?.body || !text.trim()) return null;
  const surface: PhoneSurface = PHONE_SURFACES[id];
  const box = doc.createElement("div");
  box.setAttribute("aria-hidden", "true");
  box.setAttribute("data-phone-measure", id);
  const style = box.style;
  style.setProperty("position", "absolute");
  style.setProperty("left", "-10000px");
  style.setProperty("top", "0");
  style.setProperty("visibility", "hidden");
  style.setProperty("pointer-events", "none");
  style.setProperty("box-sizing", "content-box");
  style.setProperty("margin", "0");
  style.setProperty("padding", "0");
  style.setProperty("border", "0");
  style.setProperty("width", `${surface.widthPx}px`);
  style.setProperty("font-family", surface.face === "display" ? DISPLAY_FONT : UI_FONT);
  style.setProperty("font-size", `${surface.sizePx}px`);
  style.setProperty("font-weight", String(surface.weight));
  style.setProperty("font-style", "normal");
  style.setProperty("font-stretch", "100%");
  style.setProperty("font-variant", "normal");
  style.setProperty("font-feature-settings", "normal");
  style.setProperty("font-variation-settings", "normal");
  style.setProperty("font-kerning", "auto");
  style.setProperty("font-optical-sizing", "auto");
  style.setProperty("line-height", `${surface.lineHeightPx}px`);
  style.setProperty("letter-spacing", `${surface.letterSpacingPx}px`);
  style.setProperty("word-spacing", "0px");
  style.setProperty("text-transform", surface.uppercase ? "uppercase" : "none");
  style.setProperty("text-indent", "0");
  style.setProperty("text-rendering", "auto");
  style.setProperty("white-space", surface.nowrap ? "nowrap" : "normal");
  style.setProperty("word-break", "normal");
  style.setProperty("hyphens", "manual");
  style.setProperty("overflow-wrap", surface.breakAnywhere ? "anywhere" : "normal");
  style.setProperty("direction", "ltr");
  style.setProperty("writing-mode", "horizontal-tb");
  box.textContent = text;
  doc.body.appendChild(box);
  try {
    const lines = countLineBoxes(box);
    if (lines <= 0) return null;
    let edge = false;
    if (lines === PHONE_MAX_LINES) {
      const range = doc.createRange();
      range.selectNodeContents(box);
      const rects = Array.from(range.getClientRects()).filter((rect) => rect.width >= 1);
      const last = rects.reduce<DOMRect | null>((pick, rect) => (!pick || rect.bottom > pick.bottom ? rect : pick), null);
      const left = box.getBoundingClientRect().left;
      edge = last !== null && (last.right - left) / surface.widthPx > PHONE_EDGE_FILL;
    }
    return { lines, edge };
  } finally {
    box.remove();
  }
}

/**
 * O numero de linhas de `text` no celular, ao vivo. Espera a fonte da loja
 * estar carregada (`document.fonts.load`): medir com a fonte reserva daria a
 * quebra de outra letra. Sem `FontFaceSet` mede direto. Campo sem lugar na
 * loja (`id` vazio) ou texto vazio: `null`, e nada aparece.
 */
export function usePhoneLines(
  text: string,
  id: PhoneSurfaceId | undefined,
): PhoneFit | null {
  const [measured, setMeasured] = useState<PhoneFit | null>(null);
  const wanted = Boolean(id && text.trim());
  useEffect(() => {
    if (!id || !text.trim()) return;
    let alive = true;
    const run = () => {
      if (alive) setMeasured(measurePhoneFit(text, id));
    };
    const fonts = typeof document === "undefined" ? undefined : document.fonts;
    if (!fonts || typeof fonts.load !== "function") run();
    else fonts.load(phoneFontSpec(id), text).then(run, run);
    return () => {
      alive = false;
    };
  }, [text, id]);
  // Enquanto a medida do texto novo nao volta, vale a ultima: o numero nao
  // pisca a cada tecla. Texto apagado some na hora.
  return wanted ? measured : null;
}
