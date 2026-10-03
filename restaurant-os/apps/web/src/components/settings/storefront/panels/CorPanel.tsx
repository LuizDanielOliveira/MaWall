import { StorefrontIdentityBlock } from "../../StorefrontIdentityBlock";
import { useStorefrontEngine } from "../engine-context";
import { PanelTab } from "../panel-kit";

/*
 * Aparencia › Cor e tema (A10, A11). O tema grava; a cor e a da filial
 * (Personalizacao, outra rota e outra permissao) — aqui ela e mostrada com o
 * contraste medido e pode ser EXPERIMENTADA so na previa, sem gravar.
 */
export function CorPanel() {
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
      <PanelTab tab="tema">
        <StorefrontIdentityBlock {...identity} part="theme" />
      </PanelTab>
      <PanelTab tab="cor">
        <StorefrontIdentityBlock {...identity} part="accent" />
      </PanelTab>
    </div>
  );
}
