import { useMemo, useState } from "react";
import { ChevronDown, RefreshCw, TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Category, Product } from "../../../../../lib/api";
import { MAIN_STORE_ID } from "../../../../../lib/brand-lens";
import { Button } from "../../../../../ui/components/Button";
import { joinList } from "../../../model/texto";
import { useCasa } from "../../casa-contexto";
import { nomeCurto } from "../../coluna/alcance";
import { ItemDoPainel, PainelPreso } from "../../pecas/PainelPreso";
import { categoriasEmOrdem } from "./ordem";

/*
 * A FAIXA "SEM CATEGORIA" (conceito 4.6), so quando existe produto no
 * cardapio sem categoria. Numa marca, ele nao aparece na loja dela (o produto
 * so entra numa marca pela categoria): aviso, com o triangulo, porque impede
 * vender. Na loja principal (e em "Todas as marcas") ele vai para "Outros",
 * no fim da loja: vende, entao e nota e nao aviso (nada de ambar no que nao
 * trava). "Mover os 3 para..." abre o painel com as categorias da lente e
 * move pelo lote da casa (`bulk.runMany("category")`, com o Desfazer); a
 * frase do resultado sai do que o servidor aceitou, e a recusa fica na faixa
 * com "Tentar de novo".
 * Comentario sem acento (catraca de i18n).
 */

type Resultado = { tom: "ok" | "erro"; texto: string; tentar: (() => void) | null } | null;

export function SemCategoria() {
  const { t, i18n } = useTranslation();
  const { data, pode, bulk } = useCasa();
  const [ancora, setAncora] = useState<HTMLElement | null>(null);
  const [resultado, setResultado] = useState<Resultado>(null);
  const [movendo, setMovendo] = useState(false);
  const marca = data.lens.activeBrandId && data.lens.activeBrandId !== MAIN_STORE_ID ? data.lens.activeBrand : null;
  /* Os do cardapio sem categoria: na marca, todos os da filial (a marca os perde); fora dela, os da lente. */
  const soltos = useMemo<Product[]>(
    () => (marca ? data.allProducts : data.products).filter((produto) => produto.isActive && !produto.categoryId),
    [marca, data.allProducts, data.products],
  );
  const categorias = useMemo(() => categoriasEmOrdem(data.categories), [data.categories]);
  if (!soltos.length && !resultado) return null;

  const mover = async (categoria: Category, produtos: readonly Product[]) => {
    setAncora(null);
    if (movendo || !produtos.length) return;
    setMovendo(true);
    try {
      const saida = await bulk.runMany("category", produtos, () => categoria.id, categoria.name);
      if (!saida) return;
      const falhos = new Set(saida.keepIds);
      const feitos = produtos.filter((produto) => !falhos.has(produto.id)).length;
      if (!falhos.size) {
        setResultado({ tom: "ok", texto: t("cardapio.casa.categorias.semCategoria.moveu", { count: feitos, categoria: nomeCurto(categoria.name) }), tentar: null });
        return;
      }
      /* O motivo e a frase DESTE lote (a linha "bad" do gancho), com os nomes de quem nao foi. */
      const razao = saida.lines.find((linha) => linha.tone === "bad")?.params?.reason;
      const restantes = produtos.filter((produto) => falhos.has(produto.id));
      const motivo = `${joinList(i18n.language, restantes.map((produto) => produto.name))}: ${typeof razao === "string" ? razao : ""}`;
      setResultado({
        tom: "erro",
        texto: feitos
          ? t("cardapio.casa.categorias.aberta.loteParcial", { count: feitos, total: produtos.length, motivo })
          : t("cardapio.casa.categorias.aberta.loteFalhou", { motivo }),
        tentar: () => void mover(categoria, restantes),
      });
    } finally {
      setMovendo(false);
    }
  };

  /* O aviso e so enquanto ha quem a marca perde; o resultado sozinho e nota. */
  const naMarca = marca !== null && soltos.length > 0;
  const frase = marca
    ? t("cardapio.casa.categorias.semCategoria.naMarca", { count: soltos.length, loja: marca?.name ?? "" })
    : t("cardapio.casa.categorias.semCategoria.naPrincipal", { count: soltos.length });

  return (
    <div className={naMarca ? "cdk-note cdk-note--warn cda-cat-solta" : "cdk-note cda-cat-solta"}>
      {naMarca ? (
        <span className="cdk-note__icon">
          <TriangleAlert size={16} aria-hidden="true" />
        </span>
      ) : null}
      <div className="cdk-note__text cda-cat-solta__texto">
        {soltos.length ? <p>{frase}</p> : null}
        {resultado ? (
          <p className={`cda-cat-solta__resultado cda-cat-solta__resultado--${resultado.tom}`} role={resultado.tom === "erro" ? "alert" : "status"}>
            {resultado.texto}
            {resultado.tentar ? (
              <button type="button" className="cda-cat-tentar" onClick={resultado.tentar}>
                <RefreshCw size={16} aria-hidden="true" />
                {t("cardapio.casa.categorias.linha.tentar")}
              </button>
            ) : null}
          </p>
        ) : null}
      </div>
      {pode.editar && soltos.length && categorias.length ? (
        <span className="cda-cat-solta__acao">
          <Button
            variant="secondary"
            iconRight={<ChevronDown size={16} aria-hidden="true" />}
            aria-haspopup="menu"
            aria-expanded={ancora !== null}
            state={movendo ? "loading" : "idle"}
            onClick={(evento) => setAncora(ancora ? null : evento.currentTarget)}
          >
            {t("cardapio.casa.categorias.semCategoria.mover", { count: soltos.length })}
          </Button>
          <PainelPreso ancora={ancora} aberto={ancora !== null} aoFechar={() => setAncora(null)} rotulo={t("cardapio.casa.categorias.semCategoria.paraQual")}>
            {categorias.map((categoria) => (
              <ItemDoPainel key={categoria.id} escolhido={false} aoEscolher={() => void mover(categoria, soltos)}>
                {categoria.isActive ? categoria.name : t("cardapio.casa.categorias.semCategoria.desligada", { nome: categoria.name })}
              </ItemDoPainel>
            ))}
          </PainelPreso>
        </span>
      ) : null}
    </div>
  );
}
