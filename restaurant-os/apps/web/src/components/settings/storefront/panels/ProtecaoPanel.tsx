import { StorefrontDefenseBlock } from "../../StorefrontDefenseBlock";
import { useStorefrontEngine } from "../engine-context";
import { PanelTab } from "../panel-kit";

/*
 * Avancado › Protecao do link (X1-X9): o modo defensivo (um toque, freios
 * curtos, a loja continua no ar) e os oito tetos agrupados por PERGUNTA, uma
 * aba cada. Cada teto diz o que o `0` faz NELE — e o valor maximo de um pedido
 * comeca em R$ 0,01 (zero recusaria qualquer sacola).
 */
export function ProtecaoPanel() {
  const engine = useStorefrontEngine();
  const block = {
    data: engine.view,
    disabled: !engine.canManage,
    pending: engine.update.isPending,
    branchId: engine.branchId,
    states: engine.states,
    onCommit: (patch: Parameters<typeof engine.onCommit>[0]) =>
      void engine.onCommit(patch),
  };
  return (
    <div className="sfx-pbody">
      <PanelTab tab="modo">
        <StorefrontDefenseBlock {...block} part="shield" />
      </PanelTab>
      <PanelTab tab="hora">
        <StorefrontDefenseBlock {...block} part="volume" />
      </PanelTab>
      <PanelTab tab="dinheiro">
        <StorefrontDefenseBlock {...block} part="money" />
      </PanelTab>
      <PanelTab tab="pedido">
        <StorefrontDefenseBlock {...block} part="order" />
      </PanelTab>
      <PanelTab tab="mapa">
        <StorefrontDefenseBlock {...block} part="quote" />
      </PanelTab>
    </div>
  );
}
