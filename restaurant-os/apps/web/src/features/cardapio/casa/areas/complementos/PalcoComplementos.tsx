import { useEffect, useState, type ReactNode } from "react";
import { ListPlus, Plus, RefreshCw, TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import { isFlavorGroup } from "../../../../../components/menu/flavor-matrix";
import { Button } from "../../../../../ui/components/Button";
import { EmptyState } from "../../../../../ui/components/EmptyState";
import { useCasa } from "../../casa-contexto";
import { CasaPalco } from "../../casa-pecas";
import { areaDe } from "../../casa-registro";
import { DetalheDoGrupo } from "./DetalheDoGrupo";
import { MestreDeGrupos } from "./MestreDeGrupos";
import { NovoGrupo } from "./NovoGrupo";
import { useGruposDaLoja, useReleituraDosGrupos, useTarefasAbertas } from "./use-complementos";
import "./complementos.css";

/*
 * COMPLEMENTOS (conceito 4.5): "O que o cliente escolhe junto?", com o lider
 * dourado "Novo grupo". O dourado muda de dono (conceito 4.0): com "Novo
 * grupo" aberto, ou com uma tarefa local aberta (o lote de opcoes, o painel
 * "Ligar em outro produto"), o botao dela e o dourado e o lider recua para
 * tonal ate ela fechar.
 *   - A 1920: o mestre de 380 e o detalhe de 756, lado a lado (o molde A do
 *     kit). Sem grupo pedido no endereco, o detalhe mostra o primeiro grupo
 *     ligado (o endereco so muda quando a pessoa escolhe).
 *   - A 1366 (e abaixo de 1120): o mestre ocupa o palco; escolher um grupo
 *     abre o detalhe por cima, com o voltar "Complementos" (o sinal no texto).
 *   - "Novo grupo" troca o detalhe por "Que tipo de escolha e?"; com ele
 *     aberto, o dourado passa a "Criar grupo".
 *   - O celular da coluna abre o produto que usa o grupo, na etapa dele.
 * Vazio: "Nenhum grupo ainda." com "Novo grupo". Falha so dos grupos: "Nao
 * deu para carregar os complementos." com "Tentar de novo".
 * Comentario sem acento (catraca de i18n).
 */

export default function PalcoComplementos() {
  const { t } = useTranslation();
  const { data, pode, lugar, ir, largura, coluna } = useCasa();
  const area = areaDe("complementos");
  const { grupos, produtosDe } = useGruposDaLoja();
  const [novo, setNovo] = useState(false);
  const tarefas = useTarefasAbertas();
  useReleituraDosGrupos();

  const larga = largura === "larga";
  const pedido = lugar.grupo ? (grupos.find((grupo) => grupo.id === lugar.grupo) ?? null) : null;
  const primeiro = grupos.find((grupo) => grupo.isActive && !isFlavorGroup(grupo)) ?? grupos[0] ?? null;
  const aberto = novo ? null : (pedido ?? (larga ? primeiro : null));
  const produtosDoAberto = aberto ? produtosDe(aberto.id) : [];

  /* O celular da coluna mostra o produto que usa o grupo aberto, na etapa dele. */
  const { marcar } = coluna;
  const produtoDaMarca = produtosDoAberto[0]?.id ?? null;
  const grupoDaMarca = aberto?.id ?? null;
  useEffect(() => {
    if (grupoDaMarca && produtoDaMarca) marcar({ tipo: "grupo", produto: produtoDaMarca, grupo: grupoDaMarca });
    else marcar(null);
  }, [grupoDaMarca, produtoDaMarca, marcar]);

  /* Chegar com um grupo pedido (o conserto da prontidao, a busca) fecha o "Novo grupo". */
  useEffect(() => {
    if (lugar.grupo) setNovo(false);
  }, [lugar.grupo]);

  const abrirNovo = () => {
    setNovo(true);
    if (lugar.grupo) ir({ grupo: null }, { modo: "replace" });
  };
  const voltarAoMestre = () => {
    setNovo(false);
    ir({ grupo: null });
  };

  const direita =
    pode.editar && grupos.length ? (
      <Button variant={novo || tarefas.aberta ? "secondary" : "primary"} iconLeft={<Plus size={16} aria-hidden="true" />} data-inv="4.criar H1 H5" onClick={abrirNovo}>
        {t("cardapio.casa.complementos.novoGrupo")}
      </Button>
    ) : null;

  const palco = (conteudo: ReactNode) => (
    <CasaPalco
      id="cda-com-titulo"
      area={area.id}
      tom={area.tom}
      titulo={t(area.rotulo)}
      pergunta={t(area.pergunta)}
      direita={direita}
      verComoOClienteVe={{ rotulo: t("cardapio.casa.verComoOClienteVe"), aoAbrir: () => coluna.setRecolhida(false) }}
    >
      {conteudo}
    </CasaPalco>
  );

  const falha = data.sources.find((fonte) => fonte.surface === "cardapio-modifier-groups");
  if (falha?.state === "failed" && !data.groupsById.size) {
    return palco(
      <div className="cda-com-estado remote-data-state is-terminal is-failed" role="alert">
        <TriangleAlert size={24} aria-hidden="true" />
        <strong>{t("cardapio.casa.estado.fonteFalhou.complementos")}</strong>
        <Button variant="secondary" iconLeft={<RefreshCw size={16} aria-hidden="true" />} onClick={() => void falha.onRetry?.()}>
          {t("cardapio.casa.estado.tentarDeNovo")}
        </Button>
      </div>,
    );
  }

  if (!grupos.length && !novo) {
    return palco(
      <div className="cda-com-estado">
        <EmptyState
          icon={<ListPlus size={24} aria-hidden="true" />}
          title={t("cardapio.casa.complementos.estado.vazioTitulo")}
          description={t("cardapio.casa.complementos.estado.vazioTexto")}
          actions={
            pode.editar ? (
              <Button variant="primary" iconLeft={<Plus size={16} aria-hidden="true" />} data-inv="4.criar H5" onClick={() => setNovo(true)}>
                {t("cardapio.casa.complementos.novoGrupo")}
              </Button>
            ) : undefined
          }
        />
      </div>,
    );
  }

  const voltar = !larga ? (
    <Button variant="ghost" onClick={voltarAoMestre}>
      {t("cardapio.casa.voltarPara", { lugar: t("cardapio.casa.complementos.rotulo") })}
    </Button>
  ) : null;

  const detalhe = novo ? (
    <div className="cda-com-novo-lugar">
      {voltar ? <div className="cda-com-detalhe__voltas">{voltar}</div> : null}
      <NovoGrupo
        aoCriar={(grupo, modelo) => {
          setNovo(false);
          if (modelo === "sabores") ir({ area: "sabores", lista: grupo.id });
          else ir({ grupo: grupo.id });
        }}
      />
    </div>
  ) : aberto ? (
    <DetalheDoGrupo key={aberto.id} grupo={aberto} produtos={produtosDoAberto} gruposDaLoja={grupos} voltar={voltar} aoTarefa={tarefas.avisar} />
  ) : null;

  const mestre = (
    <MestreDeGrupos
      grupos={grupos}
      produtosDe={produtosDe}
      escolhido={aberto?.id ?? null}
      aoEscolher={(id) => {
        setNovo(false);
        ir({ grupo: id });
      }}
      aoTarefa={tarefas.avisar}
    />
  );

  if (larga) {
    return palco(
      <div className="cda-com-palco cda-com-palco--lado">
        <div className="cda-com-palco__mestre">{mestre}</div>
        <div className="cda-com-palco__detalhe">{detalhe}</div>
      </div>,
    );
  }

  return palco(<div className="cda-com-palco cda-com-palco--um">{detalhe ? <div className="cda-com-palco__detalhe">{detalhe}</div> : <div className="cda-com-palco__mestre">{mestre}</div>}</div>);
}
