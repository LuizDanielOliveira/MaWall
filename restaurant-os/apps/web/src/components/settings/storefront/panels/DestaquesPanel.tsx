import { StorefrontVitrineBlock } from "../../StorefrontVitrineBlock";
import { useStorefrontEngine } from "../engine-context";
import { PanelTab } from "../panel-kit";

/*
 * Cardapio na loja › Destaques (V3-V5): a categoria que vem primeiro (com a
 * foto real de um produto dela), o "Peca tambem" da sacola (a loja mostra ate
 * 4 por vez) e quantos dias dura o selo "Novo".
 */
export function DestaquesPanel() {
  const engine = useStorefrontEngine();
  const vitrine = {
    ...engine.blockProps,
    token: engine.token,
    canViewCatalog: engine.canViewCatalog,
    branchId: engine.branchId,
  };
  return (
    <div className="sfx-pbody">
      <PanelTab tab="categoria">
        <StorefrontVitrineBlock {...vitrine} part="featured" />
      </PanelTab>
      <PanelTab tab="peca">
        <StorefrontVitrineBlock {...vitrine} part="upsell" />
      </PanelTab>
      <PanelTab tab="novo">
        <StorefrontVitrineBlock {...vitrine} part="newBadge" />
      </PanelTab>
    </div>
  );
}
