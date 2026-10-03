import { CouponsBlock } from "../../CouponsBlock";
import { useStorefrontEngine } from "../engine-context";

/*
 * Clientes e promocoes › Cupons (K1). O bloco e o dono das cinco rotas de
 * cupom e da gaveta inteira: abas Cupons/Uso, o editor em quatro abas
 * (Desconto · Quem pode usar · Na vitrine · Quando) com "Salvar cupom" e
 * "Descartar" no rodape, filtros em pilulas, paginacao por registro e o uso
 * com as recusas reais por motivo (contrato c4). Este painel so o liga ao
 * motor (sessao e permissao).
 */
export function CuponsPanel() {
  const engine = useStorefrontEngine();
  return (
    <div className="sfx-pbody sfk-pbody">
      <CouponsBlock token={engine.token} canManage={engine.canManage} />
    </div>
  );
}
