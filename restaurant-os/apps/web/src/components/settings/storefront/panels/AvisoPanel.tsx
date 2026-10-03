import { StorefrontVitrineBlock } from "../../StorefrontVitrineBlock";
import { useStorefrontEngine } from "../engine-context";

/*
 * Aparencia › Aviso do dia (A13): o MESMO campo da faixa do Inicio. Com a
 * loja fechada ou pausada o aviso cede o lugar ao de loja fechada.
 */
export function AvisoPanel() {
  const engine = useStorefrontEngine();
  return (
    <div className="sfx-pbody">
      <StorefrontVitrineBlock
        {...engine.blockProps}
        token={engine.token}
        canViewCatalog={engine.canViewCatalog}
        branchId={engine.branchId}
        part="notice"
      />
    </div>
  );
}
