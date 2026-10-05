import { useEffect, useState } from "react";
import { flushSync } from "react-dom";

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
// O armazenamento pode faltar ou recusar a escrita. A escolha continua valida
// nesta aba, sem compartilhar estado com outras janelas ou fixtures.
const sessionPreferences = new WeakMap<Window, ThemePreference>();
// O desejo pode preceder o callback nativo. Consumidores (ex.: salao 3D)
// permanecem no tema aplicado ate o navegador capturar a tela antiga.
const appliedPreferences = new WeakMap<Window, ThemePreference>();

/**
 * `matchMedia` pode faltar: webview antiga, harness de teste, o export
 * autonomo do salao aberto de `file://`. Sem a guarda, a ausencia derruba o
 * boot inteiro em vez de custar a deteccao de UM ajuste — e o padrao do
 * produto e "system", entao ela e consultada em toda leitura de tema.
 */
function darkMediaQuery(
  env: typeof window | null = typeof window === "undefined" ? null : window,
): MediaQueryList | null {
  if (!env || typeof env.matchMedia !== "function") return null;
  return env.matchMedia("(prefers-color-scheme: dark)");
}

function systemTheme(env?: typeof window): ResolvedTheme {
  return darkMediaQuery(env)?.matches ? "dark" : "light";
}

/**
 * `localStorage` NAO E UMA LEITURA SEGURA. O acessor em si lanca quando o
 * navegador bloqueia dados do site (aba anonima do Safari, "block third-party
 * cookies" em iframe, origem opaca). Sem esta guarda, um usuario nessa
 * configuracao nao perdia so a preferencia salva: `initTheme` lancava no boot e
 * `useTheme` derrubava toda tela que o consome — inclusive o salao 3D, que le o
 * tema para decidir se o salao esta de dia ou em servico.
 *
 * Sem escolha nesta sessao ou preferencia salva, seguimos o sistema operacional.
 */
function storedPreference(env: typeof window): ThemePreference | null {
  try {
    const stored = env.localStorage.getItem(STORAGE_KEY);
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
  return preferenceFor(window);
}

function preferenceFor(env: typeof window): ThemePreference {
  const sessionPreference = sessionPreferences.get(env);
  if (sessionPreference) return sessionPreference;
  const stored = storedPreference(env);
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

function stamp(preference: ThemePreference, env: typeof window = window) {
  const resolved = preference === "system" ? systemTheme(env) : preference;
  const root = env.document.documentElement;
  appliedPreferences.set(env, preference);
  root.dataset.theme = resolved;
  root.style.colorScheme = resolved;
  env.document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute(
      "content",
      resolved === "dark" ? "#171719" : "#f3efe7",
    );
}

export function setThemePreference(preference: ThemePreference) {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  beginThemeChange(window);
  applyPreference(preference, window);
}

function rememberPreference(preference: ThemePreference, env: typeof window) {
  sessionPreferences.set(env, preference);
  // A escrita falha nas mesmas configuracoes da leitura. O tema da sessao vale
  // do mesmo jeito; o que se perde e lembrar da escolha na proxima visita.
  try {
    env.localStorage.setItem(STORAGE_KEY, preference);
  } catch { /* Armazenamento bloqueado: a escolha vale ate fechar a aba. */ }
}

function applyPreference(preference: ThemePreference, env: typeof window) {
  rememberPreference(preference, env);
  stamp(preference, env);
  env.dispatchEvent(new env.CustomEvent(CHANGE_EVENT));
}

/* ------------------------------------------------------------------------- *
 * Troca de tema "premium" (View Transitions API)
 * ------------------------------------------------------------------------- */

const FADE_CLASS = "ros-theme-fading";
const FREEZE_CLASS = "ros-theme-freeze";
const THEME_TRANSITION_TYPE = "ros-theme";
const TYPED_THEME_SELECTOR = ":active-view-transition-type(ros-theme)";
const FADE_DURATION_MS = 260;
const CIRCLE_DURATION_MS = 520;
const THEME_EASING = "cubic-bezier(0.32, 0.72, 0, 1)";
const NEW_SNAPSHOT = "::view-transition-new(root)";
type ThemeTransition = {
  ready?: Promise<unknown>;
  finished?: Promise<unknown>;
  skipTransition?: () => void;
  types?: { add: (type: string) => unknown };
};

type ThemeTransitionState = {
  epoch: number;
  transition?: ThemeTransition;
  timer?: number;
  animations?: Animation[];
  stopMotionWatch?: () => void;
};
const transitionStates = new WeakMap<Window, ThemeTransitionState>();

type ViewTransitionDocument = Document & {
  startViewTransition?: (update: () => void) => ThemeTransition;
};

function cancelThemeAnimations(state?: ThemeTransitionState) {
  for (const animation of state?.animations ?? []) {
    try { animation.cancel(); } catch { /* A nova escolha continua valida. */ }
  }
  if (state) state.animations = undefined;
}

function clearThemeClasses(root: HTMLElement) {
  // DOMTokenList.remove atualiza o atributo mesmo sem os tokens pedidos.
  // Evitar essa mutacao na raiz antes da captura quando nao ha nada a limpar.
  if (root.classList.contains(THEME_TRANSITION_CLASS) ||
      root.classList.contains(FREEZE_CLASS) || root.classList.contains(FADE_CLASS)) {
    root.classList.remove(THEME_TRANSITION_CLASS, FREEZE_CLASS, FADE_CLASS);
  }
}

function beginThemeChange(env: typeof window): ThemeTransitionState {
  const previous = transitionStates.get(env);
  const state = { epoch: (previous?.epoch ?? 0) + 1 };
  // Invalidar primeiro: skipTransition pode terminar a transicao anterior.
  transitionStates.set(env, state);
  previous?.stopMotionWatch?.();
  cancelThemeAnimations(previous);
  try {
    previous?.transition?.skipTransition?.();
  } catch { /* A escolha nova continua mesmo se a API de cancelamento falhar. */ }
  if (previous?.timer !== undefined) env.clearTimeout(previous.timer);
  const root = env.document.documentElement;
  clearThemeClasses(root);
  return state;
}

function finishThemeChange(env: typeof window, state: ThemeTransitionState) {
  if (transitionStates.get(env)?.epoch !== state.epoch) return;
  state.stopMotionWatch?.();
  state.stopMotionWatch = undefined;
  const root = env.document.documentElement;
  clearThemeClasses(root);
  cancelThemeAnimations(state);
  if (state.timer !== undefined) env.clearTimeout(state.timer);
  state.timer = undefined;
  state.transition = undefined;
}

// Opt-in de diagnostico: o caminho padrao continua usando o freeze conhecido.
const FINISH_THEME_EXPERIMENT = "data-ros-theme-freeze-experiment";
const THEME_PAINT_TRANSITIONS = new Set([
  "color", "background-color", "border-top-color", "border-right-color",
  "border-bottom-color", "border-left-color", "outline-color", "box-shadow",
  "text-shadow", "text-decoration-color", "column-rule-color", "filter",
  "backdrop-filter", "fill", "stroke",
]);

/** A captura antiga ja ocorreu; nao enumerar antes do callback nativo. */
function snapshotThemeCssTransitions(env: typeof window): Set<Animation> | null {
  try {
    if (env.document.documentElement.getAttribute(FINISH_THEME_EXPERIMENT) !== "finish" ||
        typeof env.CSSTransition !== "function" ||
        typeof env.document.getAnimations !== "function") return null;
    const animations = env.document.getAnimations();
    if (!Array.isArray(animations)) return null;
    return new Set(animations.filter(animation => animation instanceof env.CSSTransition));
  } catch { return null; }
}

/** Identidade nova nao prova origem tematica: experimento restrito a pintura. */
function finishNewThemeCssTransitions(
  env: typeof window,
  state: ThemeTransitionState,
  before: Set<Animation>,
): boolean {
  try {
    const animations = env.document.getAnimations();
    if (!Array.isArray(animations)) return false;
    const fresh = animations.filter(animation =>
      animation instanceof env.CSSTransition && !before.has(animation) &&
      THEME_PAINT_TRANSITIONS.has(animation.transitionProperty),
    );
    for (const animation of fresh) {
      // Efeitos e APIs podem reentrar. Um callback antigo nao toca o tema novo.
      if (transitionStates.get(env)?.epoch !== state.epoch) return true;
      animation.finish();
    }
    return true;
  } catch { return false; }
}

function freezeThemeDescendants(env: typeof window, state: ThemeTransitionState) {
  const root = env.document.documentElement;
  try {
    const types = state.transition?.types;
    if (typeof env.CSS?.supports === "function" &&
        env.CSS.supports(`selector(${TYPED_THEME_SELECTOR})`) &&
        typeof types?.add === "function") {
      // Somente depois da captura antiga. A UA retira o tipo ativo junto com
      // os snapshots; finished continua sendo dono da limpeza visual/WAAPI.
      types.add(THEME_TRANSITION_TYPE);
      // update tambem roda em uma VT pulada. Setlike mutavel nao prova que
      // esta transicao ainda e a ativa; o fallback protege a estampa nesse caso.
      if (root.matches(TYPED_THEME_SELECTOR)) return;
    }
  } catch { /* API/seletor parcial: manter o freeze local de compatibilidade. */ }
  root.classList.add(FREEZE_CLASS);
}

function animateThemeCircle(
  env: typeof window,
  state: ThemeTransitionState,
  origin?: { x: number; y: number },
) {
  if (transitionStates.get(env)?.epoch !== state.epoch || !state.transition) return;
  const root = env.document.documentElement;
  if (typeof root.animate !== "function") return; // O circulo CSS continua.
  const x = origin?.x ?? env.innerWidth / 2;
  const y = origin?.y ?? env.innerHeight / 2;
  const radius = Math.ceil(Math.hypot(
    Math.max(x, env.innerWidth - x),
    Math.max(y, env.innerHeight - y),
  )) + 1;
  let animation: Animation | undefined;
  try {
    // Parametros ficam SOMENTE no pseudo-elemento. Variaveis herdadas no
    // <html> recalculavam toda a arvore antes da captura e de novo na limpeza.
    animation = root.animate([
      { clipPath: `circle(12px at ${x}px ${y}px)`, offset: 0, easing: THEME_EASING },
      { clipPath: `circle(18vmax at ${x}px ${y}px)`, offset: 0.35, easing: THEME_EASING },
      { clipPath: `circle(${radius}px at ${x}px ${y}px)`, offset: 1 },
    ], {
      duration: CIRCLE_DURATION_MS,
      // CSS aplica easing entre keyframes; preservamos a mesma curva por trecho.
      easing: "linear",
      fill: "both",
      pseudoElement: NEW_SNAPSHOT,
    });
    void animation.finished.catch(() => {}); // cancelamento em alternancias rapidas
    // Um motor antigo pode ignorar a opcao e animar o <html>. Nesse caso,
    // cancelar imediatamente conserva o circulo CSS e o documento inteiro.
    if ((animation.effect as KeyframeEffect | null)?.pseudoElement !== NEW_SNAPSHOT) {
      animation.cancel();
      return;
    }
    const cssCircle = typeof root.getAnimations === "function"
      ? root.getAnimations().find((candidate) =>
        (candidate as CSSAnimation).animationName === "ros-theme-circle-reveal" &&
        (candidate.effect as KeyframeEffect | null)?.pseudoElement === NEW_SNAPSHOT,
      )
      : undefined;
    // Mesmo inicio que o recuo CSS; nao reinicia a curva no callback de ready.
    if (cssCircle?.startTime !== null && cssCircle?.startTime !== undefined)
      animation.startTime = cssCircle.startTime;
    state.animations = [animation];
    cssCircle?.cancel();
  } catch {
    try { animation?.cancel(); } catch { /* O circulo CSS permanece ativo. */ }
  }
}

/**
 * Troca o tema com uma transicao visual (par CSS: theme-transition.css).
 *
 * - Com View Transitions API disponivel, sem prefers-reduced-motion e com o
 *   tema resolvido realmente mudando: o tema novo entra num circulo que
 *   expande a partir de `origin` (coordenadas de viewport, em px — tipicamente
 *   o centro do botao clicado). Sem `origin`, o circulo parte do centro da
 *   tela. Sem animacao de pseudo-elemento por WAAPI, o circulo CSS continua
 *   a partir do centro da viewport (mesmos 520ms e recuo).
 * - Caso contrario (navegador sem a API, reduced-motion, ou preferencia que
 *   nao muda o tema resolvido): fallback com a classe `ros-theme-fading` no
 *   <html> por ~260ms (fade do fundo da raiz e topbar) e troca direta.
 *
 * Uso no botao de toggle (integracao do shell):
 *
 *   const rect = event.currentTarget.getBoundingClientRect();
 *   setThemePreferenceAnimated(next, {
 *     x: rect.left + rect.width / 2,
 *     y: rect.top + rect.height / 2,
 *   });
 *
 * O circulo tambem vale no modo leve; ele nao usa fade em toda a arvore.
 * A API existente (setThemePreference/toggle/useTheme) permanece intacta;
 * esta funcao e um envelope aditivo por cima de setThemePreference.
 */
export function setThemePreferenceAnimated(
  preference: ThemePreference,
  origin?: { x: number; y: number },
) {
  if (typeof window === "undefined" || typeof document === "undefined") return;

  const env = window;
  const root = env.document.documentElement;
  const state = beginThemeChange(env);
  const willChange =
    resolveTheme(preference) !== (root.dataset.theme ?? resolveTheme());
  // Sem `matchMedia` nao da para saber a preferencia de movimento: nao anima.
  const motionQuery = typeof env.matchMedia === "function"
    ? env.matchMedia("(prefers-reduced-motion: reduce)")
    : null;
  const reducedMotion = !motionQuery || motionQuery.matches;
  const doc = env.document as ViewTransitionDocument;
  let applied = false;
  let snapshot = false;
  const update = () => {
    if (applied || transitionStates.get(env)?.epoch !== state.epoch) return;
    applied = true;
    // Apenas diagnostico: transicoes locais naturais, sem flush extra.
    const naturalTransitions = snapshot &&
      root.getAttribute("data-ros-theme-freeze-experiment") === "none";
    const previousTransitions = snapshot && !naturalTransitions
      ? snapshotThemeCssTransitions(env) : null;
    if (transitionStates.get(env)?.epoch !== state.epoch) return;
    // Sem opt-in/API, preservar a ordem e o freeze padrao. O marker tambem
    // conserva a posse dos snapshots e bloqueia o aquecimento durante a troca.
    if (snapshot) root.classList.add(THEME_TRANSITION_CLASS);
    if (snapshot && !naturalTransitions && !previousTransitions)
      freezeThemeDescendants(env, state);
    const apply = () => {
      stamp(preference, env);
      env.dispatchEvent(new env.CustomEvent(CHANGE_EVENT));
    };
    if (!previousTransitions) {
      apply();
      return;
    }
    // Garantir glyph/consumidores no novo tema antes de enumerar. flushSync
    // pode executar trabalho React pendente: permanece restrito ao experimento.
    flushSync(apply);
    if (transitionStates.get(env)?.epoch !== state.epoch) return;
    const completed = finishNewThemeCssTransitions(env, state, previousTransitions);
    if (transitionStates.get(env)?.epoch !== state.epoch) return;
    if (!completed) freezeThemeDescendants(env, state);
  };
  rememberPreference(preference, env);

  if (
    typeof doc.startViewTransition === "function" &&
    !reducedMotion &&
    willChange
  ) {
    const cleanup = () => finishThemeChange(env, state);
    try {
      snapshot = true;
      const transition = doc.startViewTransition(update);
      state.transition = transition;
      const stopForReducedMotion = () => {
        if (transitionStates.get(env)?.epoch !== state.epoch ||
            !state.transition || !motionQuery?.matches) return;
        // CSS animation:none nao cancela WAAPI. A escolha permanece aplicada,
        // inclusive se o SO mudar antes de a captura antiga chamar update.
        snapshot = false;
        update();
        try { transition.skipTransition?.(); }
        catch { /* Cancelamento WAAPI e limpeza abaixo independem de skip. */ }
        cleanup();
      };
      motionQuery?.addEventListener("change", stopForReducedMotion);
      state.stopMotionWatch = () =>
        motionQuery?.removeEventListener("change", stopForReducedMotion);
      if (typeof transition?.ready?.then === "function") {
        void transition.ready.then(
          () => {
            // A preferencia pode mudar durante a captura, antes de change.
            if (motionQuery?.matches) stopForReducedMotion();
            else animateThemeCircle(env, state, origin);
          },
          () => {}, // skip/rejeicao: finished ainda aplica a limpeza com posse
        );
      }
      if (typeof transition?.finished?.then === "function") {
        void transition.finished.then(cleanup, cleanup);
      } else {
        state.timer = env.setTimeout(cleanup, 560);
      }
      stopForReducedMotion(); // cobre mudanca entre a primeira leitura e o listener
      return;
    } catch {
      cleanup();
      snapshot = false;
      // A transition may already be occupied by another UI change. The
      // color-fade fallback below still applies the requested preference.
    }
  }

  // Fallback: crossfade de cores. Sob reduced-motion, ou quando o tema
  // resolvido nao muda, troca seca (o CSS ja neutraliza a classe no primeiro
  // caso; no segundo nao ha nada a animar).
  if (!reducedMotion && willChange) {
    root.classList.add(FADE_CLASS);
    state.timer = env.setTimeout(() => finishThemeChange(env, state), FADE_DURATION_MS);
  }
  update();
}

/** Aplica o tema salvo no boot e segue o sistema quando em "system". */
export function initTheme() {
  if (typeof window === "undefined") return;
  const env = window;
  stamp(preferenceFor(env), env);
  darkMediaQuery(env)?.addEventListener("change", () => {
    if (preferenceFor(env) === "system") {
      beginThemeChange(env);
      stamp("system", env);
      env.dispatchEvent(new env.CustomEvent(CHANGE_EVENT));
    }
  });
}

/** Hook para UI de alternancia (ex.: botao no shell). */
export function useTheme() {
  const [preference, setPreferenceState] = useState<ThemePreference>(() => {
    if (typeof window === "undefined") return "light";
    return appliedPreferences.get(window) ?? preferenceFor(window);
  });
  const [resolved, setResolved] = useState<ResolvedTheme>(() =>
    preference === "system" ? systemTheme() : preference,
  );

  useEffect(() => {
    const env = window;
    const sync = () => {
      const next = appliedPreferences.get(env) ?? preferenceFor(env);
      setPreferenceState(next);
      setResolved(next === "system" ? systemTheme(env) : next);
    };
    env.addEventListener(CHANGE_EVENT, sync);
    sync();
    return () => env.removeEventListener(CHANGE_EVENT, sync);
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
