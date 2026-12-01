import { useMemo, useState, type ReactNode } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Category, KitchenStation, Product } from "../../../../../lib/api";
import { MAIN_STORE_ID } from "../../../../../lib/brand-lens";
import { Button } from "../../../../../ui/components/Button";
import { useCasa } from "../../casa-contexto";
import { ChaveDeVenda, type TextosDaChave } from "../../pecas/ChaveDeVenda";
import { FolhaDaCategoria } from "../../pecas/FolhaDaCategoria";
import { PerguntaNoLugar } from "../../pecas/PerguntaNoLugar";
import { useGravacaoDoCampo } from "../../use-gravacao";
import { consequenciaDeDesligar, contasDaPraca } from "../producao/publico";
import { CabecaCompacta } from "./CabecaCompacta";
import { categoriaSemMarca, lojaDonaDaCategoria, posicaoEscrita, SEM_CATEGORIA, SEM_PRACA, type FatoDoProduto, type FolhaDaLista } from "./filtros";
import { GradeDeFotos } from "./ModoFotos";
import type { ListaDeProdutos } from "./use-produtos";

/*
 * A FOLHA DE PRODUTOS (conceito 4.2): uma folha por categoria (ou por praca,
 * com "Pracas" no indice), com a cabeca que gruda no topo da lista.
 *   - Categoria: a posicao na loja ("01"), o nome (que vira o botao "Pizzas
 *     Tradicionais" quando o indice sai), a contagem, "Em destaque", "Sem marca"
 *     e "Copia da Caserita", e a direita "Mudar a ordem" e "Editar categoria"
 *     (sem product.manage, "Ver a ordem" e "Ver categoria").
 *     Selecionando, as acoes viram "Selecionar os 12". Na 2a linha, o texto da
 *     categoria para o cliente.
 *   - Praca: o nome, a contagem, a chave "Ligada" (a chave da casa, sozinha:
 *     136 x 44, a palavra antes do trilho; desligar pergunta no lugar) e
 *     "Pausar os 12" (so quando quem monta a folha sabe rodar o lote).
 *   - Categoria vazia: "Nenhum produto em Sobremesas." com "Novo produto aqui",
 *     numa linha de 72.
 * Quando a cabeca gruda, a folha avisa: o celular segue a categoria.
 * Comentario sem acento (catraca de i18n).
 */

export type FolhaDeProdutosProps = {
  folha: FolhaDaLista;
  lista: ListaDeProdutos;
  modo: "lista" | "fotos";
  selecionando: boolean;
  marcados: ReadonlySet<string>;
  aoMarcar: (ids: readonly string[], marcado: boolean) => void;
  aVista: string | null;
  aoGrudar?: (folha: FolhaDaLista, grudou: boolean) => void;
  /** O indice do painel do nome (palco abaixo de 1124). */
  aoIr: (folha: FolhaDaLista) => void;
  /** A linha de criacao aberta nesta folha. */
  criacao?: ReactNode;
  aoCriarAqui?: (categoria: Category) => void;
  /** A linha de cada produto (o palco sabe a previa, a atual e o realce). */
  linha: (fato: FatoDoProduto) => ReactNode;
  /** "Pausar os 12" e "Voltar a vender os 12" da praca. */
  aoLoteDaPraca?: (acao: "pause" | "resume", produtos: readonly Product[], praca: KitchenStation | null) => void;
  /** O lote da praca em andamento. */
  loteDaPraca?: string | null;
};

function nomeDaFolha(folha: FolhaDaLista, t: (chave: string) => string): string {
  if (folha.id === SEM_CATEGORIA) return t("cardapio.casa.produtos.categoria.sem");
  if (folha.id === SEM_PRACA) return t("cardapio.casa.produtos.praca.sem");
  return folha.categoria?.name ?? folha.praca?.name ?? "";
}

/** A chave "Ligada" da praca, com a pergunta no lugar ao desligar. */
function ChaveDaPraca({ praca }: { praca: KitchenStation }) {
  const { t } = useTranslation();
  const { catalog, data } = useCasa();
  const [perguntando, setPerguntando] = useState(false);
  /* A recusa mora ao lado da chave, com "Tentar de novo" (o mesmo que a
     pergunta de saida roda, pela chave da falha). */
  const chave = useGravacaoDoCampo(catalog.errorOf("station", praca.id, "active"), `catalogo:station:${praca.id}:active`);
  const trocar = (ligar: boolean) =>
    chave.gravar(
      () =>
        catalog.patch(
          { entity: "station", id: praca.id, name: praca.name },
          { isActive: !ligar },
          { isActive: ligar },
          "active",
          { key: ligar ? "cardapio.casa.produtos.historico.pracaLigou" : "cardapio.casa.produtos.historico.pracaDesligou", params: { name: praca.name } },
        ),
      () => !catalog.isPending(praca.id),
    );
  const gravando = chave.gravacao?.estado === "gravando";
  const erro = chave.gravacao?.estado === "erro" ? (chave.gravacao.mensagem ?? t("cardapio.casa.comum.gravacao.naoSalvo")) : null;
  /* A pergunta e a da cabeca da praca na Producao (`stationOffEffect`), com
     as MESMAS contas (`contasDaPraca`): a ultima ligada esgota a loja; a
     padrao passa o papel adiante e os sem praca propria vao para a nova (nao
     param); a comum trava os dela. Conta a filial inteira, nunca o recorte da
     lista: com a pilula "Pausados" ou uma busca, desligar trava todos os que
     vendem na praca, e a frase diz isso. So conta com a pergunta aberta. */
  const contas = perguntando ? contasDaPraca(data, praca.id) : null;
  const frase = contas ? consequenciaDeDesligar(praca, data.stations, contas.vendendo, contas.soltos) : null;
  const consequencia = frase ? t(frase.key, frase.params) : undefined;
  /* A chave da casa (a mesma da venda, sozinha): "Ligada" fala em verde, "Desligada" fica suave. */
  const rotulos = useMemo<TextosDaChave>(
    () => ({
      vendendo: t("cardapio.casa.produtos.praca.ligada"),
      pausado: t("cardapio.casa.produtos.praca.desligada"),
      naoVende: t("cardapio.casa.produtos.praca.desligada"),
      vender: t("cardapio.casa.produtos.praca.ligar", { nome: praca.name }),
    }),
    [t, praca.name],
  );
  return (
    <>
      <span className="cda-pro-praca__chave">
        <ChaveDeVenda
          nome={praca.name}
          ligado={praca.isActive}
          modo="sozinha"
          gravacao={chave.gravacao}
          rotulos={rotulos}
          aoTrocar={(ligar) => {
            if (gravando) return;
            if (!ligar) setPerguntando(true);
            else void trocar(true);
          }}
        />
      </span>
      {erro ? (
        <span className="cda-pro-praca__erro" role="alert">
          <span>{erro}</span>
          <button type="button" className="cdf-field__retry cda-pro-praca__tentar" onClick={() => chave.tentar()}>
            <RefreshCw size={16} aria-hidden="true" />
            {t("cardapio.casa.comum.tentarDeNovo")}
          </button>
        </span>
      ) : null}
      {contas ? (
        <span className="cda-pro-praca__pergunta">
          <PerguntaNoLugar
            pergunta={t(contas.todasAsLojas ? "cardapio.casa.produtos.praca.perguntaTodas" : "cardapio.casa.produtos.praca.pergunta", { nome: praca.name })}
            consequencia={consequencia}
            manter={t("cardapio.casa.produtos.praca.manterLigada")}
            confirmar={t("cardapio.casa.produtos.praca.simDesligar")}
            perigo
            confirmando={gravando}
            aoManter={() => setPerguntando(false)}
            aoConfirmar={() => {
              void trocar(false).then(() => setPerguntando(false));
            }}
          />
        </span>
      ) : null}
    </>
  );
}

export function FolhaDeProdutos(props: FolhaDeProdutosProps) {
  const { folha, lista, modo, selecionando, marcados, aoMarcar, aVista, aoGrudar, aoIr, criacao, aoCriarAqui, linha, aoLoteDaPraca, loteDaPraca } = props;
  const { t } = useTranslation();
  const ctx = useCasa();
  const { pode, data } = ctx;
  const nome = nomeDaFolha(folha, t);
  const idDoNome = `cda-pro-folha-${folha.tipo}-${folha.id}`;
  const posicao = folha.tipo === "praca" ? "" : (() => {
    const lugar = lista.posicoes.get(folha.id);
    return lugar ? posicaoEscrita(lugar) : t("cardapio.casa.produtos.folha.semPosicao");
  })();
  const contagem = String(lista.filtrando ? folha.fatos.length : folha.total);
  const ids = folha.fatos.map((fato) => fato.produto.id);
  const todosMarcados = ids.length > 0 && ids.every((id) => marcados.has(id));

  /* O nome: o titulo, ou o botao do indice quando o indice sai (a consulta de conteiner escolhe). */
  const nomeDaCabeca = (
    <>
      <span className="cda-pro-folha__nome-larga">
        {folha.id === SEM_CATEGORIA ? <AlertTriangle className="cda-pro-folha__aviso" size={16} aria-hidden="true" /> : null}
        {nome}
      </span>
      <span className="cda-pro-folha__nome-compacta">
        <CabecaCompacta nome={nome} folhas={lista.folhas} posicoes={lista.posicoes} aVista={aVista} aoIr={aoIr} />
      </span>
    </>
  );

  let pilulas: ReactNode = null;
  let acoes: ReactNode = null;
  const categoria = folha.categoria;
  if (folha.tipo === "categoria" && categoria) {
    const dona = pode.marcas && lista.todasAsMarcas ? lojaDonaDaCategoria(categoria, data.lens.brands) : null;
    /* A lente traz a loja principal na lista: marca de verdade e a outra. */
    const temMarcas = data.lens.brands.some((loja) => loja.id !== MAIN_STORE_ID);
    const semMarca = pode.marcas && categoriaSemMarca(categoria, temMarcas);
    if (categoria.isFeatured || semMarca || dona) {
      pilulas = (
        <>
          {categoria.isFeatured ? <span className="cdk-pill">{t("cardapio.casa.produtos.folha.destaque")}</span> : null}
          {semMarca ? <span className="cdk-pill">{t("cardapio.casa.produtos.folha.semMarca")}</span> : null}
          {dona ? <span className="cdk-pill">{t("cardapio.casa.produtos.folha.copiaDe", { loja: dona })}</span> : null}
        </>
      );
    }
  }
  if (selecionando && ids.length) {
    acoes = (
      <Button variant="ghost" className="cda-pro-folha__selecionar" data-inv="A14 T12" onClick={() => aoMarcar(ids, !todosMarcados)}>
        {todosMarcados ? t("cardapio.casa.produtos.folha.desmarcarOs", { count: ids.length }) : t("cardapio.casa.produtos.folha.selecionarOs", { count: ids.length })}
      </Button>
    );
  } else if (folha.tipo === "categoria" && categoria) {
    /* Sem product.manage, "Mudar a ordem" e "Editar categoria" viram "Ver a
       ordem" e "Ver categoria" (conceito 4.11: "Editar" vira "Ver" em toda a
       tela) e levam as mesmas paginas, que abrem em leitura: quem so ve
       tambem chega a numeracao real da loja e a categoria. */
    acoes = (
      <>
        <Button variant="ghost" className="cda-pro-folha__ordem" onClick={() => ctx.ir({ pagina: "ordem", categoria: categoria.id }, { chegada: { veioDe: "produtos" } })}>
          {pode.editar ? t("cardapio.casa.produtos.folha.mudarOrdem") : t("cardapio.casa.produtos.folha.verOrdem")}
        </Button>
        <Button variant="ghost" className="cda-pro-folha__editar" onClick={() => ctx.ir({ area: "categorias", categoria: categoria.id }, { chegada: { veioDe: "produtos" } })}>
          {pode.editar ? t("cardapio.casa.produtos.folha.editarCategoria") : t("cardapio.casa.produtos.folha.verCategoria")}
        </Button>
      </>
    );
  } else if (folha.tipo === "praca" && pode.editar) {
    /* O lote da praca e sobre o que a lista mostra ("Pausar os 12" diz o
       numero); a pergunta da chave conta a praca inteira (`ChaveDaPraca`). */
    const vendem = folha.fatos.filter((fato) => fato.venda === "vendendo").map((fato) => fato.produto);
    const pausados = folha.fatos.filter((fato) => fato.venda === "pausado").map((fato) => fato.produto);
    const praca = folha.praca;
    /* "Pausar os 12" so com quem saiba rodar o lote: nunca um botao que nao faz nada. */
    acoes = (
      <span className="cda-pro-praca" data-inv="K2 6.disponibilidade 6.pausar">
        {praca ? <ChaveDaPraca praca={praca} /> : null}
        {aoLoteDaPraca && vendem.length ? (
          <Button
            variant="ghost"
            className="cda-pro-praca__pausar"
            state={loteDaPraca === folha.id ? "loading" : "idle"}
            onClick={() => aoLoteDaPraca("pause", vendem, praca)}
          >
            {t("cardapio.casa.produtos.praca.pausarOs", { count: vendem.length })}
          </Button>
        ) : aoLoteDaPraca && pausados.length ? (
          <Button
            variant="ghost"
            className="cda-pro-praca__pausar"
            state={loteDaPraca === folha.id ? "loading" : "idle"}
            onClick={() => aoLoteDaPraca("resume", pausados, praca)}
          >
            {t("cardapio.casa.produtos.praca.voltarOs", { count: pausados.length })}
          </Button>
        ) : null}
      </span>
    );
  }

  const vazia = !folha.fatos.length && !lista.filtrando;
  /* As linhas da folha tem uma altura so (a da mais alta: o nome e a 2a linha
     quebram e nunca cortam); com a linha de criacao no topo, ela fica na
     propria altura e as linhas dos produtos se igualam embaixo dela. A folha
     tem o tamanho do que a categoria tem: nao se compara com as outras folhas
     ("propria"), mas as linhas e os ladrilhos dentro dela sim (a regua de
     simetria da bancada confere). */
  const igual = modo === "lista" && !vazia;
  const classe = !igual ? "cda-pro-folha" : criacao ? "cda-pro-folha cda-pro-folha--igual cda-pro-folha--criando" : "cda-pro-folha cda-pro-folha--igual";
  return (
    <div className={classe} data-simetria="propria">
      <FolhaDaCategoria
        id={idDoNome}
        posicao={posicao}
        nome={nomeDaCabeca}
        contagem={contagem}
        pilulas={pilulas}
        acoes={acoes}
        texto={folha.tipo === "categoria" ? (categoria?.publicNote ?? null) : null}
        categoria={folha.tipo === "categoria" ? folha.id : undefined}
        aoGrudar={aoGrudar ? (grudou) => aoGrudar(folha, grudou) : undefined}
      >
        {criacao}
        {vazia ? (
          <div className="cda-pro-vazia" data-inv="A12 A12.categoria-vazia">
            <span className="cda-pro-vazia__texto">{t("cardapio.casa.produtos.folha.vazia", { nome })}</span>
            {categoria && pode.editar && aoCriarAqui && !criacao ? (
              <Button variant="ghost" className="cda-pro-vazia__criar" onClick={() => aoCriarAqui(categoria)}>
                {t("cardapio.casa.produtos.folha.novoAqui")}
              </Button>
            ) : null}
          </div>
        ) : modo === "fotos" ? (
          <GradeDeFotos fatos={folha.fatos} />
        ) : (
          folha.fatos.map((fato) => linha(fato))
        )}
      </FolhaDaCategoria>
    </div>
  );
}
