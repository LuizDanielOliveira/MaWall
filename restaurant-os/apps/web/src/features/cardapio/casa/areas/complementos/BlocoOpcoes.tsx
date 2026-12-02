import { useEffect, useId, useState } from "react";
import { SquareCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ModifierGroup } from "../../../../../lib/api";
import { isFlavorGroup } from "../../../../../components/menu/flavor-matrix";
import { Button } from "../../../../../ui/components/Button";
import { useCasa } from "../../casa-contexto";
import { BlocoDaCasa } from "../../pecas/EditorDaCasa";
import { OPCOES_ATENDIDAS, opcaoDoFoco } from "./chegada-da-opcao";
import { LinhaDaOpcao } from "./LinhaDaOpcao";
import { LoteDeOpcoes } from "./LoteDeOpcoes";
import { NovaOpcao } from "./NovaOpcao";
import { ordemDasOpcoes, papelDe } from "./regras-do-grupo";
import { itemDaOpcao, useAcoesDeComplementos, useAvisoDeTarefa, type AvisoDeTarefa } from "./use-complementos";
import "./complementos.css";

/*
 * OPCOES, "O que tem para escolher?" (conceito 4.5):
 *   - as linhas de 52 (`LinhaDaOpcao`): subir e descer, miniatura de 44, o nome que
 *     abre no lugar, o preco ("Incluso" no zero), o "x 1,60" no Tamanho e a
 *     chave;
 *   - "+ Nova opcao": a linha de criacao (`NovaOpcao`; Enter cria e ela fica
 *     aberta);
 *   - "Selecionar", no topo do bloco: pausar, voltar e mudar o preco de varias
 *     (um lote so, um Desfazer; o resultado diz o que nao mudou). Com o lote
 *     aberto, o "Aplicar" dele e o dourado e o lider da area recua (`aoTarefa`);
 *   - numa lista de sabores, as linhas dao lugar a "Os sabores e os precos
 *     desta lista ficam na grade de Sabores." e "Abrir na grade";
 *   - a chegada numa opcao ("complementos.opcao:ID", da busca e do Inicio)
 *     abre a linha dela, como o bloco Complementos do produto faz; a casa
 *     foca o nome.
 * Comentario sem acento (catraca de i18n).
 */

/** A opcao do foco da chegada, so na area Complementos e so se ela e deste grupo; senao null. */
function opcaoDaChegada(foco: string | null, naArea: boolean, grupo: ModifierGroup): string | null {
  const opcao = naArea ? opcaoDoFoco(foco) : null;
  return opcao && grupo.modifiers.some((item) => item.id === opcao) ? opcao : null;
}

export function BlocoOpcoes({
  grupo,
  gruposDaLoja,
  aoFicarAVista,
  aoTarefa,
}: {
  grupo: ModifierGroup;
  gruposDaLoja: readonly ModifierGroup[];
  aoFicarAVista?: () => void;
  aoTarefa?: AvisoDeTarefa;
}) {
  const { t } = useTranslation();
  const { pode, ir, chegada, lugar } = useCasa();
  const acoes = useAcoesDeComplementos();
  const id = useId();
  /* A opcao que a chegada pede (a busca, o Inicio: "complementos.opcao:ID"), se ela e deste grupo e
     a chegada ainda nao foi atendida (voltar ao grupo remonta o detalhe com a mesma chegada). */
  const pedida = OPCOES_ATENDIDAS.has(chegada) ? null : opcaoDaChegada(chegada.foco, lugar.area === "complementos", grupo);
  const [aberta, setAberta] = useState<string | null>(pedida);
  /* A chegada nova com o detalhe ja na tela (o mesmo grupo: ele nao remonta) abre de novo; a
     releitura dos dados nao reabre a linha que a pessoa fechou. */
  useEffect(() => {
    if (!pedida) return;
    OPCOES_ATENDIDAS.add(chegada);
    setAberta(pedida);
  }, [chegada, pedida]);
  const [marcadas, setMarcadas] = useState<ReadonlySet<string> | null>(null);
  const [movendo, setMovendo] = useState(false);
  useAvisoDeTarefa(aoTarefa, marcadas !== null);
  const opcoes = [...grupo.modifiers]
    .map((opcao, indice) => ({ opcao, indice }))
    .sort((a, b) => (a.opcao.sortOrder ?? 0) - (b.opcao.sortOrder ?? 0) || a.indice - b.indice)
    .map(({ opcao }) => opcao);
  const editar = pode.editar;

  const corpo = isFlavorGroup(grupo) ? (
    <div className="cda-com-opcoes__sabores">
      <p className="cda-com-nota">{t("cardapio.casa.complementos.opcoes.listaDeSabores")}</p>
      <Button variant="ghost" onClick={() => ir({ area: "sabores", lista: grupo.id })}>
        {t("cardapio.casa.complementos.opcoes.abrirNaGrade")}
      </Button>
    </div>
  ) : (
    <div className="cda-com-opcoes" aria-busy={movendo || undefined}>
      {editar && opcoes.length ? (
        <div className="cda-com-opcoes__topo">
          {papelDe(grupo) === "SIZE" ? <p className="cda-com-nota">{t("cardapio.casa.complementos.opcoes.multiplicadorAjuda")}</p> : null}
          <Button
            variant="ghost"
            className="cda-com-opcoes__selecionar"
            aria-expanded={marcadas !== null}
            iconLeft={<SquareCheck size={16} aria-hidden="true" />}
            data-inv="H12 4.preco"
            onClick={() => setMarcadas((antes) => (antes ? null : new Set()))}
          >
            {t("cardapio.casa.complementos.opcoes.selecionar")}
          </Button>
        </div>
      ) : null}
      {marcadas ? (
        <LoteDeOpcoes
          marcadas={opcoes.filter((opcao) => marcadas.has(opcao.id)).map((opcao) => ({ grupo, opcao }))}
          aoLimpar={() => setMarcadas(new Set())}
        />
      ) : null}
      {opcoes.length ? (
        <div className="cda-com-opcoes__lista" data-inv="4.opcao H7 H9.vai-aos-canais" data-simetria="livre">
          {opcoes.map((opcao, indice) => (
            <LinhaDaOpcao
              key={opcao.id}
              grupo={grupo}
              opcao={opcao}
              indice={indice}
              total={opcoes.length}
              gruposDaLoja={gruposDaLoja}
              aberta={aberta === opcao.id}
              aoAbrir={(abrir) => setAberta(abrir ? opcao.id : null)}
              marcar={
                marcadas
                  ? {
                      marcada: marcadas.has(opcao.id),
                      aoMarcar: (marcada) =>
                        setMarcadas((antes) => {
                          if (!antes) return antes;
                          const proximas = new Set(antes);
                          if (marcada) proximas.add(opcao.id);
                          else proximas.delete(opcao.id);
                          return proximas;
                        }),
                    }
                  : null
              }
              aoMover={(passo) => {
                const mudancas = ordemDasOpcoes(opcoes, indice, passo);
                if (!mudancas.length) return;
                setMovendo(true);
                void acoes
                  .mudarOpcoes(
                    mudancas.map(({ opcao: item, sortOrder }) => itemDaOpcao(grupo, item, { sortOrder })),
                    { key: "cardapio.casa.complementos.historico.opcaoOrdem", params: { grupo: grupo.name } },
                  )
                  .finally(() => setMovendo(false));
              }}
            />
          ))}
        </div>
      ) : (
        <p className="cda-com-nota">{t("cardapio.casa.complementos.opcoes.vazio")}</p>
      )}
      {editar ? <NovaOpcao grupo={grupo} rotulo={t("cardapio.casa.complementos.opcoes.nova")} /> : null}
    </div>
  );

  return (
    <BlocoDaCasa
      id={`${id}-opcoes`}
      olho={t("cardapio.casa.complementos.opcoes.olho")}
      pergunta={t("cardapio.casa.complementos.opcoes.pergunta")}
      bloco="grupo-opcoes"
      aoFicarAVista={aoFicarAVista}
    >
      {corpo}
    </BlocoDaCasa>
  );
}
