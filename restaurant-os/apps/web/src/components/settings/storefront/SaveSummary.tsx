import { useTranslation } from "react-i18next";
import { Check, CircleAlert, LoaderCircle, PenLine } from "lucide-react";
import { formatTime } from "../../../ui/formatters";
import { useStorefrontEngine } from "./engine-context";
import { useStorefrontShell } from "./shell-context";

/*
 * O RESUMO DE GRAVACAO (S14), sempre visivel no cartao da loja do trilho.
 *
 * Ele substitui o aviso flutuante "Configuracao salva" que o motor disparava a
 * cada campo: o estado de cada campo ja aparece ao lado do proprio campo, e o
 * resumo diz o estado da aba INTEIRA num lugar fixo — "Tudo salvo · 19:41",
 * "Salvando...", "Nao foi salvo · confira", "Alteracao nao salva" ou
 * "Atualizando seu acesso...". E o unico `role="status"` da casca, para o
 * leitor de tela nao ouvir a mesma gravacao duas vezes.
 */
export function SaveSummary() {
  const { t } = useTranslation();
  const engine = useStorefrontEngine();
  const shell = useStorefrontShell();
  const state =
    engine.saveStatus === "session"
      ? "session"
      : engine.saveStatus === "error"
        ? "error"
        : engine.saveStatus === "saving"
          ? "saving"
          : engine.saveStatus === "draft" || shell.compositeDraft
            ? "draft"
            : "saved";
  const tone =
    state === "error"
      ? "bad"
      : state === "draft"
        ? "warn"
        : state === "saved"
          ? "ok"
          : "busy";
  const text =
    state === "saved" && engine.lastSavedAt
      ? t("storefrontV5.shell.save.savedAt", {
          time: formatTime(new Date(engine.lastSavedAt)),
        })
      : t(`storefrontV5.shell.save.${state}`);
  return (
    <p
      className={`sfx-savesum sfx-savesum--${tone}`}
      role="status"
      title={state === "error" && engine.failure ? engine.failure : undefined}
    >
      {tone === "busy" ? (
        <LoaderCircle className="sfx-spin" size={15} aria-hidden="true" />
      ) : tone === "bad" ? (
        <CircleAlert size={15} aria-hidden="true" />
      ) : tone === "warn" ? (
        <PenLine size={15} aria-hidden="true" />
      ) : (
        <Check size={15} aria-hidden="true" />
      )}
      <span>{text}</span>
    </p>
  );
}
