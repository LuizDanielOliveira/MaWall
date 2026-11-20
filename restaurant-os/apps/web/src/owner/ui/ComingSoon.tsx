/**
 * A tela "chega na proxima etapa" de uma aba que ainda nao foi construida, com
 * o aviso de instalar no celular (so quando o app nao foi aberto pelo icone).
 *
 *   export function MenuTab() { return <ComingSoon tab="cardapio" />; }
 *
 * Cada onda troca o PROPRIO arquivo de aba e deixa de usar isto.
 */
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { OwnerTab } from "../../lib/owner-app-access";
import { OwnerIcon } from "./Icon";

/** Ja instalado (aberto pelo icone) nao precisa aprender a instalar. */
function isStandalone() {
  if (typeof window === "undefined") return false;
  const iosStandalone =
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
  return iosStandalone || window.matchMedia("(display-mode: standalone)").matches;
}

export function ComingSoon({ tab }: { tab: OwnerTab }) {
  const { t } = useTranslation();
  const [standalone] = useState(isStandalone);
  return (
    <>
      <section className="ow-card ow-soon" aria-labelledby="ow-soon-title">
        <span className="ow-soon__icon">
          <OwnerIcon name={tab} />
        </span>
        <div>
          <h1 id="ow-soon-title">{t(`owner.tabs.${tab}`)}</h1>
          <p>{t(`owner.soon.${tab}`)}</p>
          <span className="ow-chip">{t("owner.soon.badge")}</span>
        </div>
      </section>
      {standalone ? null : (
        <section className="ow-card ow-install" aria-labelledby="ow-install-title">
          <h2 id="ow-install-title">{t("owner.install.title")}</h2>
          <p>{t("owner.install.ios")}</p>
          <p>{t("owner.install.android")}</p>
        </section>
      )}
    </>
  );
}
