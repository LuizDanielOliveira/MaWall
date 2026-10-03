import { StorefrontIdentityBlock } from "../../StorefrontIdentityBlock";
import { useStorefrontEngine } from "../engine-context";
import { PanelTab } from "../panel-kit";

/*
 * Aparencia › Sobre e contato (A7-A9): o texto da folha de informacoes (o
 * icone ao lado do nome) e o telefone, que com menos de 8 digitos some da
 * loja — a frase avisa antes.
 */
export function SobrePanel() {
  const engine = useStorefrontEngine();
  const identity = {
    ...engine.blockProps,
    storeName: engine.storeName,
    canManageNetwork: engine.canManageNetwork,
    onMediaPreview: engine.onMediaPreview,
    accentColor: engine.accentColor,
    identity: engine.saveIdentity,
    slug: engine.data.slug,
  };
  return (
    <div className="sfx-pbody">
      <PanelTab tab="sobre">
        <StorefrontIdentityBlock {...identity} part="about" />
      </PanelTab>
      <PanelTab tab="contato">
        <StorefrontIdentityBlock {...identity} part="contact" />
      </PanelTab>
    </div>
  );
}
