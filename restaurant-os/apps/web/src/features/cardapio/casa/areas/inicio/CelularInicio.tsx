import { useTranslation } from "react-i18next";
import { useCasa } from "../../casa-contexto";
import { InicioDaCasa } from "./InicioDaCasa";
import "./inicio.css";

/*
 * O INICIO NA CAMADA 2 DO CELULAR (conceito 9, janela ate 767). A casca
 * desenha a cabeca da camada (voltar ao Cardapio, o nome, a pergunta e "Ver
 * como o cliente ve"); aqui mora o conteudo: o heroi compacto (anel de 72) e
 * as duas bandejas inteiras, uma embaixo da outra (a pagina rola; nenhuma
 * lista rola por dentro). A busca do "O que acabou?" e a lista dos pausados
 * moram na casa: cruzar 767 com a busca escrita nao perde nada.
 * Comentario sem acento (catraca de i18n).
 */
export default function CelularInicio() {
  const { t } = useTranslation();
  const { pode } = useCasa();
  return (
    <div className="cda-ini-celular" data-casa-area="inicio">
      {pode.editar ? null : <p className="cda-ini-nota">{t("cardapio.casa.estado.soLeitura")}</p>}
      <InicioDaCasa variante="celular" />
    </div>
  );
}
