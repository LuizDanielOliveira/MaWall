import { StorefrontVitrineBlock } from "../../StorefrontVitrineBlock";
import { useStorefrontEngine } from "../engine-context";

/*
 * Aparencia › Entrada da loja (A12): Capa ou Promocoes, cada uma com a
 * miniatura do que o cliente ve. Sem banner publicado, "Promocoes" deixaria o
 * topo vazio — o aviso diz isso.
 */
export function EntradaPanel() {
  const engine = useStorefrontEngine();
  return (
    <div className="sfx-pbody">
      <StorefrontVitrineBlock
        {...engine.blockProps}
        token={engine.token}
        canViewCatalog={engine.canViewCatalog}
        branchId={engine.branchId}
        accentColor={engine.accentColor}
        bannerCount={engine.publishedState?.banners.length}
        part="entry"
      />
    </div>
  );
}
