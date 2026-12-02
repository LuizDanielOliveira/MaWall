import { useState } from "react";
import { Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "../../../../../ui/components/Button";
import { useCasa } from "../../casa-contexto";
import { LugarGuardado } from "../../pecas/LugarGuardado";
import { ListaDasCategorias } from "./ListaDeCategorias";
import { NovaCategoria } from "./NovaCategoria";
import { FaixaDaLente } from "./resultado";
import { SemCategoria } from "./SemCategoria";
import { ContextoDaSaidaDaLente, useListaDeCategorias, useSaidaDaLente } from "./use-categorias";
import "./categorias.css";

/*
 * CATEGORIAS NO CELULAR (conceito 9, camada 2; janela ate 767). A casca
 * desenha a cabeca da camada (voltar ao Cardapio, o nome, a pergunta e "Ver
 * como o cliente ve"); aqui moram "Nova categoria", a faixa "Sem categoria",
 * a linha de criacao e as mesmas linhas do computador, que abrem no lugar com
 * os campos numa coluna (a consulta de conteiner da linha poe a ordem e a
 * chave num segundo andar). A saida da lente (a loja a vista desligada em
 * "Em quais marcas") e gravada aqui e diz o resultado antes da lista. A
 * pagina rola; tudo a 44.
 * Comentario sem acento (catraca de i18n).
 */

export default function CelularCategorias() {
  const { t } = useTranslation();
  const { pode, data, coluna } = useCasa();
  const lista = useListaDeCategorias();
  const saidaDaLente = useSaidaDaLente();
  const [criando, setCriando] = useState(false);
  return (
    <ContextoDaSaidaDaLente.Provider value={saidaDaLente.mudar}>
      <div className="cda-cat-celular" data-casa-area="categorias">
        {pode.editar ? (
          <div className="cda-cat-celular__lider">
            <Button variant="primary" iconLeft={<Plus size={16} aria-hidden="true" />} aria-expanded={criando} data-inv="3.criar G4" onClick={() => setCriando(true)}>
              {t("cardapio.casa.categorias.cabeca.nova")}
            </Button>
          </div>
        ) : (
          <p className="cda-cat-leitura">{t("cardapio.casa.estado.soLeitura")}</p>
        )}
        <FaixaDaLente saida={saidaDaLente} />
        <SemCategoria />
        {criando ? <NovaCategoria aoFechar={() => setCriando(false)} aoCriar={(categoria) => coluna.marcar({ tipo: "categoria", categoria: categoria.id })} /> : null}
        {data.hasData ? <ListaDasCategorias lista={lista} /> : <LugarGuardado forma="linhas" />}
        <p className="cda-cat-nota" data-inv="7.aviso J1 Q3">
          {t("cardapio.casa.categorias.nota")}
        </p>
      </div>
    </ContextoDaSaidaDaLente.Provider>
  );
}
