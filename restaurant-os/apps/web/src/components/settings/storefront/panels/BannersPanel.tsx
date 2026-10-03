import { StorefrontCampaignsBlock } from "../../StorefrontCampaignsBlock";
import { useStorefrontEngine } from "../engine-context";

/*
 * Cardapio na loja › Banners (V1): a lista na ordem do carrossel e o editor
 * em quatro abas (Conteudo · Imagem e arte · Ao tocar · Quando) com "Salvar
 * banner" no rodape. O bloco e o dono das rotas e do rodape; o rascunho chega
 * a previa pelo motor (`onCampaignPreview`).
 */
export function BannersPanel() {
  const engine = useStorefrontEngine();
  return (
    <div className="sfx-pbody">
      <StorefrontCampaignsBlock
        token={engine.token}
        canManage={engine.canManage}
        canViewCatalog={engine.canViewCatalog}
        storageConfigured={engine.data.imageStorageActive}
        homeVariant={engine.view.homeVariant}
        onPreview={engine.onCampaignPreview}
      />
    </div>
  );
}
