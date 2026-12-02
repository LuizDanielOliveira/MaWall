import { useTranslation } from "react-i18next";
import { useCasa } from "../../casa-contexto";
import { CasaPalco } from "../../casa-pecas";
import { areaDe } from "../../casa-registro";
import { InicioDaCasa } from "./InicioDaCasa";
import "./inicio.css";

/*
 * O INICIO NO PALCO (conceito 4.1): a cabeca unica da casa ("Inicio" - "O
 * cardapio esta pronto para vender?" e, na faixa tablet, "Ver como o cliente
 * ve"), e o corpo do Inicio (InicioDaCasa): o heroi, "O que acabou?" e "O que
 * falta". Sem permissao de editar, a nota da casa diz que e so leitura (as
 * linhas ficam, sem chave nem conserto; o que so leva a outro lugar fica).
 * Comentario sem acento (catraca de i18n).
 */
export default function PalcoInicio() {
  const { t } = useTranslation();
  const { coluna, pode } = useCasa();
  const area = areaDe("inicio");
  return (
    <CasaPalco
      id="cda-ini-titulo"
      area={area.id}
      tom={area.tom}
      titulo={t(area.rotulo)}
      pergunta={t(area.pergunta)}
      verComoOClienteVe={{ rotulo: t("cardapio.casa.verComoOClienteVe"), aoAbrir: () => coluna.setRecolhida(false) }}
      notas={pode.editar ? undefined : <p className="cda-ini-nota">{t("cardapio.casa.estado.soLeitura")}</p>}
    >
      <InicioDaCasa variante="palco" />
    </CasaPalco>
  );
}
