import { StorefrontScheduleBlock } from "../../StorefrontScheduleBlock";
import { useStorefrontEngine } from "../engine-context";

/*
 * Avancado › Pedidos agendados (X11): desligado DE PROPOSITO e guardado aqui
 * (decisao do dono, SPEC §12.2) — nada foi apagado. Os campos ficam travados
 * ate ligar, porque mexer neles desligado nao muda nada na loja.
 */
export function AgendadosPanel() {
  const engine = useStorefrontEngine();
  return (
    <div className="sfx-pbody">
      <StorefrontScheduleBlock
        {...engine.blockProps}
        token={engine.token}
        onFreeDeliverySaved={engine.invalidate}
        part="scheduling"
      />
    </div>
  );
}
