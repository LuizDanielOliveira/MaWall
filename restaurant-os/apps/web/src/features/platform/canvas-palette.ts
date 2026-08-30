/**
 * A PALETA DO CANVAS, LIDA DA FOLHA — e o motivo de ela nao poder ser lida no laco.
 *
 * `ctx.strokeStyle` recebe uma string de cor resolvida; ele nao aceita
 * `var(--pu-grid)`. Ate 29/08/2026 isso virou desculpa para cravar dezoito
 * valores dentro do TSX, e o resultado foi a cena ficar de fora de toda troca
 * de identidade do sistema: a folha mudava, o grafo nao.
 *
 * A cura e ler os tokens UMA VEZ e guardar o resultado. Ler `getComputedStyle`
 * dentro do laco de animacao seria trocar um defeito por outro pior: cada
 * leitura forca o navegador a resolver estilo e layout pendentes, e a 60 quadros
 * por segundo isso e um custo por quadro numa tela que ja desenha centenas de
 * particulas. A leitura acontece na TROCA DE TEMA — um evento raro — e o laco
 * so consome o objeto pronto.
 *
 * POR QUE A CENA NAO INVERTE COM O TEMA. A moldura do canvas e
 * `--ros-color-forest-950` (#390f03) nos DOIS temas — o token nao e redefinido
 * no bloco escuro: um grafo luminoso precisa de fundo escuro para existir.
 * Entao os tokens `--pu-*` sao escolhidos para ESSE fundo e nao acompanham
 * claro/escuro — o que eles acompanham e a folha. No dia
 * em que a cena virar tema-consciente, ela muda no CSS e o canvas segue sozinho,
 * porque a leitura ja esta ligada aos tres caminhos de troca de tema.
 *
 * A licao que originou este arquivo esta medida: quando os pontos da legenda
 * passaram a consumir `--ros-success`/`--ros-warning`/`--ros-danger`, eles
 * cairam para 2,48–3,37:1 sobre a moldura da cena no tema CLARO, contra
 * 5,68–9,13:1 dos tokens `--pu-*`. Token certo, fundo errado.
 */

export type Rgb = { r: number; g: number; b: number };

/** Matiz e saturacao guardadas para quem varia so a luminosidade por quadro. */
export type Hs = { h: number; s: number };

export type CanvasPalette = {
  /** Fio da sinapse por faixa de status HTTP. */
  status2xx: Rgb;
  status3xx: Rgb;
  status4xx: Rgb;
  status5xx: Rgb;
  /** Malha de fundo e ligacoes em repouso. */
  grid: Rgb;
  link: Rgb;
  /** Nos. `nodeBody` viaja como matiz+saturacao: a luminosidade e por quadro. */
  nodeFlash: Rgb;
  nodeAura: Rgb;
  nodeBody: Hs;
  nodeRing: Rgb;
  nodeLabel: Rgb;
  /** Nucleo. */
  coreGlow: Rgb;
  coreRing: Rgb;
  coreIn: Rgb;
  coreOut: Rgb;
  coreMark: Rgb;
};

/**
 * O TOM UNICO DE QUANDO A FOLHA NAO PODE SER LIDA.
 *
 * Aqui existia uma tabela com os quinze valores da paleta, repetidos do CSS.
 * Ela parecia prudente e era o contrario: uma copia funcional ESCONDE a falha
 * que ela deveria sobreviver. Se alguem renomear um token, a leitura passa a
 * devolver vazio, a cena continua pintando as cores antigas e ninguem descobre
 * — que e literalmente o defeito de origem deste modulo, so que mudado de
 * lugar.
 *
 * Um tom neutro so, para todos os papeis, faz o oposto: a cena degrada para um
 * grafo monocromatico, o que e IMPOSSIVEL de nao notar. O caso real e estreito
 * (o valor inicial do ref, sobrescrito pelo efeito antes do primeiro quadro; e
 * ambientes sem estilo computado, onde o canvas e decorativo), entao o custo de
 * degradar visivelmente e zero e o ganho e um defeito que se denuncia.
 *
 * Nao e um hex: e o mesmo formato `Rgb` que o resto do modulo usa. Cor de
 * verdade desta tela mora no CSS, e so la.
 */
const UNREADABLE: Rgb = { r: 148, g: 163, b: 184 };

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
const RGB = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i;
const HSL = /^hsla?\(\s*([\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%/i;

/**
 * Custom property NAO e normalizada pelo navegador: `getPropertyValue` devolve
 * exatamente o texto declarado. Por isso o parser aceita as tres notacoes em vez
 * de assumir `rgb()` como faria com uma propriedade comum.
 */
export function parseColor(value: string): Rgb | null {
  const text = value.trim();
  if (!text) return null;

  const hex = HEX.exec(text);
  if (hex) {
    const digits =
      hex[1].length === 3
        ? hex[1]
            .split("")
            .map((c) => c + c)
            .join("")
        : hex[1];
    return {
      r: Number.parseInt(digits.slice(0, 2), 16),
      g: Number.parseInt(digits.slice(2, 4), 16),
      b: Number.parseInt(digits.slice(4, 6), 16),
    };
  }

  const rgb = RGB.exec(text);
  if (rgb) {
    return { r: Number(rgb[1]), g: Number(rgb[2]), b: Number(rgb[3]) };
  }

  const hsl = HSL.exec(text);
  if (hsl) {
    return hslToRgb(Number(hsl[1]), Number(hsl[2]) / 100, Number(hsl[3]) / 100);
  }

  return null;
}

export function hslToRgb(h: number, s: number, l: number): Rgb {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  const [r1, g1, b1] =
    hp < 1
      ? [c, x, 0]
      : hp < 2
        ? [x, c, 0]
        : hp < 3
          ? [0, c, x]
          : hp < 4
            ? [0, x, c]
            : hp < 5
              ? [x, 0, c]
              : [c, 0, x];
  const m = l - c / 2;
  return {
    r: Math.round((r1 + m) * 255),
    g: Math.round((g1 + m) * 255),
    b: Math.round((b1 + m) * 255),
  };
}

/** So matiz e saturacao: a luminosidade do no muda a cada quadro. */
export function rgbToHs({ r, g, b }: Rgb): Hs {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;
  const l = (max + min) / 2;
  if (delta === 0) return { h: 0, s: 0 };
  const s = delta / (1 - Math.abs(2 * l - 1));
  const h =
    max === rn
      ? 60 * (((gn - bn) / delta) % 6)
      : max === gn
        ? 60 * ((bn - rn) / delta + 2)
        : 60 * ((rn - gn) / delta + 4);
  return { h: ((h % 360) + 360) % 360, s };
}

/** `rgba()` explicito no lugar da antiga cirurgia de string `hsl(` -> `hsla(`. */
export function withAlpha({ r, g, b }: Rgb, alpha: number): string {
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function solid({ r, g, b }: Rgb): string {
  return `rgb(${r}, ${g}, ${b})`;
}

/** Corpo do no: matiz e saturacao da folha, luminosidade viva por quadro. */
export function nodeBodyColor({ h, s }: Hs, lightnessPercent: number): string {
  return solid(hslToRgb(h, s, lightnessPercent / 100));
}

function readToken(styles: CSSStyleDeclaration | null, name: string): Rgb {
  return parseColor(styles?.getPropertyValue(name) ?? "") ?? UNREADABLE;
}

/**
 * Le a paleta da cena a partir do elemento onde os `--pu-*` estao declarados.
 *
 * `element` nulo (ou fora do documento) devolve a cena inteira no tom neutro —
 * ver `UNREADABLE`. Nao lanca: um erro aqui apagaria a animacao. O grafo
 * monocromatico e o aviso.
 */
export function readCanvasPalette(element: Element | null): CanvasPalette {
  const styles =
    element && typeof window !== "undefined"
      ? window.getComputedStyle(element)
      : null;

  return {
    status2xx: readToken(styles, "--pu-status-2xx"),
    status3xx: readToken(styles, "--pu-status-3xx"),
    status4xx: readToken(styles, "--pu-status-4xx"),
    status5xx: readToken(styles, "--pu-status-5xx"),
    grid: readToken(styles, "--pu-grid"),
    link: readToken(styles, "--pu-link"),
    nodeFlash: readToken(styles, "--pu-node-flash"),
    nodeAura: readToken(styles, "--pu-node-aura"),
    nodeBody: rgbToHs(readToken(styles, "--pu-node-body")),
    nodeRing: readToken(styles, "--pu-ink-strong"),
    nodeLabel: readToken(styles, "--pu-node-label"),
    coreGlow: readToken(styles, "--pu-core-glow"),
    coreRing: readToken(styles, "--pu-core-ring"),
    coreIn: readToken(styles, "--pu-core-in"),
    coreOut: readToken(styles, "--pu-core-out"),
    coreMark: readToken(styles, "--pu-ink-strong"),
  };
}

/**
 * Liga a releitura aos TRES caminhos pelos quais o tema pode mudar.
 *
 * 1. `data-theme="dark"` e 2. `data-theme="light"` — escolha explicita, que
 *    `theme.ts` estampa no `<html>`. Um `MutationObserver` com filtro de
 *    atributo cobre os dois com um observador so.
 * 3. Preferencia "system" (o padrao do produto): `theme.ts` resolve pela media
 *    query e ESTAMPA o atributo, entao o observador tambem pega. O ouvinte de
 *    `matchMedia` existe para a janela em que o atributo ainda nao foi
 *    estampado — antes de `initTheme`, ou num harness que nao roda o boot. Sem
 *    ele, a cena ficaria presa na paleta do primeiro quadro nesse caso.
 *
 * Devolve a funcao de limpeza; os dois assinantes saem juntos.
 */
export function observeThemeChanges(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};

  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });

  const media = window.matchMedia("(prefers-color-scheme: dark)");
  // Safari < 14 so tem `addListener`; o app suporta iOS 16.4+, mas a guarda
  // custa uma linha e evita um TypeError que mataria o laco inteiro.
  if (typeof media.addEventListener === "function") {
    media.addEventListener("change", onChange);
  }

  return () => {
    observer.disconnect();
    if (typeof media.removeEventListener === "function") {
      media.removeEventListener("change", onChange);
    }
  };
}
