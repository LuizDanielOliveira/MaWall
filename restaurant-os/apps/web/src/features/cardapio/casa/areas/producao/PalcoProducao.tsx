import { useCallback, useMemo, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "../../../../../ui/components/Button";
import { EmptyState } from "../../../../../ui/components/EmptyState";
import { useListFlip } from "../../../hooks/use-list-flip";
import { useCasa } from "../../casa-contexto";
import { CasaPalco } from "../../casa-pecas";
import { areaDe } from "../../casa-registro";
import { LugarGuardado } from "../../pecas/LugarGuardado";
import { BandejaDaPraca } from "./BandejaDaPraca";
import { useChegadaDaPraca } from "./chegada-da-praca";
import { LoteDaProducao } from "./LoteDaProducao";
import { NovaPraca } from "./NovaPraca";
import { pracasDosMarcados } from "./perguntas";
import { useBandejaDeCriacao, useBandejas } from "./use-producao";
import "./producao.css";

/*
 * PRODUCAO (conceito 4.7): "Producao" - "Quem prepara cada produto e em
 * quanto tempo?", com "Selecionar" (fantasma) e o dourado "Nova praca". O
 * dourado so muda de dono para a tarefa local (conceito 4.0): o lider recua
 * para tonal enquanto o lote esta aberto (o aplicar do lote e o dourado da
 * vez). A pergunta de mudar a praca padrao confirma em tonal (o confirmar
 * sem perigo da PerguntaNoLugar): com ela aberta o lider continua dourado. A
 * nota diz a regra da padrao e do tempo. As bandejas por praca ficam lado a
 * lado como as colunas da Tela de Tudo quando a linha de cada uma cabe em
 * dois andares (bandeja de 22,625rem: a 1920, ate 3 de 375; a 1366
 * recolhida, 2 de 464); com mais do que isso (4 ou mais a 1920, 3 ou mais a
 * 1366), viram secoes empilhadas numa rolagem, com a cabeca de cada praca
 * grudada (a consulta de conteiner da area decide, producao.css). "Sem praca
 * propria" vem no fim, so quando existe; a praca nova abre a bandeja
 * tracejada de criacao no fim da fileira, como mais uma bandeja do quadro
 * (conta na grade lado a lado), e o foco no nome a traz a vista. A bandeja
 * aberta mora na casa nesta visita (`useBandejaDeCriacao`): a largura que
 * troca a arvore (o palco e o celular) a traz de volta aberta, com o nome e
 * a recusa.
 * A linha tocada vira a atual e a coluna imprime a comanda dela (cena 5); a
 * linha que muda de praca viaja ate a outra bandeja (o FLIP da casa).
 * A busca chega numa praca pelo foco "producao.nome:ID": a cabeca dela abre
 * e a bandeja vem a vista (`useChegadaDaPraca`); a casa foca o Nome.
 * Comentario sem acento (catraca de i18n).
 */

export default function PalcoProducao() {
  const { t } = useTranslation();
  const { coluna, pode, data, chegada } = useCasa();
  const area = areaDe("producao");
  const { bandejas, pracas, filial } = useBandejas();
  const { criando, restaurada, abrir: abrirCriacao, fechar: fecharCriacao } = useBandejaDeCriacao();
  const [selecionando, setSelecionando] = useState(false);
  const [marcados, setMarcados] = useState<ReadonlySet<string>>(() => new Set());
  const [aberta, setAberta] = useState<string | null>(null);
  const quadro = useRef<HTMLDivElement | null>(null);
  useChegadaDaPraca(chegada, bandejas, setAberta, quadro);

  /* A assinatura do FLIP: quem esta em cada bandeja (mudar de praca anima; reler nao). */
  const assinatura = bandejas.map((bandeja) => `${bandeja.id}:${bandeja.produtos.map((produto) => produto.id).join(",")}`).join("|");
  useListFlip(quadro, assinatura, String(bandejas.length));

  const todosOsProdutos = useMemo(() => bandejas.flatMap((bandeja) => bandeja.produtos), [bandejas]);
  const produtosMarcados = useMemo(() => todosOsProdutos.filter((produto) => marcados.has(produto.id)), [todosOsProdutos, marcados]);
  const marcadosPorPraca = useMemo(() => pracasDosMarcados(bandejas, marcados), [bandejas, marcados]);

  const marcar = useCallback((ids: readonly string[], marcado: boolean) => {
    setMarcados((antes) => {
      const depois = new Set(antes);
      for (const id of ids) {
        if (marcado) depois.add(id);
        else depois.delete(id);
      }
      return depois;
    });
  }, []);
  const sairDoLote = () => {
    setMarcados(new Set());
    setSelecionando(false);
  };

  /* A linha tocada: a coluna imprime a comanda dela (a cena 5 da coluna). */
  const { marcar: marcarNaColuna, marca } = coluna;
  const tocou = useCallback(
    (alvo: EventTarget | null) => {
      const no = alvo as Partial<Element> | null;
      if (!no || typeof no.closest !== "function") return;
      const id = no.closest<HTMLElement>("[data-produto]")?.dataset.produto;
      if (!id || (marca?.tipo === "produto" && marca.produto === id)) return;
      marcarNaColuna({ tipo: "produto", produto: id });
    },
    [marca, marcarNaColuna],
  );
  const atual = marca?.tipo === "produto" ? marca.produto : null;

  const semNenhuma = data.hasData && !pracas.length;
  /* O lote aberto e a tarefa local com o dourado da vez: o lider recua para tonal. */
  const lider = selecionando ? "secondary" : "primary";
  const direita =
    pode.editar && !semNenhuma ? (
      <>
        <Button variant="ghost" className="cda-prd-cabeca-da-area__selecionar" aria-pressed={selecionando} data-inv="T12.mudar-praca" onClick={() => (selecionando ? sairDoLote() : setSelecionando(true))}>
          {t("cardapio.casa.producao.cabeca.selecionar")}
        </Button>
        <Button
          variant={lider}
          className="cda-prd-cabeca-da-area__nova"
          iconLeft={<Plus size={16} aria-hidden="true" />}
          aria-expanded={criando}
          data-inv="8.criar L4"
          onClick={() => {
            if (criando) document.querySelector<HTMLInputElement>('[data-campo="producao.nova"]')?.focus();
            else abrirCriacao();
          }}
        >
          {t("cardapio.casa.producao.cabeca.nova")}
        </Button>
      </>
    ) : undefined;

  return (
    <CasaPalco
      id="cda-prd-titulo"
      area={area.id}
      tom={area.tom}
      titulo={t(area.rotulo)}
      pergunta={t(area.pergunta)}
      direita={direita}
      verComoOClienteVe={{ rotulo: t("cardapio.casa.verComoOClienteVe"), aoAbrir: () => coluna.setRecolhida(false) }}
    >
      <div className="cda-prd-area" data-inv="V7.pracas">
        <div className="cda-prd-topo">
          <div className="cdk-note cda-prd-nota">
            <div className="cdk-note__text">
              <p data-inv="L1">{t("cardapio.casa.producao.nota")}</p>
              <p>{t("cardapio.casa.producao.ajudaTempo")}</p>
            </div>
          </div>
          {!pode.editar ? <p className="cda-prd-leitura">{t("cardapio.casa.estado.soLeitura")}</p> : null}
          {selecionando ? (
            <LoteDaProducao
              marcados={produtosMarcados}
              pracas={pracas}
              pracasDosMarcados={marcadosPorPraca.nomes}
              aoLimpar={sairDoLote}
              aoTerminar={(manter) => setMarcados(new Set(manter))}
            />
          ) : null}
        </div>
        {!data.hasData ? (
          <div className="cda-prd-guardado">
            <LugarGuardado forma="cartoes" />
          </div>
        ) : semNenhuma && !criando ? (
          <div className="cda-prd-nada">
            <EmptyState
              title={t("cardapio.casa.producao.vazio.titulo")}
              description={t("cardapio.casa.producao.vazio.texto")}
              actions={
                pode.editar ? (
                  <Button variant="primary" iconLeft={<Plus size={16} aria-hidden="true" />} data-inv="8.criar L4" onClick={abrirCriacao}>
                    {t("cardapio.casa.producao.cabeca.nova")}
                  </Button>
                ) : undefined
              }
            />
          </div>
        ) : (
          <div
            ref={quadro}
            className="cda-prd-quadro"
            role="group"
            aria-label={t("cardapio.casa.producao.quadro")}
            data-bandejas={bandejas.length + (criando ? 1 : 0)}
            onPointerDownCapture={(evento) => tocou(evento.target)}
            onFocusCapture={(evento) => tocou(evento.target)}
          >
            {bandejas.map((bandeja, indice) => (
              <BandejaDaPraca
                key={bandeja.id}
                bandeja={bandeja}
                pracas={pracas}
                filial={filial}
                indice={bandeja.tipo === "praca" ? indice : -1}
                total={pracas.length}
                aberta={aberta === bandeja.id}
                aoAbrir={(abrir) => setAberta(abrir ? bandeja.id : null)}
                selecionando={selecionando}
                marcados={marcados}
                aoMarcar={marcar}
                atual={atual}
              />
            ))}
            {criando ? <NovaPraca restaurada={restaurada} aoFechar={fecharCriacao} aoCriar={() => undefined} /> : null}
          </div>
        )}
      </div>
    </CasaPalco>
  );
}
