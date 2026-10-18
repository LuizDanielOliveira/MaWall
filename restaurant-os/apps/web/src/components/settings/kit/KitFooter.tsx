import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Info, LoaderCircle, RefreshCw, X } from "lucide-react";
import { formatTime } from "../../../ui/formatters";
import { useKitShell, type KitChrome } from "./kit-context";
import { kitSaveModel } from "./kit-types";

/*
 * O RODAPE DA GAVETA (o `PanelFooter` da Loja publica, sem a jornada dela):
 * o modelo de gravacao dito em voz alta e a pergunta de descarte no lugar.
 *
 *  - simples: "Cada escolha salva sozinha, na hora." + Concluir;
 *  - lista: a frase do painel + Concluir;
 *  - rascunho: "Salvar <objeto>" apagado com "Nada mudou ainda", aceso com
 *    "Nao salvo" e "Descartar"; erro vira "Tentar de novo" com o motivo;
 *  - descarte: "Descartar as alteracoes que nao foram salvas?" com
 *    "Continuar editando" (com o foco) e "Descartar". Nunca um modal.
 */
export function KitFooter({
  inline = false,
  panel,
  tab,
  chrome,
  pending,
  onKeepEditing,
  onConfirmDiscard,
  readChrome,
}: {
  inline?: boolean;
  panel: string;
  tab: string | null;
  chrome: KitChrome | undefined;
  pending: boolean;
  onKeepEditing: () => void;
  onConfirmDiscard: () => void;
  /** As funcoes do painel, lidas no clique (nunca uma copia velha). */
  readChrome: () => KitChrome | undefined;
}) {
  const { t } = useTranslation();
  const shell = useKitShell();
  const keep = useRef<HTMLButtonElement>(null);
  const discard = useRef<HTMLButtonElement>(null);
  const [discardAsked, setDiscardAsked] = useState(false);
  useEffect(() => {
    if (pending || discardAsked) keep.current?.focus();
  }, [pending, discardAsked]);
  useEffect(() => setDiscardAsked(false), [panel, tab]);

  const footer =
    chrome?.footer ??
    (kitSaveModel(shell.def, panel, tab) === "list"
      ? ({ mode: "list", hint: t("settings.kit.footer.listHint") } as const)
      : ({ mode: "simple" } as const));
  const extra = chrome?.extra ?? null;

  if (pending || discardAsked) {
    return (
      <footer
        className="skit-foot skit-foot--discard"
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          keep.current?.click();
        }}
      >
        <p className="skit-foot__hint skit-foot__hint--warn" role="alert">
          <Info size={16} aria-hidden="true" />
          {t("settings.kit.footer.discardAsk")}
        </p>
        <div className="skit-foot__actions">
          <button
            ref={keep}
            type="button"
            className="skit-btn"
            onClick={() => {
              if (pending) onKeepEditing();
              else {
                setDiscardAsked(false);
                window.requestAnimationFrame(() => discard.current?.focus());
              }
            }}
          >
            {t("settings.kit.footer.keepEditing")}
          </button>
          <button
            type="button"
            className="skit-btn skit-btn--danger"
            onClick={() => {
              if (pending) onConfirmDiscard();
              else {
                const current = readChrome()?.footer;
                if (current?.mode === "draft" && !current.saving)
                  current.onDiscard();
                else if (readChrome()?.extra?.confirmDiscard)
                  readChrome()?.extra?.onClick();
                setDiscardAsked(false);
              }
            }}
          >
            {t("settings.kit.footer.discardConfirm")}
          </button>
        </div>
      </footer>
    );
  }

  const extraButton = extra ? (
    <button
      type="button"
      className="skit-btn skit-btn--ghost"
      disabled={extra.disabled}
      onClick={() => {
        if (readChrome()?.extra?.confirmDiscard) setDiscardAsked(true);
        else readChrome()?.extra?.onClick();
      }}
    >
      {extra.label}
    </button>
  ) : null;

  if (footer.mode === "draft") {
    const saving = Boolean(footer.saving);
    const failed = Boolean(footer.error);
    const message = saving ? (
      <>
        <LoaderCircle
          className="skit-spin ds-btn-spinner"
          size={16}
          aria-hidden="true"
        />
        {t("settings.kit.footer.saving")}
      </>
    ) : failed ? (
      <span className="skit-foot__error">
        <X size={16} aria-hidden="true" />
        {footer.error}
      </span>
    ) : footer.dirty ? (
      <>
        <span className="skit-st skit-st--dirty">
          {t("settings.kit.footer.dirty")}
        </span>
        <span>{t("settings.kit.footer.dirtyHint")}</span>
      </>
    ) : footer.savedAt ? (
      <span className="skit-st skit-st--saved">
        <Check size={14} aria-hidden="true" />
        {t("settings.kit.footer.savedAt", {
          time: formatTime(new Date(footer.savedAt)),
        })}
      </span>
    ) : (
      <span>{t("settings.kit.footer.draftIdle")}</span>
    );
    return (
      <footer className="skit-foot">
        <p className="skit-foot__hint" role="status">
          {message}
        </p>
        <div className="skit-foot__actions">
          {extraButton}
          {footer.dirty && !saving ? (
            <button
              ref={discard}
              type="button"
              className="skit-btn skit-btn--ghost"
              onClick={() => setDiscardAsked(true)}
            >
              {t("settings.kit.footer.discard")}
            </button>
          ) : null}
          <button
            type="button"
            className="skit-btn skit-btn--primary"
            disabled={!footer.dirty || saving || footer.canSave === false}
            onClick={() => {
              const current = readChrome()?.footer;
              if (current?.mode === "draft") current.onSave();
            }}
          >
            {failed ? (
              <>
                <RefreshCw size={16} aria-hidden="true" />
                {t("settings.kit.footer.retry")}
              </>
            ) : (
              footer.label
            )}
          </button>
        </div>
      </footer>
    );
  }

  if (inline && !extraButton) return null;

  return (
    <footer className="skit-foot">
      <p className="skit-foot__hint">
        {footer.mode === "list" ? (
          <Info size={16} aria-hidden="true" />
        ) : (
          <Check size={16} aria-hidden="true" />
        )}
        <span>
          {footer.mode === "list"
            ? footer.hint
            : (footer.hint ?? t("settings.kit.footer.simple"))}
        </span>
      </p>
      <div className="skit-foot__actions">
        {extraButton}
        {!inline && (
          <button
            type="button"
            className="skit-btn"
            onClick={() => shell.closePanel()}
          >
            {t("settings.kit.footer.done")}
          </button>
        )}
      </div>
    </footer>
  );
}
