import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ArrowUpRight, ChevronRight, Search, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "../../../../ui/components/Button";
import { useCasa, type CasaTexto } from "../casa-contexto";
import { ATALHOS_PARA_FORA, enderecoDoAtalho, type AtalhoId } from "../casa-fora";
import { AREAS } from "../casa-registro";
import {
  buscar,
  chegadaAoCampo,
  conexaoDoAtalho,
  conexaoDoPreco,
  fraseDaEscolha,
  idaDaBusca,
  montarIndice,
  produtosParaEscolher,
  type CampoDoProduto,
  type GrupoDaBusca,
  type ItemDaBusca,
  type TextoDaBusca,
} from "./busca";
import "./busca.css";

/*
 * A BUSCA DO TRILHO, "Buscar no cardapio" (conceito 4.10 e 9), sobre o palco:
 * a camada `cdk-index` do kit (z 4, raio 24; no celular, a tela inteira), a
 * cabeca com o titulo, o campo de 44 e "Fechar", e os grupos com o
 * micro-rotulo: as partes do cardapio, PRODUTOS, SABORES, COMPLEMENTOS,
 * CATEGORIAS, PRACAS, NO PRODUTO e EM OUTRAS TELAS, itens de 44 em duas
 * colunas (uma no celular), o nome e onde esta. Antes de digitar, os 7
 * destinos e a lista inteira de EM OUTRAS TELAS, cada atalho com a seta e o
 * caminho, e o `data-inv-fora` dele. A conta e o roteamento moram em
 * busca.ts (puro).
 *
 * So busca: digitar nunca muda nada. Enter abre o primeiro resultado (o que
 * tem o anel neutro), no destino dele, com o foco no lugar certo: e o mesmo
 * toque no item (o Enter clica nele). Cada item diz o que abre em
 * `data-busca` (o id do item: "produto:ID", "sabor:CHAVE", "fora:ATALHO"),
 * que a bancada e os testes leem. Um campo do produto com o produto
 * aberto leva a parte e ao campo; sem produto, a busca pede o produto no
 * lugar ("Escolha o produto. A ficha tecnica fica em Custo e nota fiscal."):
 * o campo fica com o foco, a lista mostra os produtos e escolher um abre o
 * produto na parte certa. Setas andam pelos itens; "/" volta ao campo; Esc e
 * "Fechar" fecham e o foco volta a quem abriu. No celular a camada cobre a
 * tela: o foco fica preso nela.
 * Pedaco sob demanda (o CardapioCasa a carrega por `retryableLazyComponent`):
 * nada daqui entra na abertura da casa.
 * Comentario sem acento (catraca de i18n).
 */

const ROTULO_DO_GRUPO: Readonly<Record<GrupoDaBusca, string>> = {
  partes: "cardapio.casa.busca.grupo.partes",
  produtos: "cardapio.casa.busca.grupo.produtos",
  sabores: "cardapio.casa.busca.grupo.sabores",
  complementos: "cardapio.casa.busca.grupo.complementos",
  categorias: "cardapio.casa.busca.grupo.categorias",
  pracas: "cardapio.casa.busca.grupo.pracas",
  noProduto: "cardapio.casa.busca.grupo.noProduto",
  fora: "cardapio.casa.emOutrasTelas",
};

/*
 * O que cada atalho de "EM OUTRAS TELAS" cumpre no inventario (conceito 8:
 * "busca" nas linhas de onda fora), depois do id do atalho (o teste de rota e
 * a bancada leem o primeiro).
 */
type PortaFora = { "data-inv-fora": string };
const PORTAS_FORA: Readonly<Partial<Record<AtalhoId, PortaFora>>> = {
  horario: { "data-inv-fora": "horario 12.horario V7.horario" },
  destaques: { "data-inv-fora": "destaques V7.banners 12.peca" },
  jeitoDeMostrar: { "data-inv-fora": "jeitoDeMostrar V7.jeito" },
  cupons: { "data-inv-fora": "cupons" },
  clube: { "data-inv-fora": "clube V7.clube" },
  separarMarca: { "data-inv-fora": "separarMarca 12.separar V7.separar" },
  estoque: { "data-inv-fora": "estoque 9.cadastro" },
  cardapioEstoque: { "data-inv-fora": "cardapioEstoque" },
  esgotarPorInsumo: { "data-inv-fora": "esgotarPorInsumo 6.esgotar V7.insumo-esgota" },
  notaFiscal: { "data-inv-fora": "notaFiscal P4 9.codigos-categoria V7.fiscal-categoria" },
  vinculoIfood: { "data-inv-fora": "vinculoIfood 11.vinculo V7.vinculo" },
  itensRetidos: { "data-inv-fora": "itensRetidos" },
  divergencias: { "data-inv-fora": "divergencias 11.divergencias V7.divergencias" },
  divulgar: { "data-inv-fora": "divulgar" },
};

/** O alvo do teclado que digita (a tecla "/" ai e letra). */
function digita(alvo: EventTarget | null): boolean {
  const no = alvo as Partial<HTMLElement> | null;
  if (!no || typeof no.closest !== "function") return false;
  return Boolean(no.isContentEditable) || Boolean(no.closest("input, textarea, select"));
}

export default function BuscaDoCardapio({ termoInicial = "" }: { termoInicial?: string }) {
  const { t } = useTranslation();
  const { data, pode, lugar, ir, abrirProduto, campos, busca, conexoes, lojaDaLente, largura } = useCasa();
  const [termo, setTermo] = useState(termoInicial);
  const [escolhendo, setEscolhendo] = useState<CampoDoProduto | null>(null);
  /* Quem abriu a busca (o botao do trilho, o campo do "/"): o foco volta a ele no Esc e no "Fechar". */
  const [quemAbriu] = useState<Element | null>(() => (typeof document === "undefined" ? null : document.activeElement));
  const raiz = useRef<HTMLDivElement | null>(null);
  const campo = useRef<HTMLInputElement | null>(null);
  const id = useId();
  const idDoTitulo = `${id}-titulo`;
  const idDaFrase = `${id}-frase`;

  useEffect(() => {
    campo.current?.focus();
  }, []);
  /* Pedir a busca de novo com um termo (quem chama `busca.abrir(termo)` com ela aberta) troca o termo. */
  useEffect(() => {
    if (!termoInicial) return;
    setTermo(termoInicial);
    setEscolhendo(null);
  }, [termoInicial]);

  const traduzir = useCallback((texto: CasaTexto) => t(texto.key, texto.params), [t]);
  const naLoja = data.lens.activeBrandId !== null;
  const indice = useMemo(
    () =>
      montarIndice(
        {
          areas: AREAS,
          produtos: data.products,
          categorias: data.categories,
          pracas: data.stations,
          gruposPorId: data.groupsById,
          naLoja,
          pode: { verEstoque: pode.verEstoque, verConfig: pode.verConfig, editarConfig: pode.editarConfig },
        },
        traduzir,
      ),
    [data.products, data.categories, data.stations, data.groupsById, naLoja, pode.verEstoque, pode.verConfig, pode.editarConfig, traduzir],
  );
  const resultado = useMemo(() => (escolhendo ? produtosParaEscolher(indice, termo) : buscar(indice, termo)), [indice, termo, escolhendo]);

  const escrito = termo.replace(/\s+/g, " ").trim();
  const atalhoConexao = conexaoDoAtalho(conexoes, lojaDaLente, data.lens.enabled);
  const precoConexao = conexaoDoPreco(conexoes, lojaDaLente, data.lens.enabled);
  const produtoAberto = lugar.pagina === "produto" ? lugar.produto : null;
  const achados = (resultado.grupos.find((grupo) => grupo.grupo === "produtos")?.itens ?? []).flatMap((item) =>
    item.alvo.tipo === "produto" ? [item.alvo.produto] : [],
  );
  const primeiro = escrito ? resultado.primeiro : null;
  const celular = largura === "celular";

  const escrever = (texto: TextoDaBusca) => ("nome" in texto ? texto.nome : t(texto.key, texto.params));

  const voltarAoCampo = () => campo.current?.focus();

  /* Sem quem abriu (o "/" com o foco solto no corpo da pagina), o foco vai ao botao do trilho. */
  const fecharEVoltar = () => {
    const volta =
      quemAbriu instanceof HTMLElement && quemAbriu !== document.body && quemAbriu.isConnected && !raiz.current?.contains(quemAbriu)
        ? quemAbriu
        : document.querySelector<HTMLElement>('[data-barra="trilho"]');
    busca.fechar();
    volta?.focus({ preventScroll: true });
  };

  /* O produto escolhido para o campo pedido: abre na parte certa, e o campo recebe o foco quando aparecer. */
  const abrirNoCampo = (produto: string, pedido: CampoDoProduto) => {
    const chegada = chegadaAoCampo(pedido, produto, precoConexao);
    abrirProduto(produto, chegada.bloco ? { bloco: chegada.bloco } : undefined);
    if (chegada.foco) campos.focar(chegada.foco);
    busca.fechar();
  };

  const abrir = (item: ItemDaBusca) => {
    if (escolhendo) {
      if (item.alvo.tipo === "produto") abrirNoCampo(item.alvo.produto, escolhendo);
      return;
    }
    const ida = idaDaBusca(item.alvo, {
      produtoAberto,
      achados,
      nomeDaSerie: t("cardapio.casa.busca.serie", { termo: escrito }),
      conexaoDoPreco: precoConexao,
      conexaoDoAtalho: atalhoConexao,
    });
    if (ida.tipo === "fora") return;
    if (ida.tipo === "escolher") {
      setEscolhendo(ida.campo);
      setTermo("");
      voltarAoCampo();
      return;
    }
    if (ida.tipo === "ir") ir(ida.destino, ida.chegada ? { chegada: ida.chegada } : undefined);
    else if (ida.tipo === "produto") abrirProduto(ida.produto, ida.serie ? { serie: ida.serie } : undefined);
    else {
      if (ida.bloco) ir({ bloco: ida.bloco });
      if (ida.foco) campos.focar(ida.foco);
    }
    busca.fechar();
  };

  /* O Enter e o toque no primeiro item (o atalho para fora navega como link). */
  const abrirOPrimeiro = () => {
    if (!primeiro) return;
    raiz.current?.querySelector<HTMLElement>("[data-busca-primeiro]")?.click();
  };

  const voltarABusca = () => {
    setEscolhendo(null);
    setTermo("");
    voltarAoCampo();
  };

  /* No celular a camada cobre a tela: o Tab da a volta dentro dela. */
  const prenderOFoco = (evento: KeyboardEvent<HTMLDivElement>) => {
    const focaveis = [...(raiz.current?.querySelectorAll<HTMLElement>("input, button, a[href]") ?? [])];
    const primeiroFocavel = focaveis[0];
    const ultimoFocavel = focaveis[focaveis.length - 1];
    if (!primeiroFocavel || !ultimoFocavel) return;
    const ativo = document.activeElement;
    if (evento.shiftKey && ativo === primeiroFocavel) {
      evento.preventDefault();
      ultimoFocavel.focus();
    } else if (!evento.shiftKey && ativo === ultimoFocavel) {
      evento.preventDefault();
      primeiroFocavel.focus();
    }
  };

  const teclar = (evento: KeyboardEvent<HTMLDivElement>) => {
    if (evento.key === "Escape") {
      evento.preventDefault();
      evento.stopPropagation();
      fecharEVoltar();
      return;
    }
    const alvo = evento.target;
    const noCampo = alvo === campo.current;
    if (evento.key === "/" && !evento.ctrlKey && !evento.metaKey && !evento.altKey && !digita(alvo)) {
      evento.preventDefault();
      voltarAoCampo();
      return;
    }
    if (evento.key === "ArrowDown" || evento.key === "ArrowUp") {
      const itens = [...(raiz.current?.querySelectorAll<HTMLElement>(".cda-bus-item") ?? [])];
      if (!itens.length) return;
      if (noCampo) {
        if (evento.key === "ArrowDown") {
          evento.preventDefault();
          itens[0].focus();
        }
        return;
      }
      const agora = itens.findIndex((item) => item === alvo);
      if (agora < 0) return;
      evento.preventDefault();
      const proximo = agora + (evento.key === "ArrowDown" ? 1 : -1);
      if (proximo < 0) voltarAoCampo();
      else itens[Math.min(proximo, itens.length - 1)].focus();
      return;
    }
    if (evento.key === "Tab" && celular) prenderOFoco(evento);
  };

  const linha = (item: ItemDaBusca) => {
    const ehPrimeiro = item === primeiro;
    const classe = ehPrimeiro ? "cdk-index__item cda-bus-item cda-bus-item--primeiro" : "cdk-index__item cda-bus-item";
    const corpo = (
      <>
        <strong className="cda-bus-nome">{escrever(item.nome)}</strong>
        <small className="cda-bus-onde">{escrever(item.onde)}</small>
      </>
    );
    if (item.alvo.tipo === "fora") {
      const atalho = item.alvo.atalho;
      return (
        <a
          className={classe}
          href={enderecoDoAtalho(ATALHOS_PARA_FORA[atalho], atalhoConexao)}
          data-busca={item.id}
          data-busca-primeiro={ehPrimeiro ? "" : undefined}
          {...(PORTAS_FORA[atalho] ?? { "data-inv-fora": atalho })}
        >
          {corpo}
          <ArrowUpRight size={16} aria-hidden="true" />
        </a>
      );
    }
    return (
      <button type="button" className={classe} data-busca={item.id} data-busca-primeiro={ehPrimeiro ? "" : undefined} onClick={() => abrir(item)}>
        {corpo}
        <ChevronRight size={16} aria-hidden="true" />
      </button>
    );
  };

  /* O que o leitor de tela ouve: a frase do "Escolha o produto" quando ela chega; depois, a cada termo,
     quantos achou ou a frase do vazio. */
  const vazio = Boolean(escrito) && data.hasData && resultado.total === 0;
  let aviso = "";
  if (escrito && resultado.total) aviso = t("cardapio.casa.busca.resultados", { count: resultado.total });
  else if (vazio) aviso = t("cardapio.casa.buscaVazia", { termo: escrito });
  else if (escolhendo && !escrito) aviso = t(fraseDaEscolha(escolhendo));

  return (
    <div ref={raiz} className="cdk-index" role="dialog" aria-modal={celular ? "true" : "false"} aria-labelledby={idDoTitulo} onKeyDown={teclar}>
      <header className="cdk-index__head">
        <h2 id={idDoTitulo}>{t("cardapio.casa.buscarNoCardapio")}</h2>
        <label className="cdk-index__search">
          <Search size={16} aria-hidden="true" />
          <input
            ref={campo}
            type="search"
            value={termo}
            placeholder={t("cardapio.casa.buscaMarcador")}
            aria-labelledby={idDoTitulo}
            aria-describedby={escolhendo ? idDaFrase : undefined}
            autoComplete="off"
            spellCheck={false}
            data-inv="G3"
            onChange={(evento) => setTermo(evento.target.value)}
            onKeyDown={(evento) => {
              if (evento.key !== "Enter") return;
              evento.preventDefault();
              abrirOPrimeiro();
            }}
          />
        </label>
        <Button variant="ghost" iconLeft={<X size={16} aria-hidden="true" />} onClick={fecharEVoltar}>
          {t("cardapio.casa.fechar")}
        </Button>
      </header>
      <div className="cdk-index__main">
        {escolhendo ? (
          <div className="cda-bus-escolha">
            <p className="cda-bus-escolha__frase" id={idDaFrase}>
              {t(fraseDaEscolha(escolhendo))}
            </p>
            <Button variant="ghost" onClick={voltarABusca}>
              {t("cardapio.casa.busca.voltarABusca")}
            </Button>
          </div>
        ) : null}
        {resultado.grupos.map((grupo) => (
          <section key={grupo.grupo} className="cda-bus-grupo" aria-labelledby={`${id}-${grupo.grupo}`} data-simetria="propria">
            <h3 className="cda-bus-olho" id={`${id}-${grupo.grupo}`}>
              {t(ROTULO_DO_GRUPO[grupo.grupo])}
            </h3>
            <ul className="cdk-index__grid">
              {grupo.itens.map((item) => (
                <li key={item.id}>{linha(item)}</li>
              ))}
            </ul>
          </section>
        ))}
        {vazio ? <p className="cda-bus-vazio">{t("cardapio.casa.buscaVazia", { termo: escrito })}</p> : null}
        <p className="ros-sr-only" role="status">
          {aviso}
        </p>
      </div>
    </div>
  );
}
