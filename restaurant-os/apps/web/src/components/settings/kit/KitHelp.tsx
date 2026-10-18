import { useId, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useSurfacePresence } from "../../../ui/use-surface-presence";
import "./kit-help.css";

export type KitHelpProps = {
  title: ReactNode;
  what: ReactNode;
  where: ReactNode;
  how: ReactNode;
  impact: ReactNode;
  children?: ReactNode;
};

/** Ajuda da tarefa: abre apenas por escolha da pessoa, com o mesmo controle no teclado e no toque. */
export function KitHelp({
  title,
  what,
  where,
  how,
  impact,
  children,
}: KitHelpProps) {
  const { t } = useTranslation();
  const id = useId();
  const [open, setOpen] = useState(false);
  const presence = useSurfacePresence(open);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <div
      className="skit-help"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        trigger.current?.focus();
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="skit-help__toggle"
        aria-expanded={open}
        aria-controls={`${id}-body`}
        aria-labelledby={`${id}-label ${id}-title`}
        onClick={() => setOpen((value) => !value)}
      >
        <span aria-hidden="true">?</span>
        <span id={`${id}-label`} className="sr-only">
          {t("settings.kit.help.open")}
        </span>
        <span id={`${id}-title`} className="sr-only">
          {title}
        </span>
      </button>
      <div
        id={`${id}-body`}
        className="skit-help__body"
        hidden={!presence.present}
        {...presence.props}
      >
        <div className="skit-help__clip">
          <div className="skit-help__content">
            <strong>{title}</strong>
            <dl>
              {(
                [
                  ["what", what],
                  ["where", where],
                  ["how", how],
                  ["impact", impact],
                ] as const
              ).map(([key, value]) => (
                <div key={key}>
                  <dt>{t(`settings.kit.help.${key}`)}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}
