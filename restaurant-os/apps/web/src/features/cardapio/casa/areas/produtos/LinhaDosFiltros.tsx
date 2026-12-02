import { useTranslation } from "react-i18next";
import { Button } from "../../../../../ui/components/Button";
import { useCasa } from "../../casa-contexto";
import { filtroDoEndereco, filtrosLigados, painelComOEndereco, SEM_FILTROS, semOFiltro, type FiltroLigado, type FiltrosDoPainel } from "./filtros";
import { rotuloDoFiltro, type ListaDeProdutos } from "./use-produtos";

/*
 * A LINHA DOS FILTROS (conceito 4.2), so com filtro ligado, em 13,5:
 * "Mostrando 8 de 61:", um botao por filtro ("Bar x", "Sem foto x", 13/650 com
 * o alvo de 44 pelo respiro) e "Limpar tudo". O total e o da pilula escolhida.
 * Comentario sem acento (catraca de i18n).
 */

export type LinhaDosFiltrosProps = {
  lista: ListaDeProdutos;
  painel: FiltrosDoPainel;
  aoMudar: (filtros: FiltrosDoPainel) => void;
};

export function LinhaDosFiltros({ lista, painel, aoMudar }: LinhaDosFiltrosProps) {
  const { t } = useTranslation();
  const ctx = useCasa();
  const { data, lugar } = ctx;
  const filtros = painelComOEndereco(painel, lugar.filtro);
  const ligados = filtrosLigados(filtros);
  if (!ligados.length) return null;

  const rotuloDo = (chave: FiltroLigado): string => rotuloDoFiltro(chave, filtros, data, t);

  /* O filtro que veio pelo endereco (`filtroDoEndereco`): tirado aqui, sai do endereco tambem. */
  const doEndereco = filtroDoEndereco(lugar.filtro);
  const tirar = (chave: FiltroLigado) => {
    aoMudar(semOFiltro(painel, chave));
    if (doEndereco === chave) ctx.ir({ filtro: null }, { modo: "replace" });
  };

  return (
    <div className="cda-pro-filtros" data-inv="A5 A6">
      <span className="cda-pro-filtros__conta" role="status">
        {t("cardapio.casa.produtos.filtros.mostrando", { count: lista.visiveis.length, total: lista.totalDaPilula })}
      </span>
      {ligados.map((chave) => {
        const nome = rotuloDo(chave);
        return (
          <button
            key={chave}
            type="button"
            className="cda-pro-filtros__tirar"
            aria-label={t("cardapio.casa.produtos.filtros.tirar", { nome })}
            onClick={() => tirar(chave)}
          >
            {t("cardapio.casa.produtos.filtros.chip", { nome })}
          </button>
        );
      })}
      <Button
        variant="ghost"
        className="cda-pro-filtros__limpar"
        onClick={() => {
          aoMudar(SEM_FILTROS);
          if (doEndereco) ctx.ir({ filtro: null }, { modo: "replace" });
        }}
      >
        {t("cardapio.casa.produtos.filtros.limparTudo")}
      </Button>
    </div>
  );
}
