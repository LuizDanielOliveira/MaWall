import { useEffect, useState } from "react";

/**
 * Tema claro/escuro (D3 do plano-apex-total).
 *
 * A preferencia e por dispositivo (localStorage), com tres estados:
 * "system" (padrao — segue prefers-color-scheme), "light" e "dark".
 * O tema resolvido e estampado em <html data-theme="..."> e o CSS em
 * tokens.css faz o resto. Portais (modais, toast) ficam sob <html>,
 * entao herdam o tema sem trabalho extra.
 */

export type ThemePreference = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

const STORAGE_KEY = "ros-theme";
const CHANGE_EVENT = "ros-theme-change";
const THEME_TRANSITION_CLASS = "ros-theme-transition";

/**
 * `matchMedia` pode faltar: webview antiga, harness de teste, o export
 * autonomo do salao aberto de `file://`. Sem a guarda, a ausencia derruba o
 * boot inteiro em vez de custar a deteccao de UM ajuste — e o padrao do
 * produto e "system", entao ela e consultada em toda leitura de tema.
 */
function darkMediaQuery(): MediaQueryList | null {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return null;
  return window.matchMedia("(prefers-color-scheme: dark)");
}

function systemTheme(): ResolvedTheme {
  return darkMediaQuery()?.matches ? "dark" : "light";
}

/**
 * `localStorage` NAO E UMA LEITURA SEGURA. O acessor em si lanca quando o
 * navegador bloqueia dados do site (aba anonima do Safari, "block third-party
 * cookies" em iframe, origem opaca). Sem esta guarda, um usuario nessa
 * configuracao nao perdia so a preferencia salva: `initTheme` lancava no boot e
 * `useTheme` derrubava toda tela que o consome — inclusive o salao 3D, que le o
 * tema para decidir se o salao esta de dia ou em servico.
 *
 * O tratamento e degradar para "system", que e o padrao do produto: sem
 * preferencia salva, seguimos o sistema operacional.
 */
function storedPreference(): ThemePreference | null {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return stored === "light" || stored === "dark" || stored === "system" ? stored : null;
  } catch {
    return null;
  }
}

/**
 * O PAINEL ESTA NO MODO LEVE? (04/10/2026)
 *
 * Quem liga o modo e `lib/power-mode.js` (por padrao em todo Mac que nao
 * afirma ter chip Apple, ou pela escolha em Configuracoes > Personalizacao),
 * escrevendo `data-ros-power="lite"` na raiz; a folha
 * `design-system/power-lite.css` tira o movimento infinito e o desfoque. Esta
 * funcao e a mesma pergunta para o JavaScript, para o que CSS nao alcanca: as
 * transicoes de vista (`document.startViewTransition`), que fotografam a tela
 * antes e depois de cada troca e cruzam as duas. Numa GPU integrada com tela
 * Retina, cada foto e uma textura do tamanho da area que muda — medido no Mac
 * Intel emulado (CPU 4x): o filtro de Mesas segurava 60-165 ms o toque so na
 * apresentacao. No modo leve a troca acontece direto, sem o cruzamento.
 *
 * Mora aqui, e nao em `power-mode.js`: aquele modulo so e baixado no Mac ou
 * com escolha gravada (main.tsx), e um modulo proprio virava um chunk
 * estatico a mais (300 B de cabecalho em TODA rota, com Entregas perto do
 * teto de 400 KiB). Esta
 * leitura do atributo e tudo o que as telas precisam. Sem o atributo
 * (Windows, Linux, Mac com chip Apple, no automatico), a resposta e sempre
 * "nao".
 */
export function isLowPowerMode(): boolean {
  return (
    globalThis.document?.documentElement?.getAttribute("data-ros-power") ===
    "lite"
  );
}

export function getThemePreference(): ThemePreference {
  if (typeof window === "undefined") return "light";
  const stored = storedPreference();
  if (stored) {
    return stored;
  }
  // Default "system": as 24 rotas passam o gate de qualidade nos DOIS temas
  // (contraste AA, foco, perf), entao seguir o SO e seguro.
  return "system";
}

export function resolveTheme(
  preference: ThemePreference = getThemePreference(),
): ResolvedTheme {
  return preference === "system" ? systemTheme() : preference;
}

function stamp(preference: ThemePreference) {
  const resolved = resolveTheme(preference);
  const root = document.documentElement;
  root.dataset.theme = resolved;
  root.style.colorScheme = resolved;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute(
      "content",
      resolved === "dark" ? "#171719" : "#f3efe7",
    );
}

export function setThemePreference(preference: ThemePreference) {
  // A escrita falha nas mesmas configuracoes da leitura. O tema da sessao vale
  // do mesmo jeito; o que se perde e lembrar da escolha na proxima visita.
  try {
    window.localStorage.setItem(STORAGE_KEY, preference);
  } catch { /* Armazenamento bloqueado: a escolha vale ate fechar a aba. */ }
  stamp(preference);
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
}

/* ------------------------------------------------------------------------- *
 * Troca de tema "premium" (View Transitions API)
 * ------------------------------------------------------------------------- */

const FADE_CLASS = "ros-theme-fading";
const FADE_DURATION_MS = 260;
let fadeTimer: number | undefined;

type ViewTransitionDocument = Document & {
  startViewTransition?: (update: () => void) => {
    finished?: Promise<unknown>;
  };
};

function clearTransitionOrigin(root: HTMLElement) {
  root.style.removeProperty("--ros-vt-x");
  root.style.removeProperty("--ros-vt-y");
}

/**
 * Troca o tema com uma transicao visual (par CSS: theme-transition.css).
 *
 * - Com View Transitions API disponivel, sem prefers-reduced-motion e com o
 *   tema resolvido realmente mudando: o tema novo entra num circulo que
 *   expande a partir de `origin` (coordenadas de viewport, em px — tipicamente
 *   o centro do botao clicado). Sem `origin`, o circulo parte do centro da
 *   tela.
 * - Caso contrario (navegador sem a API, reduced-motion, ou preferencia que
 *   nao muda o tema resolvido): fallback com a classe `ros-theme-fading` no
 *   <html> por ~260ms (crossfade de cores via transition) e troca direta.
 *
 * Uso no botao de toggle (integracao do shell):
 *
 *   const rect = event.currentTarget.getBoundingClientRect();
 *   setThemePreferenceAnimated(next, {
 *     x: rect.left + rect.width / 2,
 *     y: rect.top + rect.height / 2,
 *   });
 *
 * A API existente (setThemePreference/toggle/useTheme) permanece intacta;
 * esta funcao e um envelope aditivo por cima de setThemePreference.
 */
export function setThemePreferenceAnimated(
  preference: ThemePreference,
  origin?: { x: number; y: number },
) {
  if (typeof document === "undefined") return;

  const root = document.documentElement;
  const willChange =
    resolveTheme(preference) !== (root.dataset.theme ?? resolveTheme());
  // Sem `matchMedia` nao da para saber a preferencia de movimento: nao anima.
  const reducedMotion =
    typeof window.matchMedia !== "function" ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const doc = document as ViewTransitionDocument;

  if (
    typeof doc.startViewTransition === "function" &&
    !reducedMotion &&
    willChange &&
    // Modo leve (Mac Intel): a troca de tema acontece direto, sem fotografar
    // a tela inteira duas vezes (`isLowPowerMode`, acima).
    !isLowPowerMode()
  ) {
    if (origin) {
      root.style.setProperty("--ros-vt-x", `${origin.x}px`);
      root.style.setProperty("--ros-vt-y", `${origin.y}px`);
    } else {
      clearTransitionOrigin(root);
    }
    root.classList.add(THEME_TRANSITION_CLASS);
    const cleanup = () => {
      root.classList.remove(THEME_TRANSITION_CLASS);
      clearTransitionOrigin(root);
    };
    try {
      const transition = doc.startViewTransition(() =>
        setThemePreference(preference),
      );
      if (transition?.finished) {
        void transition.finished.then(cleanup, cleanup);
      } else {
        window.setTimeout(cleanup, 560);
      }
      return;
    } catch {
      cleanup();
      // A transition may already be occupied by another UI change. The
      // color-fade fallback below still applies the requested preference.
    }
  }

  // Fallback: crossfade de cores. Sob reduced-motion, ou quando o tema
  // resolvido nao muda, troca seca (o CSS ja neutraliza a classe no primeiro
  // caso; no segundo nao ha nada a animar).
  if (!reducedMotion && willChange) {
    root.classList.add(FADE_CLASS);
    if (fadeTimer !== undefined) window.clearTimeout(fadeTimer);
    fadeTimer = window.setTimeout(() => {
      root.classList.remove(FADE_CLASS);
      fadeTimer = undefined;
    }, FADE_DURATION_MS);
  }
  setThemePreference(preference);
}

/** Aplica o tema salvo no boot e segue o sistema quando em "system". */
export function initTheme() {
  if (typeof window === "undefined") return;
  stamp(getThemePreference());
  darkMediaQuery()?.addEventListener("change", () => {
    if (getThemePreference() === "system") {
      stamp("system");
      window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
    }
  });
}

/** Hook para UI de alternancia (ex.: botao no shell). */
export function useTheme() {
  const [preference, setPreferenceState] = useState<ThemePreference>(() =>
    getThemePreference(),
  );
  const [resolved, setResolved] = useState<ResolvedTheme>(() => resolveTheme());

  useEffect(() => {
    const sync = () => {
      setPreferenceState(getThemePreference());
      setResolved(resolveTheme());
    };
    window.addEventListener(CHANGE_EVENT, sync);
    return () => window.removeEventListener(CHANGE_EVENT, sync);
  }, []);

  return {
    preference,
    resolved,
    setPreference: setThemePreference,
    /** Variante animada (View Transitions) — ver setThemePreferenceAnimated. */
    setPreferenceAnimated: setThemePreferenceAnimated,
    /** Alterna claro/escuro a partir do tema resolvido atual. */
    toggle: () => setThemePreference(resolved === "dark" ? "light" : "dark"),
  };
}
