import { AlertTriangle } from "lucide-react";
import { useTranslation } from "react-i18next";
import { CasaSegmentado } from "../../casa-campos";
import { useCasa } from "../../casa-contexto";
import { posicaoEscrita, SEM_CATEGORIA, SEM_PRACA, type FolhaDaLista } from "./filtros";

/*
 * O INDICE DE PRODUTOS (conceito 4.2): 196 de largura, rola por dentro. No
 * topo, o segmentado "Categorias | Pracas" (o modo "Disponibilidade agora" de
 * antes, a vista; o endereco ganha `?agrupar=praca`). Linhas de 44: a posicao
 * na loja em mono 12 apagado, o nome 15/650 em ate 2 linhas e a contagem do
 * cardapio inteiro em mono 12. A folha a vista leva o veu da marca e a barra
 * de 3 px, como no Novo pedido. "Sem categoria" so quando existe, com o
 * triangulo. A mesma lista mora no painel do nome da categoria quando o
 * indice sai (palco abaixo de 1124, `CabecaCompacta`).
 * Comentario sem acento (catraca de i18n).
 */

export type IndiceDeProdutosProps = {
  folhas: readonly FolhaDaLista[];
  posicoes: ReadonlyMap<string, number>;
  aVista: string | null;
  aoIr: (folha: FolhaDaLista) => void;
  /** Dentro do painel do nome da categoria (sem o rolar proprio). */
  noPainel?: boolean;
};

type ModoDoIndice = "categorias" | "pracas";

export function IndiceDeProdutos({ folhas, posicoes, aVista, aoIr, noPainel = false }: IndiceDeProdutosProps) {
  const { t } = useTranslation();
  const ctx = useCasa();
  const modo: ModoDoIndice = ctx.lugar.agrupar === "praca" ? "pracas" : "categorias";
  const rotulo = t("cardapio.casa.produtos.indice.rotulo");
  return (
    <nav className={noPainel ? "cda-pro-indice cda-pro-indice--painel" : "cda-pro-indice"} aria-label={rotulo} data-inv="G1 G2 K2 0.modos 6.disponibilidade">
      <div className="cda-pro-indice__modo">
        <CasaSegmentado<ModoDoIndice>
          rotulo={t("cardapio.casa.produtos.indice.agrupar")}
          opcoes={[
            { valor: "categorias", rotulo: t("cardapio.casa.produtos.indice.categorias") },
            { valor: "pracas", rotulo: t("cardapio.casa.produtos.indice.pracas") },
          ]}
          valor={modo}
          onEscolher={(valor) => ctx.ir({ agrupar: valor === "pracas" ? "praca" : null }, { modo: "replace" })}
        />
      </div>
      <ul className="cda-pro-indice__lista">
        {folhas.map((folha) => {
          const ativa = folha.id === aVista;
          const posicao = posicoes.get(folha.id);
          const semCasa = folha.id === SEM_CATEGORIA || folha.id === SEM_PRACA;
          const nome =
            folha.id === SEM_CATEGORIA
              ? t("cardapio.casa.produtos.categoria.sem")
              : folha.id === SEM_PRACA
                ? t("cardapio.casa.produtos.praca.sem")
                : (folha.categoria?.name ?? folha.praca?.name ?? "");
          const desligada = folha.categoria ? !folha.categoria.isActive : folha.praca ? !folha.praca.isActive : false;
          /* A linha tem a altura do nome dela (1 ou 2 linhas): nao se compara com
             as irmas ("propria"), e o que mora dentro dela continua conferido. */
          return (
            <li key={folha.id} className="cda-pro-indice__linha" data-simetria="propria">
              <button
                type="button"
                className={ativa ? "cda-pro-indice__item is-on" : "cda-pro-indice__item"}
                aria-current={ativa ? "location" : undefined}
                onClick={() => aoIr(folha)}
              >
                <span className="cda-pro-indice__pos" aria-hidden="true">
                  {folha.id === SEM_CATEGORIA ? (
                    <AlertTriangle className="cda-pro-indice__aviso" size={16} aria-hidden="true" />
                  ) : folha.tipo === "praca" ? null : posicao && !semCasa ? (
                    posicaoEscrita(posicao)
                  ) : (
                    t("cardapio.casa.produtos.folha.semPosicao")
                  )}
                </span>
                <span className="cda-pro-indice__nome">
                  {nome}
                  {desligada ? <span className="cda-pro-indice__desligada">{t("cardapio.casa.produtos.indice.desligada")}</span> : null}
                </span>
                <span className="cda-pro-indice__conta">{folha.total}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
