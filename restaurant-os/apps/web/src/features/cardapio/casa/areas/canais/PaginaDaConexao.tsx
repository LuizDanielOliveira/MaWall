import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "../../../../../ui/components/Button";
import { useCasa, type CasaTexto } from "../../casa-contexto";
import { CabecaDaCasa } from "../../casa-pecas";
import type { ConexaoDaCasa } from "../../casa-dados";
import { areaDe } from "../../casa-registro";
import { usePaginaQueVira } from "../../movimento/pagina-que-vira";
import { semMovimento } from "../../movimento/voo";
import { CascaDoCelular } from "../../pecas/CascaDoCelular";
import { BlocoDaCasa, EditorDaCasa } from "../../pecas/EditorDaCasa";
import { IrPara } from "../../pecas/IrPara";
import { LinkParaFora } from "../../pecas/LinkParaFora";
import { LugarGuardado } from "../../pecas/LugarGuardado";
import { ItemDoPainel, PainelPreso } from "../../pecas/PainelPreso";
import { PartesDoProduto, type ParteDoProduto } from "../../pecas/PartesDoProduto";
import {
  CANAL_COM_ARTIGO,
  NOME_DO_CANAL,
  NOME_MAX_99FOOD,
  PAPEL_DA_CONEXAO,
  conversaDa,
  cortarNome,
  lerChegada,
  nomesQueNaoCabem,
  partesDaConexao,
  produtosDaConexao,
  resultadoResponde,
  type ParteDaConexao,
} from "./conexoes";
import { Nota } from "./pecas-dos-canais";
import { PrecoSoNoIfood } from "./PrecoSoNoIfood";
import { Publicar } from "./Publicar";
import { SemConfirmacao } from "./SemConfirmacao";
import { TrazerDoIfood } from "./TrazerDoIfood";
import { useEstreito, useLeituraDasConexoes, useNomeDaPagina } from "./use-canais";
import { usePrecoNoCanal } from "./use-preco-no-canal";
import { publicadaEm, ultimaPublicacao, usePublicacaoIfood } from "./use-publicacao-ifood";
import { useSemConfirmacao } from "./use-sem-confirmacao";
import { useTrazerDoIfood } from "./use-trazer-do-ifood";
import "./canais.css";

/*
 * A PAGINA DA CONEXAO (conceito 4.8: "Abrir"; tarefa longa que cobre o palco,
 * com o voltar "Canais").
 *   - Cabeca: a cabeca unica da casa (`CabecaDaCasa`, regua unica 4.7) no
 *     slot `cabeca` do editor, fora do cartao. Na faixa de 52, o voltar com o
 *     rotulo a vista (diz de onde se veio) e o nome "iFood da Caserita" (T);
 *     na linha de baixo, que nunca some: "Partes" (no editor estreito), o
 *     olho do canal e, em C 14 apagado, o estado e "Ultima conversa com o
 *     iFood: hoje, 18:02.".
 *   - A esquerda (300), "PARTES DESTA CONEXAO", no molde das partes do
 *     produto (linhas de 44 com valor): Publicar, Trazer do iFood, Preco so no
 *     iFood ("3 proprios"), Sem confirmacao ("2"); e os atalhos para
 *     Integracoes: "Vinculo e codigo PDV", "Itens retidos", "Divergencias".
 *     Com o editor ate 1000 (1366), as partes viram "Partes" na cabeca.
 *   - A direita, as partes numa rolagem, com as cabecas que grudam.
 *   - Na 99Food: como chega (sem foto, sem meio a meio, pausado some) e os
 *     nomes que nao cabem, com "Encurtar" (o campo Nome do produto).
 *   - A conexao que nao recebe o cardapio (outra integracao da filial, que so
 *     chega aqui pelo endereco): a frase que diz isso e o voltar, nunca as
 *     regras da 99Food.
 *   - No celular: a camada 3, a pagina que rola.
 *   - A medida do editor segue o no de agora (ref de funcao): abrir no celular
 *     e alargar a janela ganha o "Partes" na cabeca a 1366.
 * Um dourado por vista: o botao final do ritual que a pessoa abriu por ultimo
 * (publicar, trazer ou registrar uma pendencia); nenhum antes disso.
 * A chegada pede a parte (`chegada.foco`, `lerChegada`): "Ver o que muda" ja
 * le o plano (o gesto foi explicito); "Ver se chegou" (a coluna e o lote de
 * Produtos, pelo publico.ts) mostra o resultado da ultima publicacao desta
 * visita quando ela saiu depois da mudanca mais nova, senao as alteracoes sem
 * confirmacao; o foco espera a parte terminar de ler e nunca fica perdido.
 * Comentario sem acento (catraca de i18n).
 */

const TITULO = "cda-can-conexao-titulo";

type DonoDoDourado = "publicar" | "trazer" | "resolver" | null;

const NOME_DA_PARTE: Readonly<Record<ParteDaConexao, string>> = {
  publicar: "cardapio.casa.canais.parte.publicar",
  trazer: "cardapio.casa.canais.parte.trazer",
  preco: "cardapio.casa.canais.parte.preco",
  semConfirmacao: "cardapio.casa.canais.parte.semConfirmacao",
  comoChega: "cardapio.casa.canais.parte.comoChega",
  nomes: "cardapio.casa.canais.parte.nomes",
};

const PERGUNTA_DA_PARTE: Readonly<Record<ParteDaConexao, string>> = {
  publicar: "cardapio.casa.canais.parte.perguntaPublicar",
  trazer: "cardapio.casa.canais.parte.perguntaTrazer",
  preco: "cardapio.casa.canais.parte.perguntaPreco",
  semConfirmacao: "cardapio.casa.canais.parte.perguntaSemConfirmacao",
  comoChega: "cardapio.casa.canais.parte.perguntaComoChega",
  nomes: "cardapio.casa.canais.parte.perguntaNomes",
};

export default function PaginaDaConexao() {
  const { t } = useTranslation();
  const { lugar, conexoes, pode, ir, chegada } = useCasa();
  const leitura = useLeituraDasConexoes();
  const conexao = lugar.conexao ? (conexoes.find((item) => item.publicId === lugar.conexao) ?? null) : null;
  const origem = areaDe(chegada.veioDe ?? "canais");
  const voltar = useCallback(() => ir({ area: chegada.veioDe ?? "canais", pagina: null, conexao: null }, { modo: "push" }), [ir, chegada.veioDe]);

  /* Sem a conexao, ou com uma que nao recebe o cardapio (chegou pelo endereco: o quadro so mostra o iFood e a 99Food). */
  if (!conexao || !partesDaConexao(conexao).length) {
    if (!conexao && pode.editarConfig && leitura.lendo) {
      return (
        <section className="cdk-stage cda-can-ausente" aria-busy="true" data-casa-area="conexao">
          <LugarGuardado forma="linhas" quantos={3} />
        </section>
      );
    }
    const frase = !pode.editarConfig
      ? "cardapio.casa.estado.semConfigCanais"
      : conexao
        ? "cardapio.casa.canais.pagina.semCardapio"
        : "cardapio.casa.canais.pagina.ausente";
    return (
      <section className="cdk-stage cda-can-ausente" data-casa-area="conexao">
        <div className="cda-can-ausente__caixa" role="status">
          <p className="cda-can-nota">{t(frase)}</p>
          <Button variant="secondary" onClick={voltar}>
            {t("cardapio.casa.voltarPara", { lugar: t(origem.rotulo) })}
          </Button>
        </div>
      </section>
    );
  }
  return <ConexaoAberta key={conexao.publicId} conexao={conexao} rotuloDoVoltar={t("cardapio.casa.voltarPara", { lugar: t(origem.rotulo) })} aoVoltar={voltar} />;
}

function ConexaoAberta({ conexao, rotuloDoVoltar, aoVoltar }: { conexao: ConexaoDaCasa; rotuloDoVoltar: string; aoVoltar: () => void }) {
  const { t } = useTranslation();
  const { chegada, largura, historico } = useCasa();
  const nomeDaPagina = useNomeDaPagina();
  const nome = nomeDaPagina(conexao);
  /* O editor so existe fora do celular: o ref de funcao guarda o no (a pagina
     que vira le o ref; a medida segue o no de agora, mesmo quando ele chega
     depois, ao alargar a janela). */
  const editor = useRef<HTMLElement | null>(null);
  const [noDoEditor, setNoDoEditor] = useState<HTMLElement | null>(null);
  const prenderEditor = useCallback((no: HTMLElement | null) => {
    editor.current = no;
    setNoDoEditor(no);
  }, []);
  const corpo = useRef<HTMLDivElement | null>(null);
  const estreito = useEstreito(noDoEditor);
  const celular = largura === "celular";

  const publicacao = usePublicacaoIfood(conexao);
  const trazer = useTrazerDoIfood(conexao);
  const precos = usePrecoNoCanal(conexao.provedor === "ifood" ? conexao.publicId : null);
  const pendencias = useSemConfirmacao(conexao.provedor === "ifood" ? conexao.publicId : null);
  const [dono, setDono] = useState<DonoDoDourado>(null);
  const partes = partesDaConexao(conexao);
  const [parte, setParte] = useState<ParteDaConexao>(partes[0]);
  const [partesAbertas, setPartesAbertas] = useState(false);
  const [ancoraDasPartes, setAncoraDasPartes] = useState<HTMLButtonElement | null>(null);
  const guardarAncora = useCallback((caixa: HTMLSpanElement | null) => setAncoraDasPartes(caixa?.querySelector<HTMLButtonElement>("button") ?? null), []);

  /* A chegada pede uma parte; "Ver o que muda" ja le o plano; "Ver se chegou"
     mostra o resultado desta visita quando ele leva a mudanca mais nova (saiu
     depois dela); senao, as alteracoes sem confirmacao. */
  const pedido = useMemo(() => lerChegada(chegada.foco, conexao.publicId), [chegada, conexao.publicId]);
  const ultimaMudancaEm = historico.entries[0]?.at ?? null;
  const temResultado = ultimaPublicacao(conexao.publicId) !== null && resultadoResponde(publicadaEm(conexao.publicId), ultimaMudancaEm);
  const parteDaChegada: ParteDaConexao | null = pedido.resultado ? (temResultado ? "publicar" : "semConfirmacao") : pedido.parte;
  /* A parte pedida ainda le: quem chega de Produtos ou da coluna nao tem a lista
     de pendencias (nem a grade de precos) guardada, e ela chega depois da pagina. */
  const parteLendo = parteDaChegada === "semConfirmacao" ? pendencias.lendo : parteDaChegada === "preco" ? precos.lendo : false;

  usePaginaQueVira(editor, conexao.publicId, { aoMontar: chegada.veioDe !== null });

  /* Pela lista de partes, a rolagem anda; na chegada (a pagina acabou de abrir), pula direto. */
  const irParte = useCallback((alvo: ParteDaConexao, focar = true, andar = true) => {
    setParte(alvo);
    const secao = corpo.current?.querySelector<HTMLElement>(`[data-bloco="${alvo}"]`);
    if (!secao) return;
    secao.scrollIntoView({ block: "start", behavior: andar && !semMovimento() ? "smooth" : "auto" });
    /* O foco vai ao filtro ligado ("Ver os 58" chega no "Usando o preco da loja"), senao ao primeiro
       controle; sem controle (nada pendente, ou sem permissao de registrar), a nota da parte, que
       aceita o foco: o foco nunca fica perdido na pagina. */
    const corpoDaParte = secao.querySelector<HTMLElement>(".cdk-bloco__corpo");
    const alvoDoFoco =
      corpoDaParte?.querySelector<HTMLElement>('[aria-pressed="true"]') ??
      corpoDaParte?.querySelector<HTMLElement>("button, input, textarea") ??
      corpoDaParte?.querySelector<HTMLElement>('[tabindex="-1"]');
    if (focar) alvoDoFoco?.focus({ preventScroll: true });
  }, []);

  const lerAgora = useRef(publicacao.lerPlano);
  lerAgora.current = publicacao.lerPlano;
  /* Cada chegada le o plano uma vez e leva a parte uma vez; a ida a parte so
     conta quando acontece (um desenho no meio nao a perde). Com a parte ainda
     lendo, a pagina pula para ela na hora (o lugar guardado ja esta la) e o
     foco espera a lista chegar: ai a pagina pula de novo (o que veio antes pode
     ter crescido) e foca. */
  const chegadaLida = useRef<typeof chegada | null>(null);
  const chegadaVista = useRef<typeof chegada | null>(null);
  const chegadaRolada = useRef<typeof chegada | null>(null);
  useEffect(() => {
    if (pedido.ler && chegadaLida.current !== chegada) {
      chegadaLida.current = chegada;
      setDono("publicar");
      lerAgora.current();
    }
    if (chegadaVista.current === chegada) return;
    if (!parteDaChegada) {
      chegadaVista.current = chegada;
      return;
    }
    const vez = window.setTimeout(() => {
      if (pedido.resultado && temResultado) {
        chegadaVista.current = chegada;
        const titulo = corpo.current?.querySelector<HTMLElement>(".cda-can-resultado__titulo");
        titulo?.scrollIntoView({ block: "start" });
        titulo?.focus({ preventScroll: true });
        setParte("publicar");
        return;
      }
      if (parteLendo) {
        if (chegadaRolada.current !== chegada) {
          chegadaRolada.current = chegada;
          irParte(parteDaChegada, false, false);
        }
        return;
      }
      chegadaVista.current = chegada;
      /* Quem ja mexeu na pagina enquanto a parte lia (abriu outra parte) fica onde esta. */
      const ativo = document.activeElement;
      const raiz = corpo.current?.closest<HTMLElement>('[data-casa-area="conexao"]') ?? null;
      const secao = corpo.current?.querySelector<HTMLElement>(`[data-bloco="${parteDaChegada}"]`) ?? null;
      if (chegadaRolada.current === chegada && ativo && raiz?.contains(ativo) && !secao?.contains(ativo)) return;
      irParte(parteDaChegada, !pedido.ler, false);
    }, 0);
    return () => window.clearTimeout(vez);
  }, [chegada, pedido, parteDaChegada, temResultado, irParte, parteLendo]);

  const quantosProprios = precos.lista ? precos.lista.products.filter((linha) => linha.channelPriceCents !== null).length : null;
  const valorDa = (id: ParteDaConexao): string | null => {
    if (id === "preco" && quantosProprios !== null) {
      return quantosProprios ? t("cardapio.casa.canais.parte.proprios", { count: quantosProprios }) : t("cardapio.casa.canais.parte.nenhumProprio");
    }
    if (id === "semConfirmacao" && pendencias.podeLer && !pendencias.lendo && !pendencias.falhou) {
      return pendencias.itens.length ? String(pendencias.itens.length) : t("cardapio.casa.canais.parte.nenhuma");
    }
    return null;
  };
  const itensDasPartes: ParteDoProduto[] = partes.map((id) => ({ id, nome: t(NOME_DA_PARTE[id]), valor: valorDa(id) }));

  const papel = t(PAPEL_DA_CONEXAO[conexao.papel]);
  const conversa = conversaDa(conexao, t(CANAL_COM_ARTIGO[conexao.provedor]));
  const traduzir = (texto: CasaTexto | null) => (texto ? t(texto.key, texto.params) : null);
  const estado = [papel, traduzir(conversa)].filter(Boolean).join(` ${t("cardapio.casa.comum.separador")} `);
  const olho = conexao.provedor === "outro" ? conexao.nome : t(NOME_DO_CANAL[conexao.provedor]);

  const atalhos =
    conexao.provedor === "ifood" ? (
      <ul className="cda-can-atalhos">
        <li>
          <LinkParaFora id="vinculoIfood" rotulo={t("cardapio.casa.canais.fora.vinculo")} conexao={conexao.publicId} inv="11.vinculo V7.vinculo N2" />
        </li>
        <li>
          <LinkParaFora id="itensRetidos" rotulo={t("cardapio.casa.canais.fora.retidos")} conexao={conexao.publicId} />
        </li>
        <li>
          <LinkParaFora id="divergencias" rotulo={t("cardapio.casa.canais.fora.divergencias")} conexao={conexao.publicId} inv="11.divergencias V7.divergencias" />
        </li>
      </ul>
    ) : (
      <ul className="cda-can-atalhos">
        <li>
          <LinkParaFora id="vinculoIfood" rotulo={t("cardapio.casa.canais.fora.vinculo")} conexao={conexao.publicId} inv="11.vinculo V7.vinculo N2" />
        </li>
      </ul>
    );

  const blocos = (
    <div className="cda-can-partes-corpo" ref={corpo}>
      {partes.map((id) => (
        <BlocoDaCasa
          key={id}
          id={`cda-can-parte-${id}`}
          olho={t(NOME_DA_PARTE[id])}
          pergunta={t(PERGUNTA_DA_PARTE[id])}
          bloco={id}
          aoFicarAVista={celular ? undefined : () => setParte(id)}
        >
          <div className="cda-can-parte">
            {id === "publicar" ? (
              <Publicar
                conexao={conexao}
                nome={nome}
                publicacao={publicacao}
                dourado={dono === "publicar"}
                aoLer={() => setDono("publicar")}
                aoIrSemConfirmacao={() => irParte("semConfirmacao")}
              />
            ) : id === "trazer" ? (
              <TrazerDoIfood conexao={conexao} nome={nome} trazer={trazer} dourado={dono === "trazer"} aoLer={() => setDono("trazer")} />
            ) : id === "preco" ? (
              <PrecoSoNoIfood
                conexao={conexao}
                status={conexao.papel === "desconectada" ? "DISCONNECTED" : null}
                precos={precos}
                filtroInicial={pedido.parte === "preco" ? pedido.filtro : "all"}
              />
            ) : id === "semConfirmacao" ? (
              <SemConfirmacao conexao={conexao.publicId} pendencias={pendencias} dourado={dono === "resolver"} aoAbrirRegistro={() => setDono("resolver")} />
            ) : id === "comoChega" ? (
              <ComoChega />
            ) : (
              <NomesQueNaoCabem conexao={conexao} />
            )}
          </div>
        </BlocoDaCasa>
      ))}
    </div>
  );

  if (celular) {
    return (
      <CascaDoCelular camada={3} id={TITULO} voltar={{ rotulo: rotuloDoVoltar, aoVoltar }} titulo={nome}>
        <div className="cda-can-celular cda-can-celular--pagina" data-casa-area="conexao">
          <p className="cda-can-estado-da-conexao">{estado}</p>
          <PartesDoProduto
            itens={itensDasPartes}
            atual={null}
            aoIr={(id) => irParte(id as ParteDaConexao)}
            rotulo={t("cardapio.casa.canais.pagina.partes")}
            naoSalvo={t("cardapio.casa.comum.naoSalvo")}
          />
          {atalhos}
          {blocos}
        </div>
      </CascaDoCelular>
    );
  }

  const comPartesNaCabeca = estreito;
  return (
    <div className="cda-can-pagina">
      <EditorDaCasa
        ref={prenderEditor}
        id={TITULO}
        area="conexao"
        cabeca={
          <CabecaDaCasa
            id={TITULO}
            titulo={nome}
            tituloClasse="cda-can-nome"
            classe="cda-can-cabeca"
            voltar={{ rotulo: rotuloDoVoltar, aoVoltar, classe: "cda-can-voltar" }}
            abaixo={
              <div className="cda-can-cabeca__meta">
                {comPartesNaCabeca ? (
                  <span ref={guardarAncora} className="cda-can-ancora">
                    <Button
                      variant="ghost"
                      aria-haspopup="menu"
                      aria-expanded={partesAbertas}
                      iconRight={<ChevronDown size={16} aria-hidden="true" />}
                      onClick={() => setPartesAbertas((antes) => !antes)}
                    >
                      {t("cardapio.casa.canais.pagina.partesBotao")}
                    </Button>
                  </span>
                ) : null}
                <span className="cda-can-olho">{olho}</span>
                <p className="cda-can-estado-da-conexao">{estado}</p>
                {comPartesNaCabeca ? (
                  <PainelPreso ancora={ancoraDasPartes} aberto={partesAbertas} aoFechar={() => setPartesAbertas(false)} rotulo={t("cardapio.casa.canais.pagina.partes")}>
                    {itensDasPartes.map((item) => (
                      <ItemDoPainel
                        key={item.id}
                        escolhido={item.id === parte}
                        detalhe={item.valor ?? undefined}
                        aoEscolher={() => {
                          setPartesAbertas(false);
                          irParte(item.id as ParteDaConexao);
                        }}
                      >
                        {item.nome}
                      </ItemDoPainel>
                    ))}
                  </PainelPreso>
                ) : null}
              </div>
            }
          />
        }
        lateral={
          comPartesNaCabeca ? undefined : (
            <div className="cda-can-lateral">
              <span className="cda-can-olho" aria-hidden="true">
                {t("cardapio.casa.canais.pagina.partes")}
              </span>
              <PartesDoProduto
                itens={itensDasPartes}
                atual={parte}
                aoIr={(id) => irParte(id as ParteDaConexao)}
                rotulo={t("cardapio.casa.canais.pagina.partes")}
                naoSalvo={t("cardapio.casa.comum.naoSalvo")}
              />
              {atalhos}
            </div>
          )
        }
        blocos={
          <>
            {comPartesNaCabeca ? <div className="cda-can-atalhos-faixa">{atalhos}</div> : null}
            {blocos}
          </>
        }
      />
    </div>
  );
}

/** A 99Food: como ela recebe o cardapio (o que nao leva, o que some, onde o nome corta). */
function ComoChega() {
  const { t } = useTranslation();
  return (
    <div className="cda-can-regras-do-canal" data-inv="11.99food Q5">
      <Nota>{t("cardapio.casa.canais.cartao.noventaENove.recebe")}</Nota>
      <Nota>{t("cardapio.casa.canais.cartao.noventaENove.naoLeva")}</Nota>
      <Nota>{t("cardapio.casa.canais.comoChega.nome", { limite: NOME_MAX_99FOOD })}</Nota>
    </div>
  );
}

/** Os nomes que a 99Food corta, cada um com "Encurtar" (o campo Nome do produto aberto). */
function NomesQueNaoCabem({ conexao }: { conexao: ConexaoDaCasa }) {
  const { t } = useTranslation();
  const { data, abrirProduto } = useCasa();
  const nomes = nomesQueNaoCabem(produtosDaConexao(conexao, data.allProducts), NOME_MAX_99FOOD);
  if (!nomes.length) return <Nota>{t("cardapio.casa.canais.regra.nomes.cabem")}</Nota>;
  return (
    <ul className="cda-can-lista" data-inv="11.99food" data-simetria="livre">
      {nomes.map((item) => {
        const corte = cortarNome(item.nome, NOME_MAX_99FOOD);
        return (
          <li key={item.id} className="cda-can-lista__item">
            <span className="cda-can-lista__texto">
              <span className="cda-can-mini__nome">
                {corte.fica}
                <span className="cda-can-corte" aria-hidden="true" />
                <s className="cda-can-perde">{corte.perde}</s>
              </span>
              <span className="cda-can-nomes__conta">{t("cardapio.casa.canais.regra.nomes.conta", { letras: item.letras, limite: NOME_MAX_99FOOD })}</span>
            </span>
            <IrPara
              rotulo={t("cardapio.casa.canais.nomes.encurtar")}
              descricao={t("cardapio.casa.canais.nomes.encurtarRotulo", { nome: item.nome })}
              aoIr={() => abrirProduto(item.id, { bloco: "nome", foco: `produto.nome:${item.id}` })}
            />
          </li>
        );
      })}
    </ul>
  );
}
