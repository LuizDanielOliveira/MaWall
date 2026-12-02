/**
 * Cardapio e Numeros nesta fatia: uma tela simples e honesta, sem imitar
 * funcao que ainda nao existe.
 */
import { memo } from "react";
import { EmptyState } from "../../ui";
import { t } from "../texts";

export const Soon = memo(function Soon({ area }: { area: "menu" | "numbers" }) {
  return (
    <div className="dn-soon">
      <EmptyState
        icon={area === "menu" ? "menu" : "chart"}
        title={t("soon.title")}
        detail={area === "menu" ? t("soon.menu") : t("soon.numbers")}
      />
    </div>
  );
});
