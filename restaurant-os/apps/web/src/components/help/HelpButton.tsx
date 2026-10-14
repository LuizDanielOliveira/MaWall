import { ShellMotionIcon } from "../layout/ShellMotionIcon";
import { useTranslation } from "react-i18next";

// O gatilho vive no shell, mas seus estilos moravam so no chunk lazy da
// Ajuda: ate alguem abrir a Ajuda, o botao renderizava com o estilo UA cru
// do navegador (cor dependente de plataforma — o gate de navegador pegou).
// So o RECORTE do gatilho entra aqui, e nao `help.css` inteiro: este import
// arrastava gaveta e centro (9.301 bytes crus) para todo chunk que monta o
// botao, e essas duas telas so servem depois do clique.
import "./help-trigger.css";

export function HelpButton({
  onClick,
  compact = false,
  className,
}: Readonly<{
  onClick: () => void;
  compact?: boolean;
  className?: string;
}>) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      className={`help-trigger${compact ? " is-compact" : ""}${className ? ` ${className}` : ""}`}
      onClick={onClick}
      aria-label={t("help.openAria")}
      title={t("help.openAria")}
    >
      <ShellMotionIcon name="help" />
      {!compact ? <span>{t("help.open")}</span> : null}
    </button>
  );
}
