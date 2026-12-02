import { useState } from "react";
import { ListChecks, SlidersHorizontal } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "../../../../../ui/components/Button";
import { useCasa } from "../../casa-contexto";
import { BuscaDoDestino } from "../../pecas/BuscaDoDestino";
import { Pilulas } from "../../pecas/Pilulas";
import { FiltrarEOrdenar } from "./FiltrarEOrdenar";
import { filtroDaPilula, PILULAS, quantosLigados, type FiltrosDoPainel } from "./filtros";
import { ROTULO_DA_PILULA } from "./textos";
import type { ListaDeProdutos } from "./use-produtos";

/*
 * A BARRA DE PRODUTOS (conceito 4.2): numa linha de 44 a busca de 300 ("Buscar
 * produto ou codigo" com a tecla "/"), as 4 pilulas com a contagem, "Filtrar e
 * ordenar" e "Selecionar". A consulta de conteiner da area passa a barra para
 * duas faixas abaixo de 1124 de palco (busca, "Filtrar e ordenar" e
 * "Selecionar"; depois as pilulas). A pilula vai ao endereco (`?filtro=`); a
 * busca e os filtros do painel vivem na tela.
 * Comentario sem acento (catraca de i18n).
 */

export type BarraDeProdutosProps = {
  lista: ListaDeProdutos;
  busca: string;
  aoBuscar: (texto: string) => void;
  /** Enter na busca (abre o primeiro achado). */
  aoConfirmar?: () => void;
  painel: FiltrosDoPainel;
  aoMudarPainel: (filtros: FiltrosDoPainel) => void;
  aoSelecionar: () => void;
  /** Celular: sem a tecla "/" e as pilulas em duas fileiras de 2. */
  celular?: boolean;
};

export function BarraDeProdutos({ lista, busca, aoBuscar, aoConfirmar, painel, aoMudarPainel, aoSelecionar, celular = false }: BarraDeProdutosProps) {
  const { t } = useTranslation();
  const ctx = useCasa();
  const [ancora, setAncora] = useState<HTMLElement | null>(null);
  const ligados = quantosLigados(painel, ctx.lugar.filtro);
  const itens = PILULAS.map((pilula) => ({ id: pilula, rotulo: t(ROTULO_DA_PILULA[pilula]), contagem: lista.contagem[pilula] }));
  const escolher = (id: string) => {
    const pilula = PILULAS.find((item) => item === id);
    if (pilula) ctx.ir({ filtro: filtroDaPilula(pilula) }, { modo: "replace" });
  };
  return (
    <div className={celular ? "cda-pro-barra cda-pro-barra--celular" : "cda-pro-barra"}>
      <div className="cda-pro-barra__busca" data-inv="12.busca A2 N.busca-sabor">
        <BuscaDoDestino
          valor={busca}
          aoMudar={aoBuscar}
          aoConfirmar={aoConfirmar}
          marcador={t("cardapio.casa.produtos.barra.buscar")}
          rotulo={t("cardapio.casa.produtos.barra.buscar")}
          atalho={celular ? undefined : t("cardapio.casa.produtos.barra.tecla")}
        />
      </div>
      <div className="cda-pro-barra__pilulas" data-inv="A6 K2">
        <Pilulas itens={itens} ativo={lista.pilula} aoEscolher={escolher} rotulo={t("cardapio.casa.produtos.barra.pilulas")} />
      </div>
      <div className="cda-pro-barra__acoes">
        <Button
          variant="secondary"
          className="cda-pro-filtrar"
          data-inv="A3 A4 T1.sem-codigo"
          aria-expanded={ancora !== null}
          aria-haspopup="dialog"
          iconLeft={<SlidersHorizontal size={16} aria-hidden="true" />}
          onClick={(evento) => setAncora(ancora ? null : evento.currentTarget)}
        >
          {ligados ? t("cardapio.casa.produtos.barra.filtrarCom", { count: ligados }) : t("cardapio.casa.produtos.barra.filtrar")}
        </Button>
        {ctx.pode.editar ? (
          <Button
            variant="secondary"
            className="cda-pro-selecionar"
            data-inv="12.acoes K4 B1"
            iconLeft={<ListChecks size={16} aria-hidden="true" />}
            onClick={aoSelecionar}
          >
            {t("cardapio.casa.produtos.barra.selecionar")}
          </Button>
        ) : null}
      </div>
      <FiltrarEOrdenar ancora={ancora} aberto={ancora !== null} aoFechar={() => setAncora(null)} painel={painel} aoMudar={aoMudarPainel} lista={lista} />
    </div>
  );
}
