import { StorefrontTrackingBlock } from "../../StorefrontTrackingBlock";
import { useStorefrontEngine } from "../engine-context";
import { PanelTab } from "../panel-kit";

/*
 * Pedidos e entrega › Acompanhamento do pedido (D13-D16): o que a tela do
 * pedido mostra (itens, entregador) e o mapa do entregador com o teto mensal
 * de consultas.
 */
export function AcompanhamentoPanel() {
  const engine = useStorefrontEngine();
  return (
    <div className="sfx-pbody">
      <PanelTab tab="mostrar">
        <StorefrontTrackingBlock {...engine.blockProps} part="show" />
      </PanelTab>
      <PanelTab tab="mapa">
        <StorefrontTrackingBlock {...engine.blockProps} part="map" />
      </PanelTab>
    </div>
  );
}
