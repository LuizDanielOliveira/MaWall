import { useTranslation } from "react-i18next";
import { StorefrontVitrineBlock } from "../../StorefrontVitrineBlock";
import { useStorefrontEngine } from "../engine-context";
import { usePanelChrome } from "../panel-chrome";

/*
 * Cardapio na loja › Meio a meio (V11): o guia de montagem e o atalho para o
 * Cardapio, onde os grupos de opcoes moram. Nada para salvar aqui — o rodape
 * diz isso em vez de prometer "cada campo salva sozinho".
 */
export function MeioPanel() {
  const { t } = useTranslation();
  const engine = useStorefrontEngine();
  usePanelChrome({
    footer: { mode: "list", hint: t("storefrontV5.ops.meio.footer") },
  });
  return (
    <div className="sfx-pbody">
      <StorefrontVitrineBlock
        {...engine.blockProps}
        token={engine.token}
        canViewCatalog={engine.canViewCatalog}
        branchId={engine.branchId}
        part="builder"
      />
    </div>
  );
}
