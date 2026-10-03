import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import {
  ArrowRight,
  Check,
  CircleAlert,
  Info,
  LoaderCircle,
  RefreshCw,
  TriangleAlert,
} from "lucide-react";
import { formatTime } from "../../../ui/formatters";
import { panelSaveModel, type StorefrontPanelId } from "./areas";
import type { PanelChrome } from "./panel-chrome";
import { useStorefrontShell } from "./shell-context";
import { essentials, journeyMode } from "./signals";
import { useStorefrontEngine } from "./engine-context";
import { useSignalInputs } from "./use-signals";

/*
 * O RODAPE DA GAVETA: os dois modelos de gravacao ditos em voz alta (SPEC §1.2
 * item 9), e a pergunta de descarte no lugar.
 *
 *  - simples: "Cada campo salva sozinho quando voce sai dele." + Concluir (ou,
 *    enquanto a loja nao esta no ar, "Proximo: <o que falta>");
 *  - rascunho: "Salvar <objeto>" apagado com "Nada mudou ainda", aceso com
 *    "Nao salvo" e "Descartar"; erro vira "Tentar de novo" com o motivo;
 *  - descarte: "Descartar as alteracoes que nao foram salvas?" com
 *    "Continuar editando" (com o foco) e "Descartar". Nunca um modal.
 */
export function PanelFooter({
  panel,
  tab,
  chrome,
  pending,
  onKeepEditing,
  onConfirmDiscard,
  readChrome,
}: {
  panel: StorefrontPanelId;
  tab: string | null;
  chrome: PanelChrome | undefined;
  pending: boolean;
  onKeepEditing: () => void;
  onConfirmDiscard: () => void;
  /** As funcoes do painel, lidas no clique (nunca uma copia velha). */
  readChrome: () => PanelChrome | undefined;
}) {
  const { t } = useTranslation();
  const shell = useStorefrontShell();
  const engine = useStorefrontEngine();
  const inputs = useSignalInputs();
  const keep = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (pending) keep.current?.focus();
  }, [pending]);

  const footer =
    chrome?.footer ??
    (panelSaveModel(panel, tab) === "list"
      ? ({ mode: "list", hint: t("storefrontV5.shell.footer.listHint") } as const)
      : ({ mode: "simple" } as const));
  const extra = chrome?.extra ?? null;

  if (pending) {
    return (
      <footer className="sfx-foot sfx-foot--discard">
        <p className="sfx-foot__hint sfx-foot__hint--warn" role="alert">
          <TriangleAlert size={16} aria-hidden="true" />
          {t("storefrontV5.shell.footer.discardAsk")}
        </p>
        <div className="sfx-foot__actions">
          <button
            ref={keep}
            type="button"
            className="sfx-btn"
            onClick={onKeepEditing}
          >
            {t("storefrontV5.shell.footer.keepEditing")}
          </button>
          <button
            type="button"
            className="sfx-btn sfx-btn--danger"
            onClick={onConfirmDiscard}
          >
            {t("storefrontV5.shell.footer.discardConfirm")}
          </button>
        </div>
      </footer>
    );
  }

  const extraButton = extra ? (
    <button
      type="button"
      className="sfx-btn sfx-btn--ghost sfx-foot__extra"
      disabled={extra.disabled}
      onClick={() => readChrome()?.extra?.onClick()}
    >
      {extra.label}
    </button>
  ) : null;

  if (footer.mode === "draft") {
    const saving = Boolean(footer.saving);
    const failed = Boolean(footer.error);
    const message = saving ? (
      <>
        <LoaderCircle className="sfx-spin" size={16} aria-hidden="true" />
        {t("storefrontV5.shell.footer.saving")}
      </>
    ) : failed ? (
      <span className="sfx-foot__error">
        <CircleAlert size={16} aria-hidden="true" />
        {footer.error}
      </span>
    ) : footer.dirty ? (
      <>
        <span className="sfx-st sfx-st--dirty">
          {t("storefrontV5.shell.footer.dirty")}
        </span>
        <span>{t("storefrontV5.shell.footer.dirtyHint")}</span>
      </>
    ) : footer.savedAt ? (
      <span className="sfx-st sfx-st--saved">
        <Check size={14} aria-hidden="true" />
        {t("storefrontV5.shell.footer.savedAt", {
          time: formatTime(new Date(footer.savedAt)),
        })}
      </span>
    ) : (
      <span>{t("storefrontV5.shell.footer.draftIdle")}</span>
    );
    return (
      <footer className="sfx-foot">
        <p className="sfx-foot__hint" role="status">
          {message}
        </p>
        <div className="sfx-foot__actions">
          {extraButton}
          {footer.dirty && !saving ? (
            <button
              type="button"
              className="sfx-btn sfx-btn--ghost"
              onClick={() => {
                const current = readChrome()?.footer;
                if (current?.mode === "draft") current.onDiscard();
              }}
            >
              {t("storefrontV5.shell.footer.discard")}
            </button>
          ) : null}
          <button
            type="button"
            className="sfx-btn sfx-btn--primary"
            disabled={!footer.dirty || saving || footer.canSave === false}
            onClick={() => {
              const current = readChrome()?.footer;
              if (current?.mode === "draft") current.onSave();
            }}
          >
            {failed ? (
              <>
                <RefreshCw size={16} aria-hidden="true" />
                {t("storefrontV5.shell.footer.retry")}
              </>
            ) : (
              footer.label
            )}
          </button>
        </div>
      </footer>
    );
  }

  // Enquanto a loja nao esta no ar, o rodape leva ao proximo essencial que
  // falta (a jornada de 8 passos), em vez de so fechar.
  const next = journeyMode(engine.data)
    ? essentials(inputs).find(
        (item) => item.done === false && item.panel !== panel,
      )
    : undefined;
  return (
    <footer className="sfx-foot">
      <p className="sfx-foot__hint">
        {footer.mode === "list" ? (
          <Info size={16} aria-hidden="true" />
        ) : (
          <Check size={16} aria-hidden="true" />
        )}
        <span>
          {footer.mode === "list"
            ? footer.hint
            : t("storefrontV5.shell.footer.simple")}
        </span>
      </p>
      <div className="sfx-foot__actions">
        {extraButton}
        {next ? (
          <button
            type="button"
            className="sfx-btn sfx-btn--primary"
            onClick={() => shell.openPanel(next.panel, next.tab)}
          >
            {t("storefrontV5.shell.footer.next", {
              step: t(`storefrontV5.shell.essentials.${next.id}`),
            })}
            <ArrowRight size={16} aria-hidden="true" />
          </button>
        ) : (
          <button
            type="button"
            className="sfx-btn"
            onClick={() => shell.closePanel()}
          >
            {t("storefrontV5.shell.footer.done")}
          </button>
        )}
      </div>
    </footer>
  );
}
