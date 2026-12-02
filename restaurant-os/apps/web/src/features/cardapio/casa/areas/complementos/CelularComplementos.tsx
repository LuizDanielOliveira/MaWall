import { useState } from "react";
import { Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "../../../../../ui/components/Button";
import { useCasa } from "../../casa-contexto";
import { DetalheDoGrupo } from "./DetalheDoGrupo";
import { MestreDeGrupos } from "./MestreDeGrupos";
import { NovoGrupo } from "./NovoGrupo";
import { useGruposDaLoja, useReleituraDosGrupos, useTarefasAbertas } from "./use-complementos";
import "./complementos.css";

/*
 * COMPLEMENTOS NO CELULAR (conceito 9; janela ate 767). A casca desenha a
 * cabeca da camada 2 (voltar ao Cardapio, o nome, a pergunta e "Ver como o
 * cliente ve"); aqui mora a lista de grupos (o mesmo mestre do computador,
 * numa coluna) e "Novo grupo". O grupo abre por cima da lista, como a camada
 * 3, com o voltar "Complementos" (o sinal no texto); os blocos ficam um
 * embaixo do outro, com os campos numa coluna. Com o lote entre grupos do
 * mestre aberto, o "Aplicar" dele e o dourado e "Novo grupo" recua. Tudo a
 * 44; a pagina rola.
 * Comentario sem acento (catraca de i18n).
 */

export default function CelularComplementos() {
  const { t } = useTranslation();
  const { pode, lugar, ir } = useCasa();
  const { grupos, produtosDe } = useGruposDaLoja();
  const [novo, setNovo] = useState(false);
  const tarefas = useTarefasAbertas();
  useReleituraDosGrupos();
  const aberto = !novo && lugar.grupo ? (grupos.find((grupo) => grupo.id === lugar.grupo) ?? null) : null;

  const voltar = (
    <Button
      variant="ghost"
      onClick={() => {
        setNovo(false);
        ir({ grupo: null });
      }}
    >
      {t("cardapio.casa.voltarPara", { lugar: t("cardapio.casa.complementos.rotulo") })}
    </Button>
  );

  if (novo) {
    return (
      <div className="cda-com-celular" data-casa-area="complementos">
        <div className="cda-com-detalhe__voltas">{voltar}</div>
        <NovoGrupo
          aoCriar={(grupo, modelo) => {
            setNovo(false);
            if (modelo === "sabores") ir({ area: "sabores", lista: grupo.id });
            else ir({ grupo: grupo.id });
          }}
        />
      </div>
    );
  }

  if (aberto) {
    return (
      <div className="cda-com-celular" data-casa-area="complementos">
        <DetalheDoGrupo key={aberto.id} grupo={aberto} produtos={produtosDe(aberto.id)} gruposDaLoja={grupos} voltar={voltar} />
      </div>
    );
  }

  return (
    <div className="cda-com-celular" data-casa-area="complementos">
      {pode.editar ? (
        <div className="cda-com-celular__lider">
          <Button variant={tarefas.aberta ? "secondary" : "primary"} iconLeft={<Plus size={16} aria-hidden="true" />} data-inv="4.criar H5" onClick={() => setNovo(true)}>
            {t("cardapio.casa.complementos.novoGrupo")}
          </Button>
        </div>
      ) : null}
      {grupos.length ? (
        <MestreDeGrupos grupos={grupos} produtosDe={produtosDe} escolhido={null} aoEscolher={(id) => ir({ grupo: id })} aoTarefa={tarefas.avisar} />
      ) : (
        <div className="cda-com-celular__vazio">
          <strong className="cda-com-celular__vazio-titulo">{t("cardapio.casa.complementos.estado.vazioTitulo")}</strong>
          <p className="cda-com-nota">{t("cardapio.casa.complementos.estado.vazioTexto")}</p>
        </div>
      )}
    </div>
  );
}
