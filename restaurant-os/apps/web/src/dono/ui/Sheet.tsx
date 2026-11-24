/**
 * FOLHA QUE SOBE DE BAIXO.
 *
 *   <Sheet open={aberta} onClose={fechar} title={t("lojas")} tall>
 *     ...
 *   </Sheet>
 *   // pagina interna: `back` mostra a seta; `pageKey` + `depth` dizem que a
 *   // pagina trocou e para que lado ela entra
 *   <Sheet open title={t("pausar")} back={voltar} pageKey="pausa" depth={1}
 *          footer={<Button full onPress={pausar}>{frase}</Button>}>
 *
 * COMO ANDA (a v1 travava aqui; cada item e uma regra):
 * - O PAINEL (`.dn-sheet`) e o que se move, por `transform`; o rolador
 *   (`.dn-sheet__body`) e filho dele e nunca anima.
 * - Abre com a WAAPI no MESMO quadro em que `open` vira verdadeiro (efeito de
 *   layout, antes da pintura; sem `setState` + `requestAnimationFrame`).
 * - Arrasto pelo cabecalho inteiro (`touch-action: none`) e pelo conteudo
 *   quando a rolagem esta no topo e o gesto e para baixo. A decisao sai no
 *   PRIMEIRO movimento; o `touchmove` (nao passivo) cancela a rolagem nativa
 *   so quando a folha assumiu, para o iOS nao mandar `pointercancel`.
 * - Durante o arrasto o React NAO renderiza: o `transform` do painel e a
 *   opacidade do fundo sao escritos num `requestAnimationFrame`.
 * - Solta: fecha por distancia (25% da altura) OU velocidade (0,5 px/ms para
 *   baixo), com mola que parte da velocidade do dedo; senao volta ao lugar
 *   com mola. Arremesso para CIMA (mais de 0,5 px/ms) nunca fecha, mesmo
 *   depois de 25%. `pointercancel` volta ao lugar.
 * - Aberta: o resto do app fica `inert` + `aria-hidden`; o foco vai para a
 *   folha e volta para quem abriu (logo que a saida comeca: a saida nao
 *   bloqueia o toque). Esc volta uma pagina ou fecha; Tab fica preso nela.
 * - Altura maxima `calc(100% - var(--sat) - .75rem)`; o pe fica acima do
 *   `--sab`; com teclado aberto a camada encolhe pelo `--kb` (lido do
 *   `visualViewport`) e o campo focado rola para a vista.
 * - Troca de pagina: a nova entra por `translateX` + opacidade; a altura
 *   muda seca (altura nunca anima).
 * - Portal no <body> com raiz `data-ui-scope="portal"` (contrato da casa).
 */
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { IconButton } from "./Button";
import { cx, isTopLayer, pushLayer } from "./layers";
import {
  EASE_OUT,
  SPRING_ENTER,
  SPRING_EXIT,
  SPRING_SETTLE,
  currentTranslateY,
  play,
  reducedMotion,
  sampleSpring,
  springKeyframes,
  ty,
  type Played,
} from "./motion";
import { t } from "./t";

export type SheetProps = {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  /** Linha curta abaixo do titulo. */
  lead?: ReactNode;
  /** Mostra a seta de voltar (pagina interna). Esc tambem volta. */
  back?: () => void;
  /** Altura cheia (listas longas). Sem `tall`, cresce com o conteudo. */
  tall?: boolean;
  /** Pe fixo (acao principal), acima da barra de gestos. */
  footer?: ReactNode;
  /** Identifica a pagina interna: trocar anima a entrada de lado. */
  pageKey?: string;
  /** Profundidade da pagina (cresce: entra da direita; diminui: da esquerda). */
  depth?: number;
  className?: string;
  children: ReactNode;
};

/** Fecha por distancia: fracao da altura do painel. */
export const CLOSE_DISTANCE = 0.25;
/** Fecha por velocidade: px/ms para baixo. */
export const CLOSE_VELOCITY = 0.5;

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const NO_DRAG = "input, textarea, select, [contenteditable=''], [contenteditable='true'], [data-no-drag]";

type Phase = "closed" | "open" | "closing";
type Sample = { t: number; y: number };
type Gesture = {
  id: number;
  x0: number;
  y0: number;
  base: number;
  origin: "head" | "body";
  decided: boolean;
  dragging: boolean;
  dy: number;
  height: number;
  samples: Sample[];
  frame: number;
};

function panelHeight(panel: HTMLElement): number {
  const measured = panel.getBoundingClientRect().height || panel.offsetHeight;
  if (measured > 0) return measured;
  return typeof window !== "undefined" ? Math.max(1, window.innerHeight * 0.6) : 600;
}

/** Puxar para cima resiste: no maximo 40 px. */
function resist(y: number): number {
  if (y >= 0) return y;
  const limit = 40;
  return -limit * (1 - 1 / (1 + -y / limit / 2));
}

function velocityOf(samples: Sample[], now: number): number {
  if (samples.length < 2) return 0;
  const last = samples[samples.length - 1];
  // Dedo parado antes de soltar: sem arremesso.
  if (now - last.t > 80) return 0;
  let first = last;
  for (let index = samples.length - 1; index >= 0; index -= 1) {
    if (last.t - samples[index].t > 100) break;
    first = samples[index];
  }
  const span = last.t - first.t;
  return span > 0 ? (last.y - first.y) / span : 0;
}

function eventTime(event: Event): number {
  return event.timeStamp > 0 ? event.timeStamp : performance.now();
}

export function Sheet({
  open,
  onClose,
  title,
  lead,
  back,
  tall = false,
  footer,
  pageKey,
  depth,
  className,
  children,
}: SheetProps) {
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);

  const titleId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const scrimRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);

  // O que os ouvintes nativos leem (sempre o render mais novo).
  const latest = useRef({ open, onClose, back });
  useLayoutEffect(() => {
    latest.current = { open, onClose, back };
  });

  const life = useRef<{
    phase: Phase;
    anims: Played[];
    release: (() => void) | null;
    returnFocus: HTMLElement | null;
    page: { key: string | undefined; depth: number } | null;
    scrollByPage: Map<string, number>;
    unmount: () => void;
  }>({
    phase: "closed",
    anims: [],
    release: null,
    returnFocus: null,
    page: null,
    scrollByPage: new Map(),
    unmount: () => {},
  });
  life.current.unmount = () => setMounted(false);

  /* ----------------------------------------------------------- motor */

  const stopAnims = () => {
    const state = life.current;
    const running = state.anims;
    state.anims = [];
    for (const anim of running) anim.cancel();
  };

  /** Painel e fundo do ponto `fromY` (px) ate `toY`, com mola. */
  const runSpring = (
    fromY: number,
    toY: number,
    velocity: number,
    spring: typeof SPRING_ENTER,
    stopAtTarget: boolean,
  ): Promise<void> => {
    const panel = panelRef.current;
    const scrim = scrimRef.current;
    if (!panel || !scrim) return Promise.resolve();
    const height = panelHeight(panel);
    const opacity = (y: number) => String(Math.max(0, Math.min(1, 1 - y / height)));
    // Estado final escrito antes: sem animacao, ja esta no lugar.
    panel.style.transform = toY === 0 ? "" : ty(toY);
    scrim.style.opacity = toY === 0 ? "" : opacity(toY);
    if (reducedMotion() || Math.abs(toY - fromY) < 0.5) return Promise.resolve();
    const samples = sampleSpring(fromY, toY, velocity, spring, { stopAtTarget });
    const options = { duration: samples.duration, fill: "none" as const };
    const anims = [
      play(panel, springKeyframes(samples, (y) => ({ transform: ty(y) })), options, "transform"),
      play(scrim, springKeyframes(samples, (y) => ({ opacity: opacity(y) })), options, "opacity"),
    ];
    life.current.anims = anims;
    return Promise.all(anims.map((anim) => anim.finished)).then(() => {
      if (life.current.anims === anims) life.current.anims = [];
    });
  };

  const restoreFocus = () => {
    const state = life.current;
    const target = state.returnFocus;
    state.returnFocus = null;
    if (target && target.isConnected && typeof target.focus === "function") {
      target.focus({ preventScroll: true });
    }
  };

  /** Comeca a sair: solta o resto do app na hora e desce com a mola. */
  const beginClose = (velocity: number) => {
    const state = life.current;
    const panel = panelRef.current;
    const root = rootRef.current;
    if (state.phase !== "open" || !panel || !root) return;
    state.phase = "closing";
    root.setAttribute("data-closing", "");
    state.release?.();
    state.release = null;
    restoreFocus();
    const fromY = currentTranslateY(panel);
    stopAnims();
    const height = panelHeight(panel);
    void runSpring(fromY, height + 24, Math.max(0, velocity), SPRING_EXIT, true).then(() => {
      // Quem usa ainda nao fechou (fecha pela rota, no proximo `popstate`):
      // a folha espera fora da tela, sem bloquear nada.
      if (life.current.phase === "closing" && !latest.current.open) life.current.unmount();
    });
  };

  const enter = () => {
    const state = life.current;
    const panel = panelRef.current;
    const scrim = scrimRef.current;
    const root = rootRef.current;
    if (!panel || !scrim || !root) return;
    const wasClosing = state.phase === "closing";
    const fromY = wasClosing ? currentTranslateY(panel) : null;
    stopAnims();
    state.phase = "open";
    root.removeAttribute("data-closing");
    state.release = pushLayer(root);
    if (!state.returnFocus && document.activeElement instanceof HTMLElement && !root.contains(document.activeElement)) {
      state.returnFocus = document.activeElement;
    }
    if (!panel.contains(document.activeElement)) panel.focus({ preventScroll: true });
    if (fromY !== null) {
      void runSpring(fromY, 0, 0, SPRING_ENTER, false);
      return;
    }
    // Primeira subida: em % da propria altura (sem medir no quadro de abrir).
    panel.style.transform = "";
    scrim.style.opacity = "";
    const samples = sampleSpring(100, 0, 0, SPRING_ENTER, { precision: 0.25 });
    const options = { duration: samples.duration, fill: "none" as const };
    state.anims = [
      play(
        panel,
        springKeyframes(samples, (p) => ({ transform: `translate3d(0, ${p}%, 0)` })),
        options,
        "transform",
      ),
      play(scrim, [{ opacity: 0 }, { opacity: 1 }], { duration: samples.duration, easing: EASE_OUT }, "opacity"),
    ];
  };

  // Abre e fecha conforme `open`, antes da pintura.
  useLayoutEffect(() => {
    if (!mounted) return;
    const state = life.current;
    if (open) {
      if (state.phase !== "open") enter();
      return;
    }
    if (state.phase === "open") beginClose(0);
    else if (state.phase === "closing" && state.anims.length === 0) setMounted(false);
    // `enter`/`beginClose` leem refs; so `open`/`mounted` decidem.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mounted]);

  // Desmontada aberta (a tela que a tinha saiu): solta tudo.
  useLayoutEffect(() => {
    const state = life.current;
    return () => {
      for (const anim of state.anims) anim.cancel();
      state.anims = [];
      state.release?.();
      state.release = null;
      if (state.phase === "open") restoreFocus();
      state.phase = "closed";
      state.page = null;
      state.scrollByPage.clear();
    };
  }, []);

  /* ------------------------------------------------- gesto de arrasto */

  useLayoutEffect(() => {
    if (!mounted) return;
    const root = rootRef.current;
    const panel = panelRef.current;
    const scrim = scrimRef.current;
    const head = headRef.current;
    const body = bodyRef.current;
    if (!root || !panel || !scrim || !head || !body) return;
    let gesture: Gesture | null = null;

    const paint = () => {
      const g = gesture;
      if (!g) return;
      g.frame = 0;
      const y = resist(g.base + g.dy);
      panel.style.transform = ty(y);
      scrim.style.opacity = String(Math.max(0, Math.min(1, 1 - y / g.height)));
    };

    const begin = (g: Gesture) => {
      g.dragging = true;
      // Pegou a folha no meio da subida ou da volta: segura de onde ela esta
      // (so quando o arrasto e decidido: toque e rolagem nao congelam nada).
      if (life.current.anims.length > 0) {
        g.base = currentTranslateY(panel);
        stopAnims();
        panel.style.transform = ty(g.base);
      }
      g.height = panelHeight(panel);
      panel.style.willChange = "transform";
      scrim.style.willChange = "opacity";
      try {
        panel.setPointerCapture?.(g.id);
      } catch {
        // sem captura, o gesto segue enquanto o dedo estiver na folha
      }
    };

    const decide = (dx: number, dy: number): boolean => {
      const g = gesture;
      if (!g) return false;
      if (g.decided) return g.dragging;
      if (dx === 0 && dy === 0) return false;
      g.decided = true;
      const vertical = Math.abs(dy) >= Math.abs(dx);
      const wants =
        vertical && (g.origin === "head" || (dy > 0 && body.scrollTop <= 0));
      if (wants) begin(g);
      else gesture = null;
      return wants;
    };

    const onDown = (event: PointerEvent) => {
      if (life.current.phase !== "open" || gesture) return;
      if (event.pointerType === "mouse" && event.button !== 0) return;
      const target = event.target as Element | null;
      if (!target || target.closest(NO_DRAG)) return;
      const origin = head.contains(target) ? "head" : body.contains(target) ? "body" : null;
      if (!origin) return;
      if (origin === "body" && body.scrollTop > 0) return;
      const time = eventTime(event);
      const g: Gesture = {
        id: event.pointerId ?? 1,
        x0: event.clientX,
        y0: event.clientY,
        base: 0,
        origin,
        decided: false,
        dragging: false,
        dy: 0,
        height: 0,
        samples: [{ t: time, y: 0 }],
        frame: 0,
      };
      gesture = g;
    };

    const onMove = (event: PointerEvent) => {
      const g = gesture;
      if (!g || (event.pointerId ?? 1) !== g.id) return;
      const dx = event.clientX - g.x0;
      const dy = event.clientY - g.y0;
      if (!decide(dx, dy)) return;
      g.dy = dy;
      g.samples.push({ t: eventTime(event), y: dy });
      if (g.samples.length > 24) g.samples.splice(0, g.samples.length - 24);
      if (!g.frame) g.frame = requestAnimationFrame(paint);
    };

    // iOS: so um `touchmove` cancelado impede a rolagem nativa (e o
    // `pointercancel` que viria com ela).
    const onTouchMove = (event: TouchEvent) => {
      const g = gesture;
      if (!g) return;
      if (!g.decided) {
        const touch = event.touches[0];
        if (touch) decide(touch.clientX - g.x0, touch.clientY - g.y0);
      }
      if (gesture?.dragging && event.cancelable) event.preventDefault();
    };

    const swallowClick = () => {
      const stop = (click: Event) => {
        click.preventDefault();
        click.stopPropagation();
      };
      root.addEventListener("click", stop, { capture: true, once: true });
      window.setTimeout(() => root.removeEventListener("click", stop, { capture: true }), 400);
    };

    const finish = (event: PointerEvent, cancelled: boolean) => {
      const g = gesture;
      if (!g || (event.pointerId ?? 1) !== g.id) return;
      gesture = null;
      if (g.frame) cancelAnimationFrame(g.frame);
      if (!g.dragging) return;
      try {
        panel.releasePointerCapture?.(g.id);
      } catch {
        // ja solta
      }
      panel.style.willChange = "";
      scrim.style.willChange = "";
      const time = eventTime(event);
      if (!cancelled) {
        g.dy = event.clientY - g.y0;
        g.samples.push({ t: time, y: g.dy });
        swallowClick();
      }
      const y = resist(g.base + g.dy);
      panel.style.transform = ty(y);
      const velocity = cancelled ? 0 : velocityOf(g.samples, time);
      const shouldClose =
        !cancelled &&
        y > 0 &&
        (velocity > CLOSE_VELOCITY || (y > g.height * CLOSE_DISTANCE && velocity > -CLOSE_VELOCITY));
      if (shouldClose) {
        beginClose(velocity);
        latest.current.onClose();
        return;
      }
      void runSpring(y, 0, cancelled ? 0 : velocity, SPRING_SETTLE, false);
    };
    const onUp = (event: PointerEvent) => finish(event, false);
    const onCancel = (event: PointerEvent) => finish(event, true);

    panel.addEventListener("pointerdown", onDown);
    panel.addEventListener("pointermove", onMove);
    panel.addEventListener("pointerup", onUp);
    panel.addEventListener("pointercancel", onCancel);
    panel.addEventListener("touchmove", onTouchMove, { passive: false });
    return () => {
      if (gesture?.frame) cancelAnimationFrame(gesture.frame);
      gesture = null;
      panel.removeEventListener("pointerdown", onDown);
      panel.removeEventListener("pointermove", onMove);
      panel.removeEventListener("pointerup", onUp);
      panel.removeEventListener("pointercancel", onCancel);
      panel.removeEventListener("touchmove", onTouchMove);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mounted]);

  /* ------------------------------------------ teclado: Esc, Tab, --kb */

  useLayoutEffect(() => {
    if (!mounted) return;
    const root = rootRef.current;
    const panel = panelRef.current;
    if (!root || !panel) return;
    const onKey = (event: KeyboardEvent) => {
      if (life.current.phase !== "open" || !isTopLayer(root)) return;
      if (event.key === "Escape") {
        event.preventDefault();
        const { back: goBack, onClose: close } = latest.current;
        if (goBack) goBack();
        else close();
        return;
      }
      if (event.key !== "Tab") return;
      const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (element) => !element.closest("[inert]"),
      );
      if (items.length === 0) {
        event.preventDefault();
        panel.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || active === panel)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      } else if (!panel.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);

    // Teclado virtual: a camada encolhe pelo que o teclado cobre.
    const viewport = typeof window !== "undefined" ? window.visualViewport : null;
    const onViewport = () => {
      if (!viewport) return;
      const covered = Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop));
      root.style.setProperty("--kb", `${covered}px`);
      root.style.setProperty("--vv-top", `${Math.max(0, Math.round(viewport.offsetTop))}px`);
      root.toggleAttribute("data-kb", covered > 0);
      const active = document.activeElement as HTMLElement | null;
      if (covered > 0 && active && panel.contains(active) && active.matches("input, textarea, select")) {
        active.scrollIntoView?.({ block: "nearest" });
      }
    };
    viewport?.addEventListener("resize", onViewport);
    viewport?.addEventListener("scroll", onViewport);
    onViewport();
    return () => {
      document.removeEventListener("keydown", onKey);
      viewport?.removeEventListener("resize", onViewport);
      viewport?.removeEventListener("scroll", onViewport);
    };
  }, [mounted]);

  /* ------------------------------------------------ pagina interna */

  useLayoutEffect(() => {
    if (!mounted) return;
    const state = life.current;
    const body = bodyRef.current;
    const panel = panelRef.current;
    const next = { key: pageKey, depth: depth ?? (back ? 1 : 0) };
    const previous = state.page;
    state.page = next;
    if (!previous || previous.key === next.key || !body || !panel) return;
    const direction = Math.sign(next.depth - previous.depth);
    body.scrollTop = direction < 0 ? (state.scrollByPage.get(next.key ?? "") ?? 0) : 0;
    if (!panel.contains(document.activeElement)) panel.focus({ preventScroll: true });
    play(
      pageRef.current,
      [
        { transform: `translate3d(${direction * 24}px, 0, 0)`, opacity: 0 },
        { transform: "translate3d(0, 0, 0)", opacity: 1 },
      ],
      { duration: 240, easing: EASE_OUT },
    );
  }, [mounted, pageKey, depth, back]);

  useLayoutEffect(() => {
    if (!mounted) return;
    const body = bodyRef.current;
    if (!body) return;
    const save = () => {
      const key = life.current.page?.key;
      if (key !== undefined) life.current.scrollByPage.set(key, body.scrollTop);
    };
    body.addEventListener("scroll", save, { passive: true });
    return () => body.removeEventListener("scroll", save);
  }, [mounted]);

  if (!mounted || typeof document === "undefined") return null;

  return createPortal(
    <div ref={rootRef} className={cx("dn-layer dn-sheet-root", className)} data-ui-scope="portal">
      <div ref={scrimRef} className="dn-sheet__scrim" aria-hidden="true" onClick={() => latest.current.onClose()} />
      <div
        ref={panelRef}
        className={cx("dn-sheet", tall && "dn-sheet--tall", footer ? "dn-sheet--foot" : null)}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <header ref={headRef} className="dn-sheet__head">
          <span className="dn-sheet__grip" aria-hidden="true" />
          <div className={cx("dn-sheet__bar", back && "dn-sheet__bar--back")}>
            {back ? <IconButton icon="back" label={t("back")} onPress={() => back()} /> : null}
            <div className="dn-sheet__titles">
              <h2 id={titleId} className="dn-sheet__title">
                {title}
              </h2>
              {lead ? <p className="dn-sheet__lead">{lead}</p> : null}
            </div>
            <IconButton icon="close" label={t("close")} onPress={() => onClose()} />
          </div>
        </header>
        <div ref={bodyRef} className="dn-sheet__body">
          <div ref={pageRef} key={pageKey} className="dn-sheet__page">
            {children}
          </div>
        </div>
        {footer ? <div className="dn-sheet__foot">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}
