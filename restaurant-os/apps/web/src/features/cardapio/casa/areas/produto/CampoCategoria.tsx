import { useId, useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Product } from "../../../../../lib/api";
import { MAIN_STORE_ID } from "../../../../../lib/brand-lens";
import { sortCategories } from "../../../model/agrupar";
import type { Change } from "../../../model/historico";
import { CasaCampo } from "../../casa-campos";
import { useCasa } from "../../casa-contexto";
import { ItemDoPainel, PainelPreso } from "../../pecas/PainelPreso";
import { useGravacaoDoCampo, useTextosDoCampo } from "../../use-gravacao";
import { DesfazerDaEntrada } from "./pecas-do-produto";
import { useEntradaDoCampo, useErroDoCampo } from "./use-produto-aberto";

/*
 * A CATEGORIA DO PRODUTO (conceito 5.2): o campo de 44 que abre o painel
 * preso ao botao (itens `menuitemradio` de 44), com as categorias da loja da
 * lente na ordem do cardapio; a desligada aparece com "(desligada)"; "Sem
 * categoria" so fora das marcas (dentro de uma, sem categoria o produto nao
 * aparece na loja, e o campo diz isso embaixo). Escolher grava na hora.
 * O botao e o `data-campo` do produto ("produto.categoria:ID"): o "Falta:
 * categoria" leva o foco ate ele e a caixa acende o anel ambar.
 * Comentario sem acento (catraca de i18n).
 */

const CAMPOS_DA_CATEGORIA: readonly (keyof Change)[] = ["categoryId"];

export function CampoCategoria({ produto }: { produto: Product }) {
  const { t } = useTranslation();
  const { actions, data } = useCasa();
  const id = useId();
  const [aberto, setAberto] = useState(false);
  const [ancora, setAncora] = useState<HTMLButtonElement | null>(null);
  const textos = useTextosDoCampo();
  const { gravacao, gravar, tentar } = useGravacaoDoCampo(useErroDoCampo(produto.id, "category"), `produto:${produto.id}:category`);
  const desfazer = useEntradaDoCampo(produto.id, CAMPOS_DA_CATEGORIA);
  const lente = data.lens.activeBrandId;
  const naMarca = lente !== null && lente !== MAIN_STORE_ID;
  const atual = (produto.categoryId ? data.allCategories.find((item) => item.id === produto.categoryId) : null) ?? produto.category ?? null;
  /* As da lente, e a do produto quando ela mora fora da lente (outra marca). */
  const opcoes = useMemo(() => {
    const daLente = sortCategories(data.categories);
    return atual && !daLente.some((item) => item.id === atual.id) ? [...daLente, atual] : daLente;
  }, [data.categories, atual]);
  const nomeDe = (categoria: { name: string; isActive: boolean }) =>
    categoria.isActive ? categoria.name : t("cardapio.casa.produto.campo.categoriaDesligada", { nome: categoria.name });
  const escolher = (categoriaId: string | null) => {
    setAberto(false);
    if (categoriaId === (produto.categoryId ?? null)) return;
    void gravar(
      () =>
        actions.setField(produto, "category", { categoryId: categoriaId }, { key: "cardapio.casa.produto.historico.categoria", params: { name: produto.name } }),
      () => !actions.isPending(produto.id),
    );
  };
  return (
    <div className="cda-ed-campo" data-inv="1.categoria E1.categoria.desligada">
      <CasaCampo
        id={id}
        rotulo={t("cardapio.casa.produto.campo.categoria")}
        gravacao={gravacao}
        textos={textos}
        aviso={naMarca && !produto.categoryId ? t("cardapio.casa.produto.campo.categoriaNaMarca") : undefined}
        onTentar={tentar}
        aposSalvo={desfazer ? <DesfazerDaEntrada nome={produto.name} entrada={desfazer.entrada} hora={desfazer.hora} /> : undefined}
      >
        <span className="cdf-ctl cda-ed-escolha">
          <button
            ref={setAncora}
            id={id}
            type="button"
            className="cda-ed-escolha__botao"
            data-campo={`produto.categoria:${produto.id}`}
            aria-labelledby={`${id}-rotulo ${id}`}
            aria-haspopup="menu"
            aria-expanded={aberto}
            aria-busy={gravacao?.estado === "gravando" || undefined}
            onClick={() => setAberto((antes) => !antes)}
          >
            <span className="cda-ed-escolha__texto">{atual ? nomeDe(atual) : t("cardapio.casa.produto.campo.categoriaSem")}</span>
            <ChevronDown className="cda-ed-escolha__seta" size={16} aria-hidden="true" />
          </button>
        </span>
      </CasaCampo>
      <PainelPreso ancora={ancora} aberto={aberto} aoFechar={() => setAberto(false)} rotulo={t("cardapio.casa.produto.campo.escolherCategoria", { nome: produto.name })}>
        {!naMarca ? (
          <ItemDoPainel escolhido={!produto.categoryId} aoEscolher={() => escolher(null)}>
            {t("cardapio.casa.produto.campo.categoriaSem")}
          </ItemDoPainel>
        ) : null}
        {opcoes.map((categoria) => (
          <ItemDoPainel key={categoria.id} escolhido={categoria.id === produto.categoryId} aoEscolher={() => escolher(categoria.id)}>
            {nomeDe(categoria)}
          </ItemDoPainel>
        ))}
      </PainelPreso>
    </div>
  );
}
