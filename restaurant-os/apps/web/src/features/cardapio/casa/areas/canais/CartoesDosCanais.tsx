import { useCallback, useRef, type CSSProperties, type ReactNode } from "react";
import { CloudDownload, Plug, Tag, Type } from "lucide-react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../../../../auth/use-auth";
import { api, type ChannelPriceList, type ChannelPriceRow } from "../../../../../lib/api";
import { countUsingHousePrice } from "../../../../../lib/channel-price-ui";
import { formatMoney } from "../../../model/dinheiro";
import { CasaCartao } from "../../casa-pecas";
import { useCasa, type CasaTexto } from "../../casa-contexto";
import type { ConexaoDaCasa } from "../../casa-dados";
import { produtosDaLente } from "../../coluna/ficha";
import { IrPara } from "../../pecas/IrPara";
import { LinkParaFora } from "../../pecas/LinkParaFora";
import { ItemDoPainel, PainelPreso } from "../../pecas/PainelPreso";
import { SemFoto } from "../../pecas/SemFoto";
import {
  CANAL_COM_ARTIGO,
  NOME_MAX_99FOOD,
  PAPEL_DA_CONEXAO,
  comissaoDa,
  conversaDa,
  cortarNome,
  focoDaConexao,
  limiteDaLente,
  nomeComoChega,
  nomesQueNaoCabem,
  publicaNoIfood,
  vaosDosCartoes,
} from "./conexoes";
import { chaveDasPendencias } from "./use-sem-confirmacao";
import { chaveDosPrecos } from "./use-preco-no-canal";

/*
 * O QUADRO DE CANAIS (conceito 4.8), o mesmo no palco e no celular: dois
 * grupos com micro-rotulo, cartoes da altura do conteudo (`layout="page"` do
 * kit) em fileiras harmonicas (3 por fileira a 1920: 4 viram 2 + 2, 5 viram
 * 3 + 2; 2 por fileira a 1366; 1 por linha no celular).
 *   CONEXOES: um cartao por conexao, com a loja no titulo, o nome de um
 *   produto real como chega (o ponto de origem e, na 99Food, o corte na letra
 *   50 desenhado), o estado, a ultima conversa e a comissao; so quando existem,
 *   "2 alteracoes sem confirmacao - Ver" e "3 divergencias de preco com o
 *   iFood - Ver" (Integracoes). "Abrir" leva a pagina da conexao.
 *   REGRAS DE TODOS OS CANAIS: "Preco so no iFood" (as miniaturas do que tem
 *   preco proprio, "58 vao com o preco da loja - 3 com preco proprio" e "Ver
 *   os 58", "Ver os 3", que abrem a grade da conexao ja filtrada, nunca
 *   Produtos), "Nomes que nao cabem" (os nomes com o corte, "Ver os 2" em
 *   Produtos com o filtro do nome longo) e "Trazer do iFood".
 * Numa loja, os cartoes de regra contam so a conexao dela; em "Todas as
 * marcas" somam as conexoes, e cada "Ver" pergunta antes "Qual iFood?".
 * Nada aqui le o iFood: os precos, as pendencias e as divergencias sao do
 * nosso banco. Nunca "N mudancas a publicar" nem "Publicado as".
 * Comentario sem acento (catraca de i18n).
 */

export type PedidoDeEscolha = {
  ancora: HTMLElement;
  conexoes: readonly ConexaoDaCasa[];
  aoEscolher: (conexao: ConexaoDaCasa) => void;
};

/** "Qual iFood?": um item por conexao; escolher leva ao lugar pedido daquela conexao. */
export function PainelQualIfood({ pedido, aoFechar }: { pedido: PedidoDeEscolha | null; aoFechar: () => void }) {
  const { t } = useTranslation();
  return (
    <PainelPreso ancora={pedido?.ancora ?? null} aberto={pedido !== null} aoFechar={aoFechar} rotulo={t("cardapio.casa.canais.lider.qual")}>
      {(pedido?.conexoes ?? []).map((conexao) => (
        <ItemDoPainel
          key={conexao.publicId}
          escolhido={false}
          aoEscolher={() => {
            aoFechar();
            pedido?.aoEscolher(conexao);
          }}
        >
          {conexao.nome}
        </ItemDoPainel>
      ))}
    </PainelPreso>
  );
}

/** O controle que a pessoa acabou de tocar dentro do quadro: e nele que "Qual iFood?" se prende. */
type AlvoDoToque = () => HTMLElement | null;

/* As portas do inventario de cada cartao (o valor escrito por extenso, como a casa cobra). */
type Porta = { readonly "data-inv": string };
const PORTA_DA_CONEXAO: Readonly<Record<ConexaoDaCasa["provedor"], Porta>> = {
  ifood: { "data-inv": "Q4" },
  "99food": { "data-inv": "Q4 Q5 11.99food" },
  outro: { "data-inv": "Q4" },
};
const PORTA_DA_REGRA: Readonly<Record<"preco" | "nomes" | "trazer", Porta>> = {
  preco: { "data-inv": "11.preco F5 V7.preco-do-ifood" },
  nomes: { "data-inv": "11.99food" },
  trazer: { "data-inv": "11.trazer V7.trazer P2" },
};

/**
 * A celula da grade: o vao de 3 e de 2 por fileira vai em variaveis (a folha
 * escolhe pela largura). Os vaos harmonicos sao de 60 colunas; com 3 e 2 por
 * fileira eles sao sempre 20, 30 ou 60, e a grade dos cartoes usa 6 colunas
 * com o vao de 12 de verdade (o cartao encosta na borda do palco: 322 a 1366).
 * Guarda o controle tocado (o clique chega antes ao ancestral, na captura;
 * vale tambem para o Enter do teclado e para o Safari, que nao foca o botao no
 * clique).
 */
function Casa({ vao3, vao2, porta, aoTocar, children }: { vao3: number; vao2: number; porta: Porta; aoTocar: (alvo: HTMLElement) => void; children: ReactNode }) {
  const estilo = { "--cda-can-vao3": `span ${vao3 / 10}`, "--cda-can-vao2": `span ${vao2 / 10}` } as CSSProperties;
  return (
    <div
      className="cda-can-casa"
      style={estilo}
      {...porta}
      onClickCapture={(evento) => {
        const tocado = evento.target instanceof Element ? evento.target.closest<HTMLElement>("button, a") : null;
        aoTocar(tocado ?? evento.currentTarget);
      }}
    >
      {children}
    </div>
  );
}

type Abrir = (conexao: ConexaoDaCasa, foco?: string) => void;

/** Vai a pagina da conexao (com o foco de chegada pedido). */
function useAbrirConexao(): Abrir {
  const { ir } = useCasa();
  return useCallback(
    (conexao, foco) => ir({ area: "canais", pagina: "conexao", conexao: conexao.publicId }, { modo: "push", chegada: foco ? { foco } : {} }),
    [ir],
  );
}

export function QuadroDosCanais({ visiveis, aoEscolher }: { visiveis: readonly ConexaoDaCasa[]; aoEscolher: (pedido: PedidoDeEscolha) => void }) {
  const { t } = useTranslation();
  const tocado = useRef<HTMLElement | null>(null);
  const aoTocar = useCallback((alvo: HTMLElement) => {
    tocado.current = alvo;
  }, []);
  const alvo = useCallback<AlvoDoToque>(() => tocado.current, []);
  const vaos = vaosDosCartoes(visiveis.length);
  const ifoods = visiveis.filter((conexao) => conexao.provedor === "ifood" && conexao.papel !== "desconectada");
  const publicam = visiveis.filter(publicaNoIfood);
  const regras = [ifoods.length ? "preco" : null, visiveis.length ? "nomes" : null, publicam.length ? "trazer" : null].filter(
    (regra): regra is "preco" | "nomes" | "trazer" => regra !== null,
  );
  const vaosDasRegras = vaosDosCartoes(regras.length);
  return (
    <div className="cda-can-quadro">
      <section className="cda-can-grupo" aria-labelledby="cda-can-conexoes" data-simetria="propria">
        <h3 className="cda-can-rotulo" id="cda-can-conexoes">
          {t("cardapio.casa.canais.quadro.conexoes")}
        </h3>
        <div className="cda-can-grade">
          {visiveis.map((conexao, indice) => (
            <Casa
              key={conexao.publicId}
              vao3={vaos.tres[indice]}
              vao2={vaos.dois[indice]}
              porta={PORTA_DA_CONEXAO[conexao.provedor]}
              aoTocar={aoTocar}
            >
              <CartaoDaConexao conexao={conexao} />
            </Casa>
          ))}
        </div>
      </section>
      {regras.length ? (
        <section className="cda-can-grupo" aria-labelledby="cda-can-regras" data-simetria="propria">
          <h3 className="cda-can-rotulo" id="cda-can-regras">
            {t("cardapio.casa.canais.quadro.regras")}
          </h3>
          <div className="cda-can-grade">
            {regras.map((regra, indice) => (
              <Casa
                key={regra}
                vao3={vaosDasRegras.tres[indice]}
                vao2={vaosDasRegras.dois[indice]}
                porta={PORTA_DA_REGRA[regra]}
                aoTocar={aoTocar}
              >
                {regra === "preco" ? (
                  <CartaoDoPreco conexoes={ifoods} aoEscolher={aoEscolher} alvo={alvo} />
                ) : regra === "nomes" ? (
                  <CartaoDosNomes />
                ) : (
                  <CartaoDeTrazer conexoes={publicam} aoEscolher={aoEscolher} alvo={alvo} />
                )}
              </Casa>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

/* ---------- o cartao de cada conexao ---------- */

const STATUS_ABERTOS: ReadonlySet<string> = new Set(["OPEN", "ACKNOWLEDGED"]);

function CartaoDaConexao({ conexao }: { conexao: ConexaoDaCasa }) {
  const { t } = useTranslation();
  const { token } = useAuth();
  const { data, pode } = useCasa();
  const abrir = useAbrirConexao();
  const ifood = conexao.provedor === "ifood";
  const roda = conexao.papel === "publica" || conexao.papel === "so-pedidos";
  const amostra = nomeComoChega(conexao, data.allProducts);
  const canal = t(CANAL_COM_ARTIGO[conexao.provedor]);
  const conversa = conversaDa(conexao, canal);

  /* So o que existe aparece: as alteracoes sem resposta e as divergencias de preco (o nosso banco, nunca o iFood). */
  const lerPendencias = Boolean(token) && ifood && pode.editarConfig && pode.ver;
  const pendencias = useQuery({
    queryKey: chaveDasPendencias(conexao.publicId, 1),
    queryFn: () => api.catalogUncertainCommands(token as string, conexao.publicId, 1),
    enabled: lerPendencias,
  });
  const divergencias = useQuery({
    queryKey: ["cardapio-canais", "divergencias", conexao.publicId],
    queryFn: () => api.integrationReconciliationIssues(token as string, conexao.publicId),
    enabled: Boolean(token) && ifood && pode.editarConfig && conexao.papel !== "desconectada",
    staleTime: 60_000,
  });
  const semResposta = lerPendencias ? (pendencias.data?.items.length ?? 0) : 0;
  const temMais = lerPendencias && pendencias.data?.hasMore === true;
  const divergentes = (divergencias.data ?? []).filter((item) => item.issueType === "CATALOG_PRICE_DRIFT" && STATUS_ABERTOS.has(item.status)).length;

  const traduzir = (texto: CasaTexto | null) => (texto ? t(texto.key, texto.params) : null);
  const valor = conexao.provedor === "99food" && roda ? t("cardapio.casa.canais.cartao.noventaENove.recebe") : t(PAPEL_DA_CONEXAO[conexao.papel]);
  const linhas = [
    conexao.provedor === "99food" && roda ? t("cardapio.casa.canais.cartao.noventaENove.naoLeva") : null,
    traduzir(conversa),
    ifood ? traduzir(comissaoDa(conexao)) : null,
  ].filter((linha): linha is string => Boolean(linha));

  const extras =
    semResposta > 0 || divergentes > 0 ? (
      <span className="cda-can-extra" data-simetria="livre">
        {semResposta > 0 ? (
          <span className="cda-can-extra__linha" data-inv="V7.sem-confirmacao Q1">
            {t(temMais ? "cardapio.casa.canais.cartao.semConfirmacaoMais" : "cardapio.casa.canais.cartao.semConfirmacao", { count: semResposta })}{" "}
            <IrPara
              rotulo={t("cardapio.casa.canais.cartao.ver")}
              descricao={t("cardapio.casa.canais.cartao.verSemConfirmacao", { conexao: conexao.nome })}
              aoIr={() => abrir(conexao, focoDaConexao("semConfirmacao", conexao.publicId))}
            />
          </span>
        ) : null}
        {divergentes > 0 ? (
          <span className="cda-can-extra__linha">
            {t("cardapio.casa.canais.cartao.divergencias", { count: divergentes })}{" "}
            <LinkParaFora id="divergencias" rotulo={t("cardapio.casa.canais.cartao.verFora")} conexao={conexao.publicId} inv="11.divergencias V7.divergencias" />
          </span>
        ) : null}
      </span>
    ) : undefined;

  return (
    <CasaCartao
      icon={Plug}
      tom="muted"
      titulo={conexao.nome}
      valor={valor}
      sub={
        linhas.length ? (
          <>
            {linhas.map((linha) => (
              <span key={linha} className="cda-can-sub" data-simetria="propria">
                {linha}
              </span>
            ))}
          </>
        ) : undefined
      }
      status={extras}
      ir={t("cardapio.casa.canais.cartao.abrir")}
      onAbrir={() => abrir(conexao)}
    >
      {amostra ? (
        <p className="cda-can-mini">
          <span className="cda-can-ponto" data-canal={conexao.provedor} aria-hidden="true" />
          <span className="cda-can-mini__nome">
            {amostra.fica}
            {amostra.perde ? (
              <>
                <span className="cda-can-corte" aria-hidden="true" />
                <span className="ros-sr-only">{t("cardapio.casa.coluna.ficha.corte")}</span>
                <s className="cda-can-perde">{amostra.perde}</s>
              </>
            ) : null}
          </span>
        </p>
      ) : null}
    </CasaCartao>
  );
}

/* ---------- as regras de todos os canais ---------- */

type Amostra = { produto: string; nome: string; foto: string | null; daLoja: number; noCanal: number };

/**
 * PRECO SO NO iFOOD: soma as conexoes do iFood da lente (a mesma consulta da
 * grade, ["channel-prices", publicId]); as miniaturas sao os primeiros com
 * preco proprio.
 */
function CartaoDoPreco({ conexoes, aoEscolher, alvo }: { conexoes: readonly ConexaoDaCasa[]; aoEscolher: (pedido: PedidoDeEscolha) => void; alvo: AlvoDoToque }) {
  const { t } = useTranslation();
  const { token } = useAuth();
  const { data, pode } = useCasa();
  const abrir = useAbrirConexao();
  const ligado = Boolean(token) && pode.ver && pode.verConfig;
  const listas = useQueries({
    queries: conexoes.map((conexao) => ({
      queryKey: chaveDosPrecos(conexao.publicId),
      queryFn: (): Promise<ChannelPriceList> => api.channelPrices(token as string, conexao.publicId),
      enabled: ligado,
      staleTime: 30_000,
    })),
  });
  const linhas: ChannelPriceRow[] = listas.flatMap((lista) => lista.data?.products ?? []);
  const lidas = listas.filter((lista) => lista.data).length;
  const falhou = listas.some((lista) => lista.isError && !lista.data);
  const casa = countUsingHousePrice(linhas);
  const proprio = linhas.length - casa;
  const amostras: Amostra[] = linhas
    .filter((linha) => linha.channelPriceCents !== null)
    .slice(0, 3)
    .map((linha) => ({
      produto: linha.productId,
      nome: linha.name,
      foto: data.allProducts.find((produto) => produto.id === linha.productId)?.imageUrl ?? null,
      daLoja: linha.housePriceCents,
      noCanal: linha.channelPriceCents ?? 0,
    }));

  /* Uma conexao: direto; mais de uma ("Todas as marcas"): "Qual iFood?" primeiro, preso ao que foi tocado. */
  const irPara = (filtro?: "house" | "channel") => {
    const destino = (conexao: ConexaoDaCasa) => abrir(conexao, focoDaConexao("preco", conexao.publicId, filtro));
    const ancora = alvo();
    if (conexoes.length === 1 || !ancora) destino(conexoes[0]);
    else aoEscolher({ ancora, conexoes, aoEscolher: destino });
  };

  const separador = ` ${t("cardapio.casa.comum.separador")} `;
  const valor = !ligado
    ? null
    : !lidas
      ? falhou
        ? t("cardapio.casa.canais.preco.falhou")
        : t("cardapio.casa.canais.regra.preco.lendo")
      : [
          casa ? t("cardapio.casa.canais.regra.preco.casa", { count: casa }) : t("cardapio.casa.canais.regra.preco.casaNenhum"),
          proprio ? t("cardapio.casa.canais.regra.preco.proprio", { count: proprio }) : t("cardapio.casa.canais.regra.preco.proprioNenhum"),
        ].join(separador);

  return (
    <CasaCartao
      icon={Tag}
      tom="muted"
      titulo={t("cardapio.casa.canais.regra.preco.titulo")}
      valor={valor}
      status={
        lidas && (casa || proprio) ? (
          <span className="cda-can-extra" data-simetria="livre">
            {casa ? (
              <span className="cda-can-extra__linha">
                <IrPara rotulo={t("cardapio.casa.canais.regra.ver", { count: casa })} descricao={t("cardapio.casa.canais.regra.preco.verCasa")} aoIr={() => irPara("house")} />
              </span>
            ) : null}
            {proprio ? (
              <span className="cda-can-extra__linha">
                <IrPara
                  rotulo={t("cardapio.casa.canais.regra.ver", { count: proprio })}
                  descricao={t("cardapio.casa.canais.regra.preco.verProprio")}
                  aoIr={() => irPara("channel")}
                />
              </span>
            ) : null}
          </span>
        ) : undefined
      }
      ir={t("cardapio.casa.canais.cartao.abrir")}
      onAbrir={() => irPara()}
    >
      {amostras.length ? (
        <ul className="cda-can-amostras">
          {amostras.map((amostra) => (
            <li key={amostra.produto} className="cda-can-amostra">
              {amostra.foto ? <img className="cda-can-amostra__foto" src={amostra.foto} alt="" loading="lazy" decoding="async" /> : <SemFoto nome={amostra.nome} tamanho={44} />}
              <span className="cda-can-amostra__texto">
                <span className="cda-can-amostra__nome">{amostra.nome}</span>
                <span className="cda-can-amostra__preco">
                  {t("cardapio.casa.canais.regra.preco.seta", { loja: formatMoney(amostra.daLoja), canal: formatMoney(amostra.noCanal) })}
                </span>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </CasaCartao>
  );
}

/**
 * NOMES QUE NAO CABEM: com a 99Food que recebe o cardapio da lente, o corte
 * dela (50); so com iFood, o teto dele (100). O limite, a conta de letras e os
 * produtos contados sao os de `limiteDaLente`, `letrasDoNome` e
 * `produtosDaLente` (coluna/ficha.ts), as regras unicas do filtro "Nome longo
 * para canal" de Produtos: o "Ver os 2" promete o que a lista mostra.
 */
function CartaoDosNomes() {
  const { t } = useTranslation();
  const { data, ir, conexoes, lojaDaLente } = useCasa();
  const limite = limiteDaLente(conexoes, lojaDaLente, data.lens.enabled);
  const noventa = limite === NOME_MAX_99FOOD;
  const nomes = nomesQueNaoCabem(produtosDaLente({ produtos: data.products, todos: data.allProducts, marca: data.lens.activeBrandId }), limite);
  const valor = nomes.length
    ? t(noventa ? "cardapio.casa.canais.regra.nomes.passam99" : "cardapio.casa.canais.regra.nomes.passamIfood", { count: nomes.length })
    : t("cardapio.casa.canais.regra.nomes.cabem");
  return (
    <CasaCartao
      icon={Type}
      tom="muted"
      titulo={t("cardapio.casa.canais.regra.nomes.titulo")}
      valor={valor}
      ir={nomes.length ? t("cardapio.casa.canais.regra.verCartao", { count: nomes.length }) : t("cardapio.casa.canais.cartao.abrir")}
      onAbrir={() => ir(nomes.length ? { area: "produtos", filtro: "nome-longo" } : { area: "produtos" })}
    >
      {nomes.length ? (
        <ul className="cda-can-nomes" data-simetria="livre">
          {nomes.slice(0, 2).map((item) => {
            const corte = cortarNome(item.nome, limite);
            return (
              <li key={item.id} className="cda-can-nomes__item">
                <span className="cda-can-mini__nome">
                  {corte.fica}
                  <span className="cda-can-corte" aria-hidden="true" />
                  <s className="cda-can-perde">{corte.perde}</s>
                </span>
                <span className="cda-can-nomes__conta">{t("cardapio.casa.canais.regra.nomes.conta", { letras: item.letras, limite })}</span>
              </li>
            );
          })}
        </ul>
      ) : null}
    </CasaCartao>
  );
}

/** TRAZER DO iFOOD: ate 300 itens, nada e apagado; de planilha ou foto e em Produtos. */
function CartaoDeTrazer({ conexoes, aoEscolher, alvo }: { conexoes: readonly ConexaoDaCasa[]; aoEscolher: (pedido: PedidoDeEscolha) => void; alvo: AlvoDoToque }) {
  const { t } = useTranslation();
  const abrir = useAbrirConexao();
  const irPara = () => {
    const destino = (conexao: ConexaoDaCasa) => abrir(conexao, focoDaConexao("trazer", conexao.publicId));
    const ancora = alvo();
    if (conexoes.length === 1 || !ancora) destino(conexoes[0]);
    else aoEscolher({ ancora, conexoes, aoEscolher: destino });
  };
  return (
    <CasaCartao
      icon={CloudDownload}
      tom="muted"
      titulo={t("cardapio.casa.canais.regra.trazer.titulo")}
      valor={t("cardapio.casa.canais.regra.trazer.doIfood")}
      sub={t("cardapio.casa.canais.regra.trazer.planilha")}
      ir={t("cardapio.casa.canais.regra.trazer.ir")}
      onAbrir={irPara}
    >
      <p className="cda-can-mini">
        <span className="cda-can-ponto" data-canal="ifood" aria-hidden="true" />
        <span className="cda-can-mini__nome">{t("cardapio.casa.canais.regra.trazer.ate")}</span>
      </p>
    </CasaCartao>
  );
}
