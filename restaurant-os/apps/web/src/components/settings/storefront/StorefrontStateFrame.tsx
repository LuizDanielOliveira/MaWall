import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Crumb } from "./StorefrontNav";
import "./storefront-shell.css";

/*
 * A ABA INTEIRA EM UM ESTADO (SPEC §8: "Falha de carga — aba inteira com
 * Tentar novamente"): carregando ou sem leitura. Sem configuracao nao ha
 * cartao da loja, quadro nem previa para desenhar, mas a migalha continua
 * aqui — quem abriu a aba errada, ou quer esperar em outra secao, sai por ela.
 */
export function StorefrontStateFrame({
  settingsNav,
  children,
}: {
  settingsNav?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className="sfx-shell sfx-shell--state">
      <nav className="sfx-nav" aria-label={t("storefrontV5.shell.nav.label")}>
        <Crumb settingsNav={settingsNav} />
      </nav>
      <section className="sfx-tabstate">{children}</section>
    </div>
  );
}
