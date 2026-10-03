import { StorefrontVitrineBlock } from "../../StorefrontVitrineBlock";
import { useStorefrontEngine } from "../engine-context";
import { PanelTab } from "../panel-kit";
import { useStorefrontShell } from "../shell-context";

/*
 * Cardapio na loja › Jeito de mostrar (V6-V10): produto em pagina ou painel,
 * finalizacao em uma pagina ou por etapas (com o aviso de que "Exigir conta"
 * VALENDO forca as etapas, e de quando ela nao vale — contrato c6) e o que
 * aparece na capa.
 */
export function JeitoPanel() {
  const engine = useStorefrontEngine();
  const shell = useStorefrontShell();
  const vitrine = {
    ...engine.blockProps,
    token: engine.token,
    canViewCatalog: engine.canViewCatalog,
    branchId: engine.branchId,
    accentColor: engine.accentColor,
    onOpenPanel: (panel: "contacliente" | "avaliacoes") =>
      shell.openPanel(panel),
  };
  return (
    <div className="sfx-pbody">
      <PanelTab tab="produto">
        <StorefrontVitrineBlock {...vitrine} part="product" />
      </PanelTab>
      <PanelTab tab="finalizacao">
        <StorefrontVitrineBlock {...vitrine} part="checkout" />
      </PanelTab>
      <PanelTab tab="capa">
        <StorefrontVitrineBlock
          {...vitrine}
          rating={engine.data.rating}
          part="cover"
        />
      </PanelTab>
    </div>
  );
}
