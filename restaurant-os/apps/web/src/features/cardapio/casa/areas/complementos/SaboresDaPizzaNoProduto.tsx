import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ModifierGroup, Product } from "../../../../../lib/api";
import { fold } from "../../../../novo-pedido/model/board-layout";
import { useCasa } from "../../casa-contexto";
import { nomeCurto } from "../../coluna/alcance";
import { BuscaDoDestino } from "../../pecas/BuscaDoDestino";
import { IrPara } from "../../pecas/IrPara";
import { LinhaDaOpcao } from "./LinhaDaOpcao";
import { NovaOpcao } from "./NovaOpcao";
import "./complementos.css";

/*
 * OS SABORES DA PIZZA, de dentro dela (conceito 5.2 e 6.2): a lista de
 * sabores do produto e um grupo e abre no lugar como os outros. Em cima,
 * "Sabores - Tradicional Grande - 75 sabores - 73 a venda" e a busca de 44;
 * depois TODOS os sabores na rolagem da coluna (sem corte em 6), cada um na
 * linha da opcao (foto, nome, preco, chave); "+ Novo sabor nesta lista" e, no
 * pe, "Ver todas as listas na grade de Sabores".
 * Comentario sem acento (catraca de i18n).
 */

/** "Tradicional Grande": o nome curto da pizza sem a palavra "Pizza" do comeco. */
function nomeDaPizza(nome: string): string {
  const curto = nomeCurto(nome);
  const palavras = curto.split(" ");
  return palavras.length > 1 && fold(palavras[0]) === "pizza" ? palavras.slice(1).join(" ") : curto;
}

export type SaboresDaPizzaNoProdutoProps = {
  grupo: ModifierGroup;
  produto: Pick<Product, "id" | "name">;
  gruposDaLoja: readonly ModifierGroup[];
};

export function SaboresDaPizzaNoProduto({ grupo, produto, gruposDaLoja }: SaboresDaPizzaNoProdutoProps) {
  const { t } = useTranslation();
  const { pode, ir } = useCasa();
  const [busca, setBusca] = useState("");
  const [aberta, setAberta] = useState<string | null>(null);
  const termo = fold(busca).trim();
  const sabores = useMemo(
    () =>
      [...grupo.modifiers]
        .map((opcao, indice) => ({ opcao, indice }))
        .sort((a, b) => a.opcao.sortOrder - b.opcao.sortOrder || a.indice - b.indice)
        .map(({ opcao }) => opcao),
    [grupo.modifiers],
  );
  const achados = termo ? sabores.filter((opcao) => fold(opcao.name).includes(termo) || fold(opcao.description ?? "").includes(termo)) : sabores;
  const aVenda = sabores.filter((opcao) => opcao.isActive).length;

  return (
    <div className="cda-com-sabores" data-inv="N.sabores-no-produto">
      <p className="cda-com-sabores__titulo">
        {t("cardapio.casa.complementos.bloco.sabores", {
          pizza: nomeDaPizza(produto.name),
          total: t("cardapio.casa.complementos.bloco.saboresTotal", { count: sabores.length }),
          aVenda: t("cardapio.casa.complementos.bloco.saboresAVenda", { count: aVenda }),
        })}
      </p>
      <div className="cda-com-sabores__busca">
        <BuscaDoDestino
          valor={busca}
          aoMudar={setBusca}
          marcador={t("cardapio.casa.complementos.bloco.buscarSabor")}
          rotulo={t("cardapio.casa.complementos.bloco.buscarSabor")}
        />
      </div>
      <div className="cda-com-sabores__lista" data-simetria="livre">
        {achados.map((opcao) => (
          <LinhaDaOpcao
            key={opcao.id}
            grupo={grupo}
            opcao={opcao}
            gruposDaLoja={gruposDaLoja}
            aberta={aberta === opcao.id}
            aoAbrir={(abrir) => setAberta(abrir ? opcao.id : null)}
          />
        ))}
        {!achados.length ? (
          <p className="cda-com-nota" role="status">
            {t("cardapio.casa.complementos.bloco.nadaAchadoSabor", { termo: busca.trim() })}
          </p>
        ) : null}
      </div>
      {pode.editar ? <NovaOpcao grupo={grupo} sabor rotulo={t("cardapio.casa.complementos.bloco.novoSabor")} /> : null}
      {/* Vindo do produto: Sabores mostra o "Voltar" a ele. */}
      <IrPara rotulo={t("cardapio.casa.complementos.bloco.verTodasAsListas")} aoIr={() => ir({ area: "sabores", lista: grupo.id }, { chegada: { doProduto: produto.id } })} />
    </div>
  );
}
