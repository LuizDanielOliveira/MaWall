import { Percent, SquareCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "../../../../../ui/components/Button";
import { CasaSegmentado } from "../../casa-campos";
import { BuscaDoDestino } from "../../pecas/BuscaDoDestino";
import type { FamiliaDeSabores } from "./familias";
import "./sabores.css";

/*
 * A BARRA DE SABORES (conceito 4.4, 44 de altura): o segmentado das familias
 * (os nomes vem dos dados: "Tradicional | Doce"; com uma familia so, nao
 * aparece), a busca "Buscar sabor ou recheio" (260, a tecla "/" a foca), a
 * contagem da familia em 14,5 suave ("75 sabores - 2 pausados") e, a direita,
 * "Reajustar precos" e "Selecionar" (fantasmas). A 1366 a barra vira duas
 * faixas (a folha decide, pela largura do palco).
 * Comentario sem acento (catraca de i18n).
 */

export type BarraDeSaboresProps = {
  familias: readonly FamiliaDeSabores[];
  familia: string | null;
  aoEscolherFamilia: (familia: string) => void;
  busca: string;
  aoBuscar: (busca: string) => void;
  contagem: { sabores: number; pausados: number };
  editar: boolean;
  reajusteAberto: boolean;
  aoReajustar: () => void;
  selecionando: boolean;
  aoSelecionar: () => void;
};

export function BarraDeSabores(props: BarraDeSaboresProps) {
  const { t } = useTranslation();
  const { familias, familia, contagem } = props;
  return (
    <div className="cda-sab-barra">
      {familias.length > 1 && familia ? (
        <span className="cda-sab-barra__familias">
          <CasaSegmentado
            rotulo={t("cardapio.casa.sabores.barra.familias")}
            opcoes={familias.map((item) => ({ valor: item.id, rotulo: item.nome }))}
            valor={familia}
            onEscolher={props.aoEscolherFamilia}
          />
        </span>
      ) : null}
      <span className="cda-sab-barra__busca" data-inv="I4">
        <BuscaDoDestino
          valor={props.busca}
          aoMudar={props.aoBuscar}
          marcador={t("cardapio.casa.sabores.barra.buscar")}
          rotulo={t("cardapio.casa.sabores.barra.buscar")}
          atalho="/"
        />
      </span>
      <p className="cda-sab-barra__contagem" aria-live="polite">
        <span>{t("cardapio.casa.sabores.barra.sabores", { count: contagem.sabores })}</span>
        {contagem.pausados ? (
          <>
            <span className="cda-sab-barra__ponto" aria-hidden="true">
              {t("cardapio.casa.comum.separador")}
            </span>
            <span>{t("cardapio.casa.sabores.barra.pausados", { count: contagem.pausados })}</span>
          </>
        ) : null}
      </p>
      {props.editar ? (
        <span className="cda-sab-barra__acoes">
          <Button
            variant="ghost"
            aria-expanded={props.reajusteAberto}
            iconLeft={<Percent size={16} aria-hidden="true" />}
            data-inv="5.reajuste N.reajuste"
            onClick={props.aoReajustar}
          >
            {t("cardapio.casa.sabores.barra.reajustar")}
          </Button>
          <Button variant="ghost" aria-expanded={props.selecionando} iconLeft={<SquareCheck size={16} aria-hidden="true" />} onClick={props.aoSelecionar}>
            {t("cardapio.casa.sabores.barra.selecionar")}
          </Button>
        </span>
      ) : null}
    </div>
  );
}
