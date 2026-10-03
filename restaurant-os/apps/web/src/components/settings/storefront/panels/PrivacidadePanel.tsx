import { useTranslation } from "react-i18next";
import { StorefrontAccountsBlock } from "../../StorefrontAccountsBlock";
import { useStorefrontEngine } from "../engine-context";
import { usePanelChrome } from "../panel-chrome";

/*
 * Clientes e promocoes › Privacidade (LGPD) (K13, captura 51): atender o
 * titular dos dados — buscar a conta pelo telefone exato, exportar, apagar,
 * encerrar sessoes — e "Redefinir acesso" (contrato c1), o link de uso unico
 * que a equipe entrega pelo WhatsApp. Exige `customer.manage`.
 */
export function PrivacidadePanel() {
  const { t } = useTranslation();
  const engine = useStorefrontEngine();
  usePanelChrome({
    footer: {
      mode: "list",
      hint: t("storefrontV5.panels.privacidade.listHint"),
    },
  });
  return (
    <div className="sfx-pbody sfk-pbody">
      <StorefrontAccountsBlock
        token={engine.token}
        canManage={engine.canManageCustomers}
        storeName={engine.storeName}
      />
    </div>
  );
}
