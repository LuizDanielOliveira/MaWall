import { useState } from "react";
import { Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "../../../../../ui/components/Button";
import { EmptyState } from "../../../../../ui/components/EmptyState";
import { useCasa } from "../../casa-contexto";
import { CasaPalco } from "../../casa-pecas";
import { areaDe } from "../../casa-registro";
import { LugarGuardado } from "../../pecas/LugarGuardado";
import { ListaDasCategorias } from "./ListaDeCategorias";
import { NovaCategoria } from "./NovaCategoria";
import { FaixaDaLente } from "./resultado";
import { SemCategoria } from "./SemCategoria";
import { ContextoDaSaidaDaLente, useListaDeCategorias, useSaidaDaLente } from "./use-categorias";
import "./categorias.css";

/*
 * CATEGORIAS (conceito 4.6): "Categorias" - "Em que ordem o cliente ve o
 * cardapio?", com o dourado "Nova categoria". Embaixo, a faixa "Sem
 * categoria" (so quando existe), a linha de criacao (quando aberta) e a
 * lista de linhas de 52 em toda a largura do palco, que rola por dentro; no
 * pe, a nota que diz onde a ordem vale ("Esta e a ordem do link de pedidos.
 * O iFood e o garcom ordenam por nome."). A tela cabe: so a lista rola.
 * Sem nenhuma categoria, o vazio tem o unico dourado e o cabecalho fica so
 * com o nome e a pergunta.
 * A saida da lente (desligar, em "Em quais marcas", a loja que a lente
 * mostra) e gravada aqui, que nao desmonta: a frase e a recusa ficam no topo,
 * porque a linha ja saiu da lista.
 * Comentario sem acento (catraca de i18n).
 */

export default function PalcoCategorias() {
  const { t } = useTranslation();
  const { coluna, pode, data } = useCasa();
  const area = areaDe("categorias");
  const lista = useListaDeCategorias();
  const saidaDaLente = useSaidaDaLente();
  const [criando, setCriando] = useState(false);
  const semNenhuma = data.hasData && !lista.fatos.length;
  const abrirCriacao = () => {
    if (criando) document.querySelector<HTMLInputElement>('[data-campo="categorias.nova"]')?.focus();
    else setCriando(true);
  };

  const direita =
    pode.editar && !semNenhuma ? (
      <Button variant="primary" className="cda-cat-cabeca__nova" iconLeft={<Plus size={16} aria-hidden="true" />} aria-expanded={criando} data-inv="3.criar G4" onClick={abrirCriacao}>
        {t("cardapio.casa.categorias.cabeca.nova")}
      </Button>
    ) : undefined;

  return (
    <CasaPalco
      id="cda-cat-titulo"
      area={area.id}
      tom={area.tom}
      titulo={t(area.rotulo)}
      pergunta={t(area.pergunta)}
      direita={direita}
      verComoOClienteVe={{ rotulo: t("cardapio.casa.verComoOClienteVe"), aoAbrir: () => coluna.setRecolhida(false) }}
    >
      <ContextoDaSaidaDaLente.Provider value={saidaDaLente.mudar}>
        <div className="cda-cat-area">
          <div className="cda-cat-topo">
            {!pode.editar ? <p className="cda-cat-leitura">{t("cardapio.casa.estado.soLeitura")}</p> : null}
            <FaixaDaLente saida={saidaDaLente} />
            <SemCategoria />
            {criando ? <NovaCategoria aoFechar={() => setCriando(false)} aoCriar={(categoria) => coluna.marcar({ tipo: "categoria", categoria: categoria.id })} /> : null}
          </div>
          <div className="cda-cat-rolagem">
            {!data.hasData ? (
              <LugarGuardado forma="linhas" />
            ) : semNenhuma && !criando ? (
              <div className="cda-cat-nada">
                <EmptyState
                  title={t("cardapio.casa.categorias.lista.vazia")}
                  description={t("cardapio.casa.categorias.lista.vaziaTexto")}
                  actions={
                    pode.editar ? (
                      <Button variant="primary" iconLeft={<Plus size={16} aria-hidden="true" />} data-inv="3.criar G4" onClick={() => setCriando(true)}>
                        {t("cardapio.casa.categorias.cabeca.nova")}
                      </Button>
                    ) : undefined
                  }
                />
              </div>
            ) : (
              <ListaDasCategorias lista={lista} />
            )}
          </div>
          <p className="cda-cat-nota" data-inv="7.aviso J1 Q3">
            {t("cardapio.casa.categorias.nota")}
          </p>
        </div>
      </ContextoDaSaidaDaLente.Provider>
    </CasaPalco>
  );
}
