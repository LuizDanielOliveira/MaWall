import { useEffect, useId, useRef, type ReactNode } from 'react';
import { t } from '../strings';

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
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    headingRef.current?.focus();

    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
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

    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.body.style.overflow = previousOverflow;
      // Devolver o foco é o que faz o teclado continuar de onde parou em vez de
      // voltar para o topo do documento.
      opener?.focus?.();
    };
  }, [onClose]);

  return (
    <div
      className="shop-sheet"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        className={wide ? 'shop-sheet__panel is-wide' : 'shop-sheet__panel'}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={subtitle ? descId : undefined}
      >
        <div className="shop-sheet__grab" aria-hidden="true" />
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
            onClick={onClose}
            aria-label={t.item.close}
          >
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="M6 6l8 8M14 6l-8 8" />
            </svg>
          </button>
        </header>

        <div className="shop-sheet__body">{children}</div>

        {footer ? <footer className="shop-sheet__foot">{footer}</footer> : null}
      </div>
    </div>
  );
}
