/*
 * ORIGEM — tudo que abre nasce onde a mao estava.
 *
 * Um unico ouvinte de `pointerdown` no documento guarda a ultima posicao do
 * ponteiro. Quem abre um dialogo logo depois (Modal, ConfirmDialog, Drawer)
 * pergunta por `readRecentPressOrigin()` e, se o toque foi ha menos de 800 ms,
 * escala a partir dali (`--ros-origin-x/y` no elemento do dialogo). Aberturas
 * sem toque — teclado, atalho, evento do servidor — ficam com o centro.
 *
 * Nao e um hook porque nao ha estado React envolvido: e um fato do documento.
 * O ouvinte e passivo e em captura para nao disputar com `stopPropagation`
 * de ninguem.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */

type PressOrigin = { x: number; y: number; at: number };

const ORIGIN_MAX_AGE_MS = 800;
let last: PressOrigin | null = null;
let installed = false;

function install() {
  if (installed || typeof document === "undefined") return;
  installed = true;
  document.addEventListener(
    "pointerdown",
    (event) => {
      last = { x: event.clientX, y: event.clientY, at: performance.now() };
    },
    { capture: true, passive: true },
  );
}

/** Ponto de viewport do ultimo toque, se foi recente; senao `null`. */
export function readRecentPressOrigin(): { x: number; y: number } | null {
  install();
  if (!last) return null;
  if (performance.now() - last.at > ORIGIN_MAX_AGE_MS) return null;
  return { x: last.x, y: last.y };
}

/**
 * Escreve a origem da abertura no elemento, em porcentagem do proprio
 * retangulo. `origin` pode vir de fora: quem abre o dialogo DEPOIS de uma
 * espera (a cobranca Pix so monta o dialogo quando a rede responde) captura
 * `readRecentPressOrigin()` no clique e passa aqui, senao o toque ja teria
 * envelhecido alem dos 800 ms. Continuacao do texto original:
 * retangulo (limitada a 0-100 para um toque fora do dialogo nao mandar a
 * origem para fora dele). Sem toque recente, remove as variaveis: o CSS cai
 * no centro.
 */
export function applyPressOrigin(
  element: HTMLElement,
  origin: { x: number; y: number } | null = readRecentPressOrigin(),
) {
  if (!origin) {
    element.style.removeProperty("--ros-origin-x");
    element.style.removeProperty("--ros-origin-y");
    return;
  }
  const rect = element.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return;
  const clamp = (value: number) => Math.min(100, Math.max(0, value));
  element.style.setProperty(
    "--ros-origin-x",
    `${clamp(((origin.x - rect.left) / rect.width) * 100).toFixed(1)}%`,
  );
  element.style.setProperty(
    "--ros-origin-y",
    `${clamp(((origin.y - rect.top) / rect.height) * 100).toFixed(1)}%`,
  );
}

/*
 * O ouvinte nasce com o modulo, nao com a primeira leitura: senao o PRIMEIRO
 * dialogo aberto depois de carregar a pagina nasce sempre do centro (o toque
 * que o abriu aconteceu antes de alguem perguntar por ele).
 */
install();
