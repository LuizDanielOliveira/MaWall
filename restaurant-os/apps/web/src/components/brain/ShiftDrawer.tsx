import { useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useDialogLifecycle } from "../../ui/dialog-lifecycle";

/**
 * GAVETA, no lugar do modal.
 *
 * A tela antiga abria "Resumo do dia", "Conselho" e "Autonomia" em caixas
 * modais no meio do ecra. Modal serve para confirmar uma acao ou impedir uma
 * irreversivel — nao para LER. Quando o conteudo e longo (um resumo do turno,
 * uma configuracao com oito campos), a caixa no meio rouba o contexto que a
 * pessoa estava usando para entender aquilo e, em 1366x768, ainda rola por
 * dentro com o fundo travado.
 *
 * A gaveta entra pela direita, mantem o painel visivel ao lado e usa o mesmo
 * ciclo de acessibilidade dos dialogos do Design System (Esc fecha, foco preso
 * dentro, foco devolvido ao gatilho na saida). Em telas estreitas ela ocupa a
 * largura toda: fingir duas colunas onde nao cabem produz duas colunas ruins.
 */
export function ShiftDrawer({
  title,
  subtitle,
  icon,
  width = "md",
  onClose,
  footer,
  children,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  icon?: ReactNode;
  /** `lg` para conteudo com tabela ou grafico; `md` para leitura. */
  width?: "md" | "lg";
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const panelRef = useRef<HTMLDivElement | null>(null);
  useDialogLifecycle(panelRef, onClose);

  return createPortal(
    <div
      className="cmd-drawer-scrim"
      data-ui-version="2"
      data-ui-scope="portal"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        className={`cmd-drawer is-${width}`}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === "string" ? title : undefined}
        tabIndex={-1}
      >
        <header className="cmd-drawer-head">
          {icon && <span className="cmd-drawer-icon">{icon}</span>}
          <div className="cmd-drawer-titles">
            <strong>{title}</strong>
            {subtitle && <span>{subtitle}</span>}
          </div>
          <button
            type="button"
            className="cmd-drawer-close"
            onClick={onClose}
            aria-label={t("shift.drawer.close")}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </header>
        <div className="cmd-drawer-body">{children}</div>
        {footer && <footer className="cmd-drawer-foot">{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}
