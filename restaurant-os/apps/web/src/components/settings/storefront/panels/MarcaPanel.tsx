import { StorefrontIdentityBlock } from "../../StorefrontIdentityBlock";
import { useStorefrontEngine } from "../engine-context";
import { PanelTab } from "../panel-kit";

/*
 * Aparencia › Marca (A1-A6): Fotos (logo com a guia do circulo, capa com o
 * ponto focal gravado — contrato c3 — e como o link aparece no WhatsApp) e
 * Nomes (nome da filial so leitura, rede, nome curto e frase). Cada campo
 * salva sozinho ao sair; o rodape diz isso.
 */
export function MarcaPanel() {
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
      <PanelTab tab="fotos">
        <StorefrontIdentityBlock {...identity} part="photos" />
      </PanelTab>
      <PanelTab tab="nomes">
        <StorefrontIdentityBlock {...identity} part="names" />
      </PanelTab>
    </div>
  );
}
