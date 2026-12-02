import { ATALHOS_PARA_FORA, enderecoDoAtalho, type AtalhoId } from "../casa-fora";
import "./pecas.css";

/*
 * O ATALHO PARA OUTRA TELA (conceito 4.0, o "ir" com a seta diagonal no
 * texto): 13/750 na cor forte da marca (um dos seis usos do dourado), com 44
 * de alvo, para a tela que mora fora do Cardapio. O destino sai da tabela
 * `casa-fora.ts`; `data-inv-fora` liga o atalho ao inventario e ao teste de
 * rota.
 * Comentario sem acento (catraca de i18n).
 */

export type LinkParaForaProps = {
  id: AtalhoId;
  /** O texto do link, ja traduzido e com a seta. */
  rotulo: string;
  /** A conexao aberta, para a aba certa de Integracoes. */
  conexao?: string | null;
  /** O id do inventario que o atalho cumpre (padrao: o id do atalho). */
  inv?: string;
};

export function LinkParaFora({ id, rotulo, conexao = null, inv }: LinkParaForaProps) {
  return (
    <a className="cdk-out" href={enderecoDoAtalho(ATALHOS_PARA_FORA[id], conexao)} data-inv-fora={inv ?? id}>
      {rotulo}
    </a>
  );
}
