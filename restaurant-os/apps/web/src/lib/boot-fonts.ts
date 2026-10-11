/*
 * A PRIMEIRA PINTURA DO REACT JA SAI COM AS FONTES DA MARCA.
 *
 * A tela de boot (`RestaurantBootScreen`) e a primeira coisa que o React
 * pinta em TODA rota, e ela escreve com a fonte de titulo: o "OS" fantasma
 * de 36vw, o h1 e a marca usam `--ros-font-display` (Space Grotesk). Fonte
 * declarada em `@font-face` so e baixada quando um texto a usa, entao o
 * download comecava no proprio quadro do boot e chegava uns 15 ms depois
 * dele: o boot pintava com a fonte de reserva (DejaVu no Linux) e trocava.
 * O "OS" encolhia de 654 para 512 px e, ancorado a direita, andava 142 px;
 * a tinta do h1 subia 5 px; e onde a reserva quebrava o titulo numa linha
 * a mais (1280 x 640), o palco centralizado saltava 36 px. O portao do
 * navegador media 0,034 a 0,063 de CLS em 78 de 179 cargas (Conta, Visao
 * geral e Entrada, claro e escuro, 11/10/2026), antes de a tela de verdade
 * aparecer.
 *
 * O caminho de sempre seria `<link rel="preload">`, e ele esta fechado de
 * proposito: preload entra como `link` no orcamento de stylesheetTransfer
 * do portao (ver `fontPreloadPlugin` em vite.config.ts — so a Hanken cabe).
 * Entao a fonte e PEDIDA aqui, pela API de fontes, assim que o entry roda —
 * em paralelo com o catalogo do idioma, que o primeiro render ja espera —, e
 * o primeiro render espera as duas coisas. Enquanto isso fica na tela a
 * abertura estatica do index.html, que usa `system-ui` e nao depende de
 * fonte nenhuma. Os bytes sao os mesmos que o boot ja baixava em toda rota;
 * so a hora do pedido mudou. O custo e de tempo, so na carga fria: se a
 * fonte chegar depois do idioma, o primeiro render espera a diferenca (nas
 * cargas seguintes ela sai do cache do service worker, `pwa-policy.mjs`).
 *
 * A espera tem teto: fonte que nao chega (rede ruim, arquivo fora) nunca
 * segura o painel por mais de `BOOT_FONT_WAIT_MS`. Falha de carga conta como
 * pronta — a tela segue com a reserva, como seguia antes.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */

/**
 * As faces que a tela de boot usa. A familia e a primeira de cada token em
 * `design-system/v2/tokens.css`; o peso cai dentro da faixa da face variavel
 * (300-700 na Space, 100-900 na Hanken), entao um pedido por familia baixa a
 * face que o boot vai usar. A amostra leva a cedilha e o til de "operacao",
 * que o boot escreve: tudo no subconjunto latino.
 */
export const BOOT_FONTS = [
  '700 1em "Space Grotesk Variable"',
  '520 1em "Hanken Grotesk Variable"',
] as const;

export const BOOT_FONT_SAMPLE = "OS Restaurant \u00e7\u00e3";

/** Teto da espera: a abertura estatica nunca fica presa por causa de fonte. */
export const BOOT_FONT_WAIT_MS = 1_000;

type FontLoader = Pick<FontFaceSet, "load">;

export function awaitBootFonts(
  fonts: FontLoader | undefined = globalThis.document?.fonts,
  waitMs: number = BOOT_FONT_WAIT_MS,
): Promise<void> {
  if (!fonts || typeof fonts.load !== "function") return Promise.resolve();
  let loads: Promise<unknown>;
  try {
    loads = Promise.all(
      BOOT_FONTS.map((font) => fonts.load(font, BOOT_FONT_SAMPLE)),
    );
  } catch {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, waitMs);
    const settle = () => {
      clearTimeout(timer);
      resolve();
    };
    loads.then(settle, settle);
  });
}
