import { TriangleAlert } from "lucide-react";
import { Toggle } from "../../../../ui/components/Toggle";
import type { CasaGravacao } from "../casa-campos";
import "./pecas.css";

/*
 * A CHAVE DE VENDA (conceito 4.0 e 4.2): o `Toggle` da casa (38 x 22, na cor
 * da conta: o trilho da chave ligada e um dos seis usos do dourado) com a
 * palavra antes do trilho, numa linha de 44 e 136 de largura.
 *   Na lista, "Vendendo" fica quieto (14/650 apagado) e "Pausado" fala
 *   (14/750 no texto): o normal nao grita.
 *   Sozinha (cabeca do produto), "Vendendo" fala em verde (14/750) e
 *   "Pausado" fica 14/750 suave.
 * Bloqueada, nao tem chave: o triangulo e "Nao vende" (14/750 no aviso forte)
 * e o motivo para o leitor de tela. Gravando, nunca fica desligada: a linha
 * fica `aria-busy`. O nome acessivel e estavel ("Vender Kuat 2 litros"),
 * nunca o estado.
 * A palavra mora DENTRO do rotulo da chave (a geometria de "Loja no ar"): a
 * peca inteira, 136 x 44, aceita o toque, a palavra inclusive, e nao so o
 * trilho de 38. A palavra fica escondida do leitor de tela (o estado ja vem
 * do `aria-checked`, e o nome e o estavel).
 * Comentario sem acento (catraca de i18n).
 */

export type TextosDaChave = {
  vendendo: string;
  pausado: string;
  naoVende: string;
  /** O nome acessivel ja montado ("Vender Kuat 2 litros"). */
  vender: string;
};

export type ChaveDeVendaProps = {
  nome: string;
  ligado: boolean;
  modo: "lista" | "sozinha";
  /** O motivo de nao vender, ja traduzido; com ele, sai a chave. */
  bloqueio?: string | null;
  gravacao?: CasaGravacao | null;
  aoTrocar: (ligado: boolean) => void;
  rotulos: TextosDaChave;
};

export function ChaveDeVenda({ nome, ligado, modo, bloqueio = null, gravacao = null, aoTrocar, rotulos }: ChaveDeVendaProps) {
  if (bloqueio) {
    return (
      <span className={`cdk-sale cdk-sale--${modo} is-blocked`} data-nome={nome}>
        <TriangleAlert className="cdk-sale__aviso" size={16} aria-hidden="true" />
        <span className="cdk-sale__palavra">{rotulos.naoVende}</span>
        <span className="ros-sr-only">{bloqueio}</span>
      </span>
    );
  }
  const gravando = gravacao?.estado === "gravando";
  return (
    <span className={`cdk-sale cdk-sale--${modo}${ligado ? " is-on" : " is-off"}`} aria-busy={gravando || undefined} data-nome={nome}>
      <Toggle
        checked={ligado}
        onChange={aoTrocar}
        ariaLabel={rotulos.vender}
        ariaInvalid={gravacao?.estado === "erro"}
        label={
          <span className="cdk-sale__palavra" aria-hidden="true">
            {ligado ? rotulos.vendendo : rotulos.pausado}
          </span>
        }
      />
    </span>
  );
}
