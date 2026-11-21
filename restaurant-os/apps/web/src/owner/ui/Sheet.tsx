/**
 * FOLHA QUE SOBE DE BAIXO, com pilha pai -> filha.
 *
 * API (para as proximas ondas; nao precisa falar com ninguem):
 *
 *   const [pages, setPages] = useState<SheetPage[]>([]);
 *   <Sheet
 *     pages={pages}                                  // [] = fechada
 *     onClose={() => setPages([])}                   // fundo, X, arrasto, Esc na raiz
 *     onBack={() => setPages((p) => p.slice(0, -1))} // seta e Esc na filha
 *   />
 *   setPages([{ key: "avisos", title: "Avisos", tall: true, content: <Lista/> }]);  // abre
 *   setPages((p) => [...p, { key: `aviso-${id}`, title, lead, content: <Detalhe/> }]); // filha
 *
 * - `key` identifica a pagina: trocar a do topo anima a entrada DE LADO (da
 *   direita quando a pilha cresce, da esquerda quando volta) e a ALTURA da
 *   folha anda ate a nova, sem pulo.
 * - `tall`: a folha ocupa 94% da altura (listas longas); senao, cresce com o
 *   conteudo ate 94%.
 * - `hero` (opcional): uma foto que ocupa o topo da pagina, de borda a borda,
 *   com o fechar POR CIMA dela (o titulo vem logo abaixo). Quando a foto rola
 *   para fora, uma barra fixa com a alca e o fechar desce no topo.
 * - VOLTAR DEVOLVE A ROLAGEM: a pagina mae volta na posicao em que estava
 *   quando a filha abriu (uma lista longa nao recomeca do topo).
 * - Pendura-se no `sheetHost` do contexto (dentro de `.ow-app`, acima das
 *   abas), fora da aba que rola e anima.
 * - Acessibilidade: `role="dialog"`, `aria-modal`, titulo ligado por id, foco
 *   preso dentro enquanto aberta e devolvido a quem abriu ao fechar; Esc volta
 *   uma pagina (ou fecha na raiz). Movimento curto com `prefers-reduced-motion`.
 */
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { useOwner } from "../use-owner";
import { OwnerIcon } from "./Icon";

export type SheetPage = {
  key: string;
  title: ReactNode;
  lead?: ReactNode;
  tall?: boolean;
  hero?: ReactNode;
  content: ReactNode;
};

/** O fechamento espera a folha descer (`--ros-duration-context`). */
const EXIT_MS = 360;
/** Arrastar mais que isto pela alca fecha. */
const DRAG_CLOSE_PX = 90;

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function reducedMotion() {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function Sheet({
  pages,
  onClose,
  onBack,
}: {
  pages: readonly SheetPage[];
  onClose: () => void;
  onBack?: () => void;
}) {
  const { t } = useTranslation();
  const { sheetHost } = useOwner();
  const titleId = useId();
  const sheetRef = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);

  // A ultima pilha nao vazia continua na tela enquanto a folha desce.
  const [shown, setShown] = useState<readonly SheetPage[]>(pages);
  const [phase, setPhase] = useState<"closed" | "entering" | "open" | "closing">(
    pages.length > 0 ? "entering" : "closed",
  );
  const open = pages.length > 0;
  // De que lado a pagina nova entra (pilha que cresce: direita; que volta: esquerda).
  const [direction, setDirection] = useState<"fwd" | "bwd" | null>(null);
  // A rolagem de cada pagina, guardada enquanto a pessoa rola: ao voltar da
  // filha, a mae reaparece onde estava. A chave corrente so troca no efeito
  // de layout, DEPOIS da troca de pagina: o evento de rolagem que o navegador
  // dispara ao encurtar o conteudo cai na pagina nova, nunca apaga a da mae.
  const scrollByKey = useRef(new Map<string, number>());
  const scrollKey = useRef<string | null>(null);
  const heroRef = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    if (open) {
      setShown(pages);
      setPhase((current) => (current === "closed" || current === "closing" ? "entering" : current));
      return;
    }
    setPhase((current) => (current === "closed" ? current : "closing"));
  }, [open, pages]);

  // Entrar: um quadro na posicao de baixo, depois sobe (a transicao do CSS anda).
  useEffect(() => {
    if (phase !== "entering") return;
    if (!returnFocus.current && document.activeElement instanceof HTMLElement) {
      returnFocus.current = document.activeElement;
    }
    // Reaberta antes de desmontar (fechou arrastando e abriu de novo): o
    // `transform` deixado pelo arrasto prenderia a folha la embaixo.
    if (sheetRef.current) sheetRef.current.style.transform = "";
    const frame = window.requestAnimationFrame(() => {
      setPhase("open");
      sheetRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [phase]);

  // Sair: espera descer, desmonta e devolve o foco a quem abriu.
  useEffect(() => {
    if (phase !== "closing") return;
    const timer = window.setTimeout(
      () => {
        setPhase("closed");
        setShown([]);
        // A proxima abertura sobe de baixo, sem entrar de lado, e do topo.
        setDirection(null);
        setScrolled(false);
        scrollByKey.current.clear();
        const target = returnFocus.current;
        returnFocus.current = null;
        if (target?.isConnected) target.focus({ preventScroll: true });
      },
      reducedMotion() ? 0 : EXIT_MS,
    );
    return () => window.clearTimeout(timer);
  }, [phase]);

  // Aberta, desenha o que chegou AGORA; descendo, a ultima pilha que havia.
  const visible = open ? pages : shown;
  const depth = visible.length;
  const top = visible[depth - 1];
  const back = depth > 1 && onBack ? onBack : null;

  // Direcao da troca de pagina e altura que anda (sem pulo).
  const lastDepth = useRef(depth);
  const lastHeight = useRef(0);
  const topKey = top?.key ?? null;
  const onSheetScroll = () => {
    const sheet = sheetRef.current;
    if (!sheet) return;
    if (scrollKey.current !== null) scrollByKey.current.set(scrollKey.current, sheet.scrollTop);
    const hero = heroRef.current;
    const past = hero ? sheet.scrollTop > hero.offsetHeight - 56 : false;
    setScrolled((current) => (current === past ? current : past));
  };
  useLayoutEffect(() => {
    const sheet = sheetRef.current;
    if (!sheet) {
      lastDepth.current = depth;
      return;
    }
    const before = lastHeight.current;
    const after = sheet.getBoundingClientRect().height;
    if (depth !== lastDepth.current && lastDepth.current > 0 && depth > 0) {
      const growing = depth > lastDepth.current;
      setDirection(growing ? "fwd" : "bwd");
      sheet.scrollTop = growing ? 0 : (scrollByKey.current.get(topKey ?? "") ?? 0);
      setScrolled(Boolean(heroRef.current) && sheet.scrollTop > (heroRef.current?.offsetHeight ?? 0) - 56);
      // O botao que abriu a filha (ou a seta de voltar) saiu da tela com a
      // pagina antiga: sem isto o foco caia no <body>, fora da folha, e o
      // leitor de tela perdia onde estava. A pagina nova pode focar algo dela
      // depois (efeito do filho, que roda depois deste).
      if (!sheet.contains(document.activeElement)) sheet.focus({ preventScroll: true });
      if (before > 0 && Math.abs(after - before) > 2 && !reducedMotion() && sheet.animate) {
        sheet.animate([{ height: `${before}px` }, { height: `${after}px` }], {
          duration: 380,
          easing: "cubic-bezier(0.16, 1, 0.3, 1)",
        });
      }
    }
    lastDepth.current = depth;
    lastHeight.current = after;
    scrollKey.current = topKey;
    if (depth === 0) scrollByKey.current.clear();
  }, [depth, topKey]);

  // Esc volta uma pagina; Tab fica preso dentro da folha.
  const handleKey = useCallback(
    (event: KeyboardEvent) => {
      if (phase !== "open" && phase !== "entering") return;
      if (event.key === "Escape") {
        event.preventDefault();
        if (back) back();
        else onClose();
        return;
      }
      if (event.key !== "Tab") return;
      const sheet = sheetRef.current;
      if (!sheet) return;
      const items = [...sheet.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
        (element) => element.offsetParent !== null || element === document.activeElement,
      );
      if (items.length === 0) {
        event.preventDefault();
        sheet.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || active === sheet)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      } else if (!sheet.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    },
    [back, onClose, phase],
  );
  useEffect(() => {
    if (phase === "closed") return;
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [handleKey, phase]);

  // Arrastar pela alca: segue o dedo; passou do limite, fecha.
  const drag = useRef<{ y: number; dy: number } | null>(null);
  const onGrabDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    drag.current = { y: event.clientY, dy: 0 };
    sheetRef.current?.classList.add("ow-sheet--dragging");
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Sem captura o arrasto so termina ao soltar dentro da alca.
    }
  };
  const onGrabMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    const sheet = sheetRef.current;
    if (!state || !sheet) return;
    state.dy = Math.max(0, event.clientY - state.y);
    sheet.style.transform = `translateY(${state.dy}px)`;
  };
  const onGrabUp = () => {
    const state = drag.current;
    const sheet = sheetRef.current;
    drag.current = null;
    if (!state || !sheet) return;
    sheet.classList.remove("ow-sheet--dragging");
    if (state.dy > DRAG_CLOSE_PX) {
      // Segue descendo de onde o dedo soltou. Limpar o `transform` aqui fazia a
      // folha SUBIR de volta por um quadro antes de descer (quem fecha pela
      // rota so muda a pilha no proximo `popstate`). A entrada seguinte limpa.
      sheet.style.transform = "translateY(105%)";
      onClose();
      return;
    }
    sheet.style.transform = "";
  };

  if (phase === "closed" || !top) return null;

  const layer = (
    <div className="ow-sheet-layer" data-phase={phase}>
      <div className="ow-scrim" aria-hidden="true" onClick={onClose} />
      <div
        ref={sheetRef}
        className={[
          "ow-sheet",
          top.tall ? "ow-sheet--tall" : "",
          top.hero ? "ow-sheet--hero" : "",
          top.hero && scrolled ? "ow-sheet--scrolled" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onScroll={onSheetScroll}
      >
        <div
          className="ow-sheet__grab"
          onPointerDown={onGrabDown}
          onPointerMove={onGrabMove}
          onPointerUp={onGrabUp}
          onPointerCancel={onGrabUp}
          title={t("owner.sheet.handle")}
        >
          <span className="ow-sheet__handle" />
        </div>
        <div key={top.key} className="ow-sheet__page" data-dir={direction ?? undefined}>
          {top.hero ? (
            <>
              {/* A foto rolou para fora: a barra fixa traz o fechar de volta ao
                  alcance (a alca, fixa, fica por cima dela). Para o leitor de
                  tela o fechar e o de cima da foto: este so existe ao toque. */}
              <div className="ow-sheet__bar" aria-hidden="true">
                <button
                  type="button"
                  className="ow-round ow-round--ghost"
                  tabIndex={-1}
                  aria-label={t("owner.sheet.close")}
                  onClick={onClose}
                >
                  <OwnerIcon name="close" />
                </button>
              </div>
              <div ref={heroRef} className="ow-sheet__hero">
                {top.hero}
                <button
                  type="button"
                  className="ow-round ow-sheet__onimg"
                  aria-label={t("owner.sheet.close")}
                  onClick={onClose}
                >
                  <OwnerIcon name="close" />
                </button>
              </div>
            </>
          ) : null}
          <header
            className={[
              "ow-sheet__head",
              back ? "ow-sheet__head--back" : "",
              top.hero ? "ow-sheet__head--hero" : "",
            ]
              .filter(Boolean)
              .join(" ")}
          >
            {back ? (
              <button
                type="button"
                className="ow-round ow-round--ghost"
                aria-label={t("owner.sheet.back")}
                onClick={back}
              >
                <OwnerIcon name="left" />
              </button>
            ) : null}
            <div className="ow-sheet__titles">
              <h2 id={titleId}>{top.title}</h2>
              {top.lead ? <p className="ow-sheet__lead">{top.lead}</p> : null}
            </div>
            {top.hero ? null : (
              <button
                type="button"
                className="ow-round ow-round--ghost"
                aria-label={t("owner.sheet.close")}
                onClick={onClose}
              >
                <OwnerIcon name="close" />
              </button>
            )}
          </header>
          {top.content}
        </div>
      </div>
    </div>
  );

  // A raiz do portal e JSX escrito AQUI e declara o escopo: o contrato de
  // `lib/section-keep-alive.js` varre todo `createPortal` do painel para
  // saber que camada pertence a quem. O involucro nao tem caixa (CSS
  // `.ow-sheet-portal`): o desenho continua sendo o da `.ow-sheet-layer`.
  return sheetHost
    ? createPortal(<div className="ow-sheet-portal" data-ui-scope="portal">{layer}</div>, sheetHost)
    : layer;
}
