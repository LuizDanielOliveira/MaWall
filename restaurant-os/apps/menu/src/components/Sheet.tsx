import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { prefersReducedMotion } from '../state/motion';
import { t } from '../strings';

/**
 * Quanto o dedo precisa descer para a camada fechar.
 *
 * A alça era `aria-hidden` SEM handler nenhum: o sinal universal de "arraste
 * para baixo" desenhado, e nada acontecendo. Afordância que mente custa uma
 * tentativa frustrada em cada abertura de produto — o cliente arrasta, a
 * camada não se move, e só então ele procura o X.
 *
 * 88px é mais que um toque trêmulo e menos que meia camada: abaixo disso a
 * sacola fecharia sozinha enquanto alguém rola a lista de itens.
 */
const CLOSE_AFTER_PX = 88;

/**
 * A CAMADA — bottom sheet no celular, diálogo centrado no desktop.
 *
 * Uma implementação só para configurador, sacola e qualquer camada futura.
 * Sheets duplicados foram o motivo de o Escape fechar uma e não a outra, e de o
 * foco voltar para o lugar errado em metade dos casos.
 *
 * O que ela garante, e que é o mínimo para não prender ninguém dentro:
 *   - foco vai para o TÍTULO ao abrir (não para o primeiro campo: quem usa
 *     leitor de tela precisa ouvir onde chegou antes de ouvir o que preencher);
 *   - Tab circula dentro da camada;
 *   - Escape fecha;
 *   - o foco volta para quem abriu;
 *   - a página atrás não rola.
 */
export function Sheet({
  title,
  subtitle,
  onClose,
  children,
  footer,
  wide,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const layerRef = useRef<HTMLDivElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const closeRef = useRef(onClose);
  const titleId = useId();
  const descId = useId();
  /** Deslocamento do arrasto em curso. Zero = a camada está no lugar dela. */
  const [pulled, setPulled] = useState(0);
  /**
   * Já houve arrasto nesta abertura?
   *
   * Existe para o estilo inline não ir e voltar: tirar o `animation: none`
   * quando o gesto é cancelado faria a animação de entrada tocar DE NOVO, e a
   * camada saltaria de baixo depois de o cliente só ter encostado na alça.
   */
  const [dragged, setDragged] = useState(false);
  const grab = useRef<{ pointerId: number; startY: number } | null>(null);
  /**
   * A camada está SAINDO — a coreografia de saída toca antes de o `onClose`
   * real desmontar tudo.
   *
   * Só animação, nada de mecânica: foco, `inert` e a devolução do acionador
   * continuam no cleanup do efeito, que roda no desmonte de verdade. Enquanto
   * a saída toca, `pointer-events` morre no CSS — a camada que está indo
   * embora não pode aceitar um segundo toque.
   *
   * As leis do movimento: sair é mais rápido que entrar (saída em
   * `--store-dur-standard` + `--store-ease-exit`; a entrada usa
   * `--store-dur-hero` + spring). Quem pediu movimento reduzido fecha JÁ —
   * esperar uma animação invisível seria cobrar o custo sem entregar o
   * sentido. O fechamento por ARRASTO também fecha já: o dedo acabou de levar
   * a camada até embaixo, e tocar uma segunda descida por cima do gesto seria
   * animar o que o próprio gesto já animou.
   */
  const [closing, setClosing] = useState(false);
  const exitTimer = useRef(0);

  closeRef.current = onClose;

  const requestClose = () => {
    if (closing) return;
    if (prefersReducedMotion()) {
      closeRef.current();
      return;
    }
    // A duração vem do TOKEN, lida na hora — nenhum número novo aqui. Sem
    // token legível não há espera inventada: fecha imediatamente.
    const duration = Number.parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue(
        '--store-dur-standard',
      ),
    );
    if (!Number.isFinite(duration) || duration <= 0) {
      closeRef.current();
      return;
    }
    setClosing(true);
    exitTimer.current = window.setTimeout(() => closeRef.current(), duration);
  };
  const requestCloseRef = useRef(requestClose);
  requestCloseRef.current = requestClose;

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const layer = layerRef.current;
    const inerted: Array<{ element: HTMLElement; wasInert: boolean }> = [];
    // `aria-modal` descreve a camada; `inert` impede que teclado, leitor de tela
    // e automacao ainda alcancem a pagina de tras. Como a camada vive dentro do
    // mesmo root React, isolamos os irmaos em cada nivel ate chegar ao body.
    let branch: HTMLElement | null = layer;
    while (branch?.parentElement) {
      for (const sibling of Array.from(branch.parentElement.children)) {
        if (sibling === branch || !(sibling instanceof HTMLElement)) continue;
        const wasInert = sibling.inert;
        if (!wasInert) sibling.inert = true;
        inerted.push({ element: sibling, wasInert });
      }
      if (branch.parentElement === document.body) break;
      branch = branch.parentElement;
    }
    headingRef.current?.focus({ preventScroll: true });

    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        // Pela coreografia de saída — o fechamento REAL continua sendo o
        // `onClose` do dono, chamado quando a animação acaba.
        requestCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;

      const panel = panelRef.current;
      if (!panel) return;
      const focusables = panel.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || active === headingRef.current)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    const containFocus = (event: FocusEvent) => {
      const panel = panelRef.current;
      if (panel && !panel.contains(event.target as Node)) {
        headingRef.current?.focus({ preventScroll: true });
      }
    };

    document.addEventListener('keydown', onKey, true);
    document.addEventListener('focusin', containFocus, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('focusin', containFocus, true);
      window.clearTimeout(exitTimer.current);
      document.body.style.overflow = previousOverflow;
      for (const { element, wasInert } of inerted) element.inert = wasInert;
      // Devolver o foco é o que faz o teclado continuar de onde parou em vez de
      // voltar para o topo do documento.
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  return (
    <div
      ref={layerRef}
      className={closing ? 'shop-sheet is-closing' : 'shop-sheet'}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) requestClose();
      }}
    >
      <div
        ref={panelRef}
        className={wide ? 'shop-sheet__panel is-wide' : 'shop-sheet__panel'}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={subtitle ? descId : undefined}
        style={
          // Durante a saída o inline `animation: none` do arrasto SOLTA a
          // animação: `is-closing` troca o nome dos keyframes, então soltar
          // aqui toca a descida — nunca a entrada de novo.
          dragged && !closing
            ? { transform: `translateY(${pulled}px)`, animation: 'none' }
            : undefined
        }
      >
        {/*
          A alça agora arrasta. Continua `aria-hidden` porque é um gesto
          REDUNDANTE: Escape, o X e o toque no fundo já fecham, e anunciar um
          quarto caminho equivalente a quem usa leitor de tela só aumenta o
          ruído. O que ela não podia continuar sendo é um desenho inerte.
        */}
        <div
          className="shop-sheet__grab"
          aria-hidden="true"
          onPointerDown={(event) => {
            grab.current = { pointerId: event.pointerId, startY: event.clientY };
            setDragged(true);
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            const start = grab.current;
            if (!start || start.pointerId !== event.pointerId) return;
            // Só para BAIXO: puxar para cima não tem para onde ir, e deixar a
            // camada subir descolaria ela do rodapé da tela.
            setPulled(Math.max(0, event.clientY - start.startY));
          }}
          onPointerUp={(event) => {
            const start = grab.current;
            grab.current = null;
            if (!start || start.pointerId !== event.pointerId) return;
            if (event.clientY - start.startY >= CLOSE_AFTER_PX) onClose();
            // Voltar ao lugar quando o gesto não chegou ao limiar: sem isto a
            // camada ficaria pendurada no meio do caminho.
            else setPulled(0);
          }}
          onPointerCancel={() => {
            grab.current = null;
            setPulled(0);
          }}
        />
        <header className="shop-sheet__head">
          <div>
            <h2 id={titleId} ref={headingRef} tabIndex={-1}>
              {title}
            </h2>
            {subtitle ? (
              <p id={descId} className="shop-sheet__sub">
                {subtitle}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            className="shop-sheet__close"
            onClick={requestClose}
            aria-label={t.item.close}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M7.2 7.2l9.6 9.6M16.8 7.2l-9.6 9.6" />
            </svg>
          </button>
        </header>

        <div className="shop-sheet__body">{children}</div>

        {footer ? <footer className="shop-sheet__foot">{footer}</footer> : null}
      </div>
    </div>
  );
}
