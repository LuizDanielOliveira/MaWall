import { CircleHelp } from "lucide-react";
import { useTranslation } from "react-i18next";

// O gatilho vive no shell, mas seus estilos moravam so no chunk lazy da
// Ajuda: ate alguem abrir a Ajuda, o botao renderizava com o estilo UA cru
// do navegador (cor dependente de plataforma — o gate de navegador pegou).
// So o RECORTE do gatilho entra aqui: `help.css` inteiro pesava em toda rota
// por causa deste import, e gaveta/centro so servem depois do clique.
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
      <CircleHelp size={18} aria-hidden="true" />
      {!compact ? <span>{t("help.open")}</span> : null}
    </button>
  );
}
