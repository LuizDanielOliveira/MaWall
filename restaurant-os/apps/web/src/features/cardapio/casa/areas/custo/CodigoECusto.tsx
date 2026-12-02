import { useTranslation } from "react-i18next";
import type { Product } from "../../../../../lib/api";
import { formatMoney } from "../../../model/dinheiro";
import type { Change } from "../../../model/historico";
import { CasaCampoDinheiro, CasaCampoTexto } from "../../casa-campos";
import { useCasa } from "../../casa-contexto";
import { chaveDoErroDoDinheiro } from "../../casa-dinheiro";
import { DesfazerNoLugar } from "../../pecas/DesfazerNoLugar";
import { useGravacao, useTextosDoCampo, useTextosDoDesfazer } from "../../use-gravacao";
import { useDaMesmaFilial, useEntradaDoCampoDoProduto, useErroDoCampoDoProduto } from "./use-custo";
import { custoDoProduto, margemDoProduto } from "./valor-custo";

/*
 * CODIGO (SKU) E CUSTO (conceito 5.2, os dois primeiros campos de "Custo e
 * nota fiscal"). Gravam sozinhos ao sair do campo, pela acao de sempre
 * (`setField`, com o antes e o depois no historico), com o selo e o
 * Desfazer no lugar; a recusa do servidor (o codigo que ja e de outro
 * produto, a permissao, a rede) fica escrita no campo com "Tentar de novo"
 * e entra na pergunta de saida pela chave da falha ("produto:ID:sku").
 *   - Codigo: vazio limpa (o produto fica "sem codigo").
 *   - Custo: o digitado (o custo manual). Com a ficha tecnica, o custo e o da
 *     ficha e o campo vira leitura ("Custo da ficha tecnica: R$ 11,28."): a
 *     ficha vence o digitado, como no servidor. Embaixo, a margem por venda.
 * Sem permissao de mudar o produto, os dois viram texto.
 * Sem acesso ao estoque, o custo continua o do servidor: o GET /products
 * devolve o custo efetivo (a ficha vence) a quem ve produtos, e a casa
 * inteira le esse custo (a "margem 68%" da segunda linha e a ordem por
 * margem em Produtos, a margem no canal, a prontidao). A linha da 4.11 pede
 * "o custo mostra so o digitado"; fazer isso so aqui poria o bloco contra a
 * linha do mesmo produto em Produtos ("Sem custo" aqui, "margem 68%" la).
 * A troca e de todos esses lugares juntos: decisao pedida ao diretor.
 * Comentario sem acento (catraca de i18n).
 */

const CODIGO_MAX = 64;
const CAMPOS_DO_CODIGO: readonly (keyof Change)[] = ["sku"];
const CAMPOS_DO_CUSTO: readonly (keyof Change)[] = ["costCents"];

/** A margem por venda dita embaixo do custo; a pizza cobrada pelo sabor diz que depende do sabor. */
function useFraseDaMargem(produto: Product): string | null {
  const { t } = useTranslation();
  const margem = margemDoProduto(produto);
  if (margem) {
    return margem.centavos >= 0
      ? t("cardapio.casa.custo.custo.margem", { valor: formatMoney(margem.centavos), porcento: margem.porcento })
      : t("cardapio.casa.custo.custo.prejuizo", { valor: formatMoney(-margem.centavos) });
  }
  return custoDoProduto(produto) && produto.priceCents <= 0 ? t("cardapio.casa.custo.custo.margemDoSabor") : null;
}

export function CodigoECusto({ produto }: { produto: Product }) {
  const { pode } = useCasa();
  /* O produto de outra filial so se le daqui (o servidor grava o produto na filial dele). */
  const mesmaFilial = useDaMesmaFilial(produto);
  if (!pode.editar || !mesmaFilial) return <CodigoECustoLido produto={produto} />;
  return (
    <div className="cda-cus-campos" data-simetria="livre">
      <CampoCodigo produto={produto} />
      <CampoCusto produto={produto} />
    </div>
  );
}

function CampoCodigo({ produto }: { produto: Product }) {
  const { t } = useTranslation();
  const { actions } = useCasa();
  const textos = useTextosDoCampo();
  const { gravacao, gravar } = useGravacao(useErroDoCampoDoProduto(produto.id, "sku"), `produto:${produto.id}:sku`);
  const desfazer = useEntradaDoCampoDoProduto(produto.id, CAMPOS_DO_CODIGO);
  const textosDoDesfazer = useTextosDoDesfazer(produto.name);
  return (
    <div className="cda-cus-campo" data-inv="1.sku N1 E1.sku.unico">
      <CasaCampoTexto
        rotulo={t("cardapio.casa.custo.codigo.rotulo")}
        valor={produto.sku ?? ""}
        max={CODIGO_MAX}
        textos={textos}
        gravacao={gravacao}
        ajuda={t("cardapio.casa.custo.codigo.ajuda")}
        chave={`custo.codigo:${produto.id}`}
        aposSalvo={desfazer ? <DesfazerNoLugar entrada={desfazer.entrada} hora={desfazer.hora} textos={textosDoDesfazer} /> : undefined}
        onGravar={(valor) => {
          const sku = valor.trim() || null;
          if (sku === (produto.sku ?? null)) return;
          void gravar(
            () => actions.setField(produto, "sku", { sku }, { key: "cardapio.casa.custo.historico.codigo", params: { name: produto.name } }),
            () => !actions.isPending(produto.id),
          );
        }}
      />
    </div>
  );
}

function CampoCusto({ produto }: { produto: Product }) {
  const { t } = useTranslation();
  const { actions } = useCasa();
  const textos = useTextosDoCampo();
  const { gravacao, gravar } = useGravacao(useErroDoCampoDoProduto(produto.id, "cost"), `produto:${produto.id}:cost`);
  const desfazer = useEntradaDoCampoDoProduto(produto.id, CAMPOS_DO_CUSTO);
  const textosDoDesfazer = useTextosDoDesfazer(produto.name);
  const custo = custoDoProduto(produto);
  const margem = useFraseDaMargem(produto);
  if (custo?.daFicha) {
    return (
      <div className="cda-cus-campo" data-inv="1.custo F3 E1.custo.ficha-vence E1.margem">
        <span className="cdf-field__label">{t("cardapio.casa.custo.custo.rotulo")}</span>
        <p className="cda-cus-lido">{t("cardapio.casa.custo.custo.daFicha", { valor: formatMoney(custo.centavos) })}</p>
        {margem ? <p className="cdf-field__hint">{margem}</p> : null}
      </div>
    );
  }
  return (
    <div className="cda-cus-campo" data-inv="1.custo F3 E1.margem">
      <CasaCampoDinheiro
        rotulo={t("cardapio.casa.custo.custo.rotulo")}
        centavos={produto.costCents > 0 ? produto.costCents : null}
        permitirVazio
        zero="aceita"
        textos={textos}
        gravacao={gravacao}
        erroDe={(codigo) => t(chaveDoErroDoDinheiro(codigo))}
        ajuda={margem ?? undefined}
        chave={`custo.custo:${produto.id}`}
        aposSalvo={desfazer ? <DesfazerNoLugar entrada={desfazer.entrada} hora={desfazer.hora} textos={textosDoDesfazer} /> : undefined}
        onGravar={(centavos) => {
          /* Vazio e zero sao "sem custo": o servidor guarda zero (a coluna nao aceita nulo). */
          const costCents = centavos ?? 0;
          if (costCents === produto.costCents) return;
          void gravar(
            () => actions.setField(produto, "cost", { costCents }, { key: "cardapio.casa.custo.historico.custo", params: { name: produto.name } }),
            () => !actions.isPending(produto.id),
          );
        }}
      />
    </div>
  );
}

/** Sem permissao de mudar o produto: o codigo e o custo como texto. */
function CodigoECustoLido({ produto }: { produto: Product }) {
  const { t } = useTranslation();
  const custo = custoDoProduto(produto);
  const margem = useFraseDaMargem(produto);
  return (
    <div className="cda-cus-campos" data-simetria="livre">
      <div className="cda-cus-campo" data-inv="1.sku N1">
        <span className="cdf-field__label">{t("cardapio.casa.custo.codigo.rotulo")}</span>
        <p className="cda-cus-lido">{produto.sku?.trim() ? produto.sku : t("cardapio.casa.custo.codigo.semCodigo")}</p>
      </div>
      <div className="cda-cus-campo" data-inv="1.custo F3 E1.margem">
        <span className="cdf-field__label">{t("cardapio.casa.custo.custo.rotulo")}</span>
        <p className="cda-cus-lido">
          {!custo
            ? t("cardapio.casa.custo.custo.semCusto")
            : custo.daFicha
              ? t("cardapio.casa.custo.custo.daFicha", { valor: formatMoney(custo.centavos) })
              : formatMoney(custo.centavos)}
        </p>
        {margem ? <p className="cdf-field__hint">{margem}</p> : null}
      </div>
    </div>
  );
}
