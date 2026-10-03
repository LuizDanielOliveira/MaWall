import { StorefrontCampaignsBlock } from "../../StorefrontCampaignsBlock";
import { useStorefrontEngine } from "../engine-context";

/*
 * Cardapio na loja › Stories (V2): ate 8 circulos, o primeiro da lista
 * aparece primeiro. O mesmo bloco dos banners, no modo story (rotulo, foto
 * quadrada ou arte, leva a um produto ou categoria).
 */
export function StoriesPanel() {
  const engine = useStorefrontEngine();
  return (
    <div className="sfx-pbody">
      <StorefrontCampaignsBlock
        token={engine.token}
        canManage={engine.canManage}
        canViewCatalog={engine.canViewCatalog}
        storageConfigured={engine.data.imageStorageActive}
        story
        onPreview={engine.onCampaignPreview}
      />
    </div>
  );
}
