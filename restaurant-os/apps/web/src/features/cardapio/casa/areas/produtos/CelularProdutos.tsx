import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { KitchenStation, Product } from "../../../../../lib/api";
import { useCasa } from "../../casa-contexto";
import { semMovimento } from "../../movimento/voo";
import { BarraDeProdutos } from "./BarraDeProdutos";
import { RASCUNHO_DO_ABERTO, type FatoDoProduto, type FolhaDaLista } from "./filtros";
import { FolhaDeProdutos } from "./FolhaDeProdutos";
import { LinhaDoProduto } from "./LinhaDoProduto";
import { LinhaDosFiltros } from "./LinhaDosFiltros";
import { AvisoNaLinha, LoteDeProdutos, type AvisoDaLista } from "./LoteDeProdutos";
import { VAZIO_DA_PILULA } from "./textos";
import { useLote } from "./use-lote";
import { serieDaFolha, useBuscaEPainel, useListaDeProdutos, useNomeDaSerie } from "./use-produtos";
import "./produtos.css";

/*
 * PRODUTOS NA CAMADA 2 DO CELULAR (conceito 9, janela ate 767). A casca
 * desenha a cabeca ("Cardapio", o nome, a pergunta e "Ver como o cliente
 * ve"); aqui mora o conteudo: a busca, as 4 pilulas em duas fileiras de 2,
 * "Filtrar e ordenar" e "Selecionar", e as folhas por categoria com a linha
 * de dois andares (em cima a foto, o nome e o preco em leitura; embaixo a
 * chave a esquerda, "Trocar foto" e "Editar" a direita; de 320 a 415 os dois
 * botoes descem para um 3o andar). O preco muda dentro do produto. A pagina
 * rola; a barra do lote fica presa embaixo.
 *   - Com "Pracas" (o indice do nome da folha), a cabeca de cada praca tem a
 *     chave e "Pausar os 12", que roda o lote como no palco.
 *   - A busca e os filtros moram na casa enquanto ela vive, e a volta do
 *     produto rola ate a linha de onde se veio, como no palco.
 * Comentario sem acento (catraca de i18n).
 */

function seletorDoProduto(id: string): string {
  const escapado = typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(id) : id.replace(/["\\]/g, "");
  return `[data-produto="${escapado}"]`;
}

export default function CelularProdutos() {
  const { t } = useTranslation();
  const ctx = useCasa();
  const { coluna, data, chegada, campos } = ctx;
  const { busca, setBusca, painel, setPainel } = useBuscaEPainel();
  const lista = useListaDeProdutos(busca, painel);
  const lote = useLote(lista);
  const nomeDaSerie = useNomeDaSerie(lista, painel, busca);
  const [aviso, setAviso] = useState<AvisoDaLista | null>(null);
  const [loteDaPraca, setLoteDaPraca] = useState<string | null>(null);

  const { marcar: marcarNoCelular, marca } = coluna;
  const tocou = useCallback(
    (alvo: EventTarget | null) => {
      const no = alvo as Partial<Element> | null;
      if (!no || typeof no.closest !== "function") return;
      const id = no.closest<HTMLElement>("[data-produto]")?.dataset.produto;
      if (!id || (marca?.tipo === "produto" && marca.produto === id)) return;
      marcarNoCelular({ tipo: "produto", produto: id });
    },
    [marca, marcarNoCelular],
  );

  const irNaFolha = useCallback((folha: FolhaDaLista) => {
    const secao = document.getElementById(`cda-pro-folha-${folha.tipo}-${folha.id}`)?.closest("section");
    if (secao && typeof secao.scrollIntoView === "function") secao.scrollIntoView({ block: "start", behavior: semMovimento() ? "auto" : "smooth" });
  }, []);

  /* Voltando do produto: a pagina rola ate a linha de onde se veio, que vira a atual. */
  const [abertoAntes] = useState(() => campos.lerRascunho(RASCUNHO_DO_ABERTO) ?? null);
  useEffect(() => {
    campos.guardarRascunho(RASCUNHO_DO_ABERTO, undefined);
  }, [campos]);
  const realcar = chegada.realcar?.produto ?? null;
  const voltaDe = realcar ?? abertoAntes;
  const temDados = data.hasData;
  useEffect(() => {
    if (!voltaDe || !temDados) return;
    const linha = document.querySelector<HTMLElement>(`.cda-pro-celular ${seletorDoProduto(voltaDe)}`);
    if (linha && typeof linha.scrollIntoView === "function") linha.scrollIntoView({ block: "nearest", behavior: "auto" });
    marcarNoCelular({ tipo: "produto", produto: voltaDe });
  }, [voltaDe, temDados, marcarNoCelular]);

  const aoPorDeVolta = useCallback((produto: Product, voltou: boolean, motivo: string | null) => {
    if (voltou) setAviso({ tipo: "deVolta", produto: produto.id });
    else if (motivo) setAviso({ tipo: "recusado", texto: motivo });
  }, []);

  /* "Pausar os 12" e "Voltar a vender os 3" da praca: o mesmo lote do palco. */
  const { executar } = lote;
  const aoLoteDaPraca = useCallback(
    (acao: "pause" | "resume", produtos: readonly Product[], praca: KitchenStation | null) => {
      if (loteDaPraca) return;
      setLoteDaPraca(praca?.id ?? null);
      void executar(acao, produtos).then((feito) => {
        setLoteDaPraca(null);
        if (feito) setAviso({ tipo: "lote", resultado: feito.resultado });
      });
    },
    [executar, loteDaPraca],
  );

  const atual = marca?.tipo === "produto" ? marca.produto : null;
  const linhaDe = (folha: FolhaDaLista) => {
    const serie = serieDaFolha(folha, lista, nomeDaSerie);
    return (fato: FatoDoProduto) => {
      const id = fato.produto.id;
      return (
        <LinhaDoProduto
          key={id}
          produto={fato.produto}
          fato={fato}
          achado={lista.achados.get(id) ?? null}
          lojas={lista.lojasDe(fato.produto)}
          precosNoCanal={lista.precosNoCanal(fato.produto)}
          marcando={lote.selecionando ? { marcado: lote.marcados.has(id), aoMarcar: (marcado) => lote.marcar([id], marcado) } : null}
          atual={atual === id}
          serie={serie}
          realce={realcar === id ? (chegada.realcar?.entradas ?? null) : null}
          trocaSeca={ctx.bulk.busy !== null}
          aoPorDeVolta={aoPorDeVolta}
          celular
        />
      );
    };
  };

  let vazio: ReactNode = null;
  if (data.hasData && !lista.visiveis.length) {
    const texto = lista.termo
      ? t("cardapio.casa.produtos.busca.nada", { termo: busca.trim() })
      : !lista.produtos.length
        ? t("cardapio.casa.produtos.vazio.titulo")
        : lista.pilula !== "tudo"
          ? t(VAZIO_DA_PILULA[lista.pilula])
          : t("cardapio.casa.produtos.vazio.filtros");
    vazio = (
      <p className="cda-pro-nada__texto" role="status">
        {texto}
      </p>
    );
  }

  return (
    <div
      className="cda-pro-celular"
      data-casa-area="produtos"
      onPointerDownCapture={(evento) => tocou(evento.target)}
      onFocusCapture={(evento) => tocou(evento.target)}
    >
      <BarraDeProdutos
        lista={lista}
        busca={busca}
        aoBuscar={setBusca}
        painel={painel}
        aoMudarPainel={setPainel}
        aoSelecionar={lote.entrar}
        celular
      />
      <LinhaDosFiltros lista={lista} painel={painel} aoMudar={setPainel} />
      {aviso ? (
        <div className="cda-pro-aviso" role="status">
          <AvisoNaLinha aviso={aviso} lista={lista} />
        </div>
      ) : null}
      {vazio}
      <div className="cda-pro-celular__folhas">
        {lista.folhas.map((folha) => (
          <FolhaDeProdutos
            key={`${folha.tipo}:${folha.id}`}
            folha={folha}
            lista={lista}
            modo="lista"
            selecionando={lote.selecionando}
            marcados={lote.marcados}
            aoMarcar={lote.marcar}
            aVista={null}
            aoIr={irNaFolha}
            linha={linhaDe(folha)}
            aoLoteDaPraca={aoLoteDaPraca}
            loteDaPraca={loteDaPraca}
          />
        ))}
      </div>
      {lote.selecionando ? (
        <div className="cda-pro-celular__pe">
          <LoteDeProdutos lista={lista} lote={lote} />
        </div>
      ) : null}
    </div>
  );
}
