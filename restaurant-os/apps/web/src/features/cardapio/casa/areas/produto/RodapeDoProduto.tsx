import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Product } from "../../../../../lib/api";
import { Button } from "../../../../../ui/components/Button";
import { useCasa } from "../../casa-contexto";
import { nomeCurto } from "../../coluna/alcance";
import { LinkParaFora } from "../../pecas/LinkParaFora";
import { PerguntaNoLugar } from "../../pecas/PerguntaNoLugar";
import { RodapeDaCasa } from "../../pecas/RodapeDaCasa";
import { useGravacaoDoCampo } from "../../use-gravacao";
import { marcarCopia } from "./copias";
import { LinhaDeErro } from "./pecas-do-produto";
import { bannersDoProduto, fraseDosDestaques } from "./regras-do-produto";
import { rotuloDoProximo, type SerieDoProduto } from "./serie";
import { useDestaquesDaLoja } from "./use-banners-da-loja";
import { useErroDoCampo, useJuntar, usePassoNaSerie, useProdutoDoCache, useTraduzir } from "./use-produto-aberto";

/*
 * O RODAPE DO PRODUTO ABERTO (conceito 4.3 e 5.1, a barra de 66):
 *   A esquerda, longe do "Proximo": "Tirar do cardapio" (o texto em perigo),
 *   que vira a pergunta no lugar com borda forte e o foco em "Manter no
 *   cardapio" (Esc mantem), e "Fazer uma copia".
 *   A direita: "Anterior" e "Proximo (4 de 12): Pizza Tradicional Pequena",
 *   que seguem a serie de onde a pessoa veio e mantem aberta a mesma parte;
 *   quando o rotulo nao cabe (ou no editor estreito), "Proximo (4 de 12)",
 *   com o nome no rotulo acessivel.
 * No celular (conceito 9, camada 3) o rodape se divide: "Tirar do cardapio" e
 * "Fazer uma copia" no fim da pagina (`parte="acoes"`) e "Anterior" e
 * "Proximo" soltos na barra fixa de 66 da casca (`parte="passos"`, os botoes
 * dividem a barra em partes iguais).
 * Tirar, com o produto num banner ou no "Peca tambem" (so com branch.manage),
 * ganha a linha a mais com "Ver na Loja publica". A copia leva preco de antes,
 * galeria, video, etiquetas, grupos e meio a meio, sem o codigo, e nasce
 * pausada: a casa pede a copia sem venda (o gancho da pagina so liga a copia
 * de quem esta vendendo; aqui ele recebe o original como pausado, entao nada a
 * liga, nem o "Tentar de novo" da casa). Se mesmo assim o servidor a criar
 * vendendo, a tela pausa logo depois de criar (conceito 5.3). A copia abre na
 * mesma parte, com a nota no topo. Com a ficha ou os codigos sem salvar, a
 * casa pergunta ANTES de criar (`gravacao.andar`): com "Continuar editando"
 * nada nasce, e depois do "Descartar" a copia abre sem perguntar de novo.
 * A PERGUNTA DE SAIDA POR RASCUNHO mora aqui (conceito 4.11, "pergunta no
 * lugar"; GUIA 5.2, no rodape): o rodape inteiro se registra na casa
 * (`receberSaida`) e desenha `saidaNoLugar` no lugar dos botoes, com o foco em
 * "Continuar editando", seja o gesto daqui ("Proximo", a copia), da cabeca
 * ("< Produtos", Esc), do trilho ou do voltar do navegador. A por falha fica
 * presa ao selo do resumo.
 * Comentario sem acento (catraca de i18n).
 */

export type RodapeDoProdutoProps = {
  produto: Product;
  serie: SerieDoProduto;
  /** Editor estreito (1366): o "Proximo" curto, sempre. */
  estreito: boolean;
  /** Vai a outro produto da serie, ou a copia (a pagina vira e mantem a parte); `jaPerguntou` quando a pergunta ja foi feita. */
  aoIrPara: (produtoId: string, serie: SerieDoProduto | null, opcoes?: { jaPerguntou?: boolean }) => void;
  /**
   * O que desenhar: o rodape inteiro (padrao); so "Tirar" e "Fazer uma copia"
   * (o fim da pagina no celular); ou so "Anterior" e "Proximo", soltos, para a
   * barra fixa da casca do celular.
   */
  parte?: "inteiro" | "acoes" | "passos";
};

/* O duble da casa nos testes de pecas de outro pacote nao tem a guarda: sem ela, segue na hora. */
const seguirNaHora = (seguir: () => void) => seguir();

export function RodapeDoProduto({ produto, serie, estreito, aoIrPara, parte = "inteiro" }: RodapeDoProdutoProps) {
  const { t } = useTranslation();
  const { pode, actions, pagina, gravacao } = useCasa();
  /* O rodape inteiro (o do editor) desenha a pergunta de saida por rascunho:
     ele se registra, e a casa a manda para ca em vez do selo do resumo. */
  const inteiro = parte === "inteiro";
  const receberSaida = gravacao.receberSaida;
  useEffect(() => (inteiro ? receberSaida?.() : undefined), [inteiro, receberSaida]);
  const saidaAqui = inteiro ? (gravacao.saidaNoLugar ?? null) : null;
  const traduzir = useTraduzir();
  const juntar = useJuntar();
  const doCache = useProdutoDoCache();
  const rodape = useRef<HTMLDivElement | null>(null);
  const [perguntando, setPerguntando] = useState(false);
  const [erroDaCopia, setErroDaCopia] = useState<string | null>(null);
  const { gravacao: tirando, gravar } = useGravacaoDoCampo(useErroDoCampo(produto.id, "active"), `produto:${produto.id}:active`);
  const erroDoTirar = actions.errorOf(produto.id, "active");
  const destaques = useDestaquesDaLoja(perguntando);
  const copiando = pagina.isBusy(`copy:${produto.id}`);

  const { passo, proximo, anterior } = usePassoNaSerie(produto, serie);

  /* O "Proximo" com o nome so quando cabe na barra: mede no desenho (vale com a janela escondida) e de novo quando a barra muda. */
  const [semNome, setSemNome] = useState(false);
  const curto = estreito || semNome;
  const chaveDoRotulo = `${proximo?.id ?? ""}|${proximo?.name ?? ""}|${passo?.posicao ?? 0}`;
  useLayoutEffect(() => {
    setSemNome(false);
  }, [chaveDoRotulo]);
  useLayoutEffect(() => {
    const barra = rodape.current;
    if (!barra || curto || !proximo) return;
    const esquerda = barra.querySelector<HTMLElement>(".cdk-foot__esquerda");
    const direita = barra.querySelector<HTMLElement>(".cdk-foot__direita");
    const botao = barra.querySelector<HTMLElement>(".cda-ed-proximo");
    const quebrou = Boolean(esquerda && direita && direita.offsetTop > esquerda.offsetTop + 4);
    const apertado = Boolean(botao && botao.scrollWidth > botao.clientWidth + 1);
    if (quebrou || apertado) setSemNome(true);
  });
  useLayoutEffect(() => {
    const barra = rodape.current;
    if (!barra || typeof ResizeObserver !== "function") return;
    let largura = barra.clientWidth;
    const observador = new ResizeObserver((entradas) => {
      const nova = entradas[0]?.contentRect.width ?? largura;
      if (Math.abs(nova - largura) < 1) return;
      largura = nova;
      setSemNome(false);
    });
    observador.observe(barra);
    return () => observador.disconnect();
  }, []);

  const tirar = () => {
    void gravar(() => actions.setActive(produto, false), () => !actions.isPending(produto.id)).then((tirou) => {
      if (tirou) setPerguntando(false);
    });
  };

  const copiar = async () => {
    if (copiando) return;
    setErroDaCopia(null);
    /* A copia e pedida PAUSADA: com o original como pausado, o gancho da pagina cria sem venda e
       nao a liga depois (ele liga so a copia de quem vende), tambem no "Tentar de novo" da casa,
       que repete o mesmo pedido. Nada vende antes de a pessoa conferir. */
    const saida = await pagina.duplicate({ ...produto, isAvailable: false }, t("cardapio.casa.produto.rodape.copiaNome", { nome: produto.name }));
    if (!saida.ok) {
      if (saida.error) setErroDaCopia(saida.error);
      return;
    }
    const { productId, complete } = saida.value;
    marcarCopia(productId, { origem: produto.id, semCodigo: Boolean(produto.sku?.trim()), incompleta: !complete });
    /* Se mesmo assim o servidor a criou vendendo, a tela pausa logo depois de criar (conceito 5.3). */
    const copia = doCache(productId);
    if (copia?.isAvailable) await actions.setAvailability(copia, false);
    /* A pergunta ja foi feita antes de criar: a pagina vira sem perguntar de novo. */
    aoIrPara(productId, null, { jaPerguntou: true });
  };
  /* "Fazer uma copia" pergunta ANTES de criar: com a ficha ou os codigos sem
     salvar, "Continuar editando" nao deixa nenhuma copia orfa no servidor (e
     o segundo toque nao cria outra). */
  const pedirCopia = () => {
    if (copiando) return;
    (gravacao.andar ?? seguirNaHora)(() => void copiar());
  };

  const fraseDosBanners = destaques
    ? traduzir(fraseDosDestaques(bannersDoProduto(destaques.banners, produto), destaques.pecaTambem.includes(produto.id), juntar))
    : null;
  const devolverAoTirar = () => rodape.current?.querySelector<HTMLElement>(".cda-ed-tirar-botao") ?? null;

  const pergunta = perguntando ? (
    <div className="cda-ed-tirar">
      <PerguntaNoLugar
        pergunta={t("cardapio.casa.produto.rodape.tirarPergunta", { nome: nomeCurto(produto.name) })}
        consequencia={t("cardapio.casa.produto.rodape.tirarConsequencia")}
        manter={t("cardapio.casa.produto.rodape.manter")}
        confirmar={t("cardapio.casa.produto.rodape.simTirar")}
        perigo
        confirmando={tirando?.estado === "gravando"}
        devolverA={devolverAoTirar}
        aoManter={() => setPerguntando(false)}
        aoConfirmar={tirar}
      />
      {fraseDosBanners ? (
        <p className="cda-ed-tirar__destaques">
          {fraseDosBanners} <span aria-hidden="true">{t("cardapio.casa.comum.separador")}</span>{" "}
          <LinkParaFora id="verNaLoja" rotulo={t("cardapio.casa.produto.rodape.verNaLoja")} />
        </p>
      ) : null}
      <LinhaDeErro texto={erroDoTirar} />
    </div>
  ) : undefined;

  const rotuloDoProximoTexto = passo && proximo ? traduzir(rotuloDoProximo(serie, passo, proximo.name, curto)) : null;
  const botaoDaCopia = (
    <Button
      variant="ghost"
      state={copiando ? "loading" : "idle"}
      data-inv="1.duplicar D3 D3.nasce-pausada D3.nome-copia D3.sem-codigo D4 P3"
      onClick={pedirCopia}
    >
      {t("cardapio.casa.produto.rodape.copiar")}
    </Button>
  );
  const acoes = pode.editar ? (
    <>
      {produto.isActive ? (
        <Button
          variant="ghost"
          className="cda-ed-tirar-botao cda-ed-acao--perigo"
          data-inv="C10 C10.pergunta E1.ativo.desliga-venda C9"
          onClick={() => setPerguntando(true)}
        >
          {t("cardapio.casa.produto.rodape.tirar")}
        </Button>
      ) : null}
      {botaoDaCopia}
      <LinhaDeErro texto={erroDaCopia} />
    </>
  ) : null;
  const passos = (
    <>
      {anterior ? (
        <Button
          variant="ghost"
          aria-label={t("cardapio.casa.produto.rodape.anteriorRotulo", { nome: anterior.name })}
          onClick={() => aoIrPara(anterior.id, serie)}
        >
          {t("cardapio.casa.produto.rodape.anterior")}
        </Button>
      ) : null}
      {proximo && rotuloDoProximoTexto ? (
        <Button
          variant="secondary"
          className="cda-ed-proximo"
          aria-label={curto ? t("cardapio.casa.produto.rodape.proximoRotulo", { nome: proximo.name }) : undefined}
          onClick={() => aoIrPara(proximo.id, serie)}
        >
          {rotuloDoProximoTexto}
        </Button>
      ) : null}
    </>
  );

  /* No celular: os passos soltos na barra fixa da casca (os botoes dividem a barra). */
  if (parte === "passos") return passos;
  if (parte === "acoes") {
    if (!acoes) return null;
    return (
      <div ref={rodape} className="cda-ed-rodape cda-ed-rodape--acoes">
        <RodapeDaCasa pergunta={pergunta} esquerda={acoes} />
      </div>
    );
  }
  /* A pergunta de saida por rascunho toma o rodape (vem de um gesto de ir: vale mais que o "Tirar" aberto). */
  const perguntaDeSaida = saidaAqui ? (
    <PerguntaNoLugar
      pergunta={t("cardapio.casa.estado.descartarPergunta")}
      manter={t("cardapio.casa.estado.continuarEditando")}
      confirmar={t("cardapio.casa.estado.descartar")}
      perigo
      aoManter={saidaAqui.ficar}
      aoConfirmar={saidaAqui.sair}
      aoDesistir={saidaAqui.ficar}
    />
  ) : undefined;
  return (
    <div ref={rodape} className="cda-ed-rodape">
      <RodapeDaCasa pergunta={perguntaDeSaida ?? pergunta} esquerda={acoes} direita={passos} />
    </div>
  );
}
