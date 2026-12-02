import { useCallback, useEffect, useId, useMemo, useRef, useState, type DragEvent, type PointerEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, ArrowUpToLine, ChevronDown, GripVertical, TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../../../../auth/use-auth";
import { ApiError, api, type Product } from "../../../../../lib/api";
import { authenticationTransitionPending } from "../../../../../lib/authorization-session";
import { Button } from "../../../../../ui/components/Button";
import { PRODUCTS_KEY } from "../../../hooks/use-cardapio-data";
import { useListFlip } from "../../../hooks/use-list-flip";
import { useCasa, type CasaAreaId } from "../../casa-contexto";
import { CabecaDaCasa } from "../../casa-pecas";
import { areaDe } from "../../casa-registro";
import { nomeCurto } from "../../coluna/alcance";
import { useGuardaDoPolegar } from "../../movimento/guarda-do-polegar";
import { FotoMini } from "../../pecas/FotoMini";
import { LugarGuardado } from "../../pecas/LugarGuardado";
import { ItemDoPainel, PainelPreso } from "../../pecas/PainelPreso";
import { PerguntaNoLugar } from "../../pecas/PerguntaNoLugar";
import { RodapeDaCasa } from "../../pecas/RodapeDaCasa";
import {
  categoriasEmOrdem,
  itensDoRascunho,
  moverItem,
  ordemMudou,
  posicoesDaSecao,
  SECAO_SEM_CATEGORIA,
  secaoDaCategoria,
  secaoSemOrdem,
  type ItemDaVitrine,
} from "./ordem";
import { RecusaNoLugar } from "./resultado";
import "./categorias.css";

/*
 * A ORDEM DOS PRODUTOS (conceito 4.6, 1a+C; a pagina longa de Categorias, que
 * cobre o palco). Mostra a vitrine que o cliente recebe e e onde ela muda:
 *   - "Categorias" (ou de onde veio) volta; o nome da secao e o botao que
 *     troca de secao (as desligadas listadas, "Sem categoria" por ultimo), com
 *     a trava de uma secao por vez ("Salve ou desfaca a ordem desta antes de
 *     abrir outra.");
 *   - a lista: alca de 44 (arrastar so com ponteiro fino, e so pela alca: o
 *     arrasto que nasce nas setas ou no nome nao comeca; o dado do arrasto
 *     vai no `dataTransfer`, sem ele o Firefox nem comeca), subir, descer e
 *     "Por no topo"; a posicao real ("1o") so para quem aparece no link; quem
 *     nao aparece fica com "--" e o motivo; o anuncio do leitor de tela ("Calzone,
 *     agora em 2o de 12.");
 *   - o rascunho: "Salvar ordem" (o dourado) e "Desfazer a ordem"; enquanto ha
 *     rascunho, o selo do resumo diz "Alteracao nao salva" e sair pergunta. Ele
 *     vale para a secao e a loja em que nasceu: trocar de secao ou de loja (a
 *     troca de marca ja perguntou) o descarta, e ele nunca volta sozinho;
 *   - a pergunta de saida mora no rodape (conceito 4.11, "pergunta no lugar";
 *     GUIA 5.2): o "< Categorias" daqui pergunta ali, e, com o rascunho, o
 *     rodape se registra na casa (`receberSaida`) e a ida pedida de fora (o
 *     trilho, o voltar do navegador, outra marca) pergunta no mesmo lugar. As
 *     duas com a frase da casa ("Descartar as alteracoes que nao foram
 *     salvas?", o foco em "Continuar editando"), e uma so na tela: a que
 *     chega fecha a outra. No celular, como o produto aberto: o rodape nao se
 *     registra e a pergunta da casa sobe ao topo do palco;
 *   - as notas: onde a ordem vale, a secao nunca organizada e a categoria
 *     desligada;
 *   - a resposta do servidor: o conflito (409) traz a ordem de agora e diz
 *     isso no TOPO (conceito 4.6), como recusa (R 12/700 de perigo, o circulo),
 *     sem "Tentar de novo" (o rascunho velho saiu); a falha do servidor (500,
 *     antes do conserto do PUT /products/reorder) diz no rodape que depende
 *     de uma mudanca no servidor e a ordem de hoje continua (o rascunho fica,
 *     com "Tentar de novo"). A trava fica no topo em C 14 suave: nao impede
 *     vender, entao nada de ambar.
 * A gravacao e uma chamada so com a secao inteira (o contrato do servidor:
 * inativos inclusive), pela casa (`gravacao.acompanhar`: o selo diz
 * "Salvando" e a saida espera). O celular segue a secao e o produto que mexeu
 * e acompanha cada troca (conceito 4.6): a previa da coluna de origem "ordem"
 * (`coluna.setPrevia`) leva a ordem do rascunho a vitrine do celular, com o
 * selo "Previa, ainda nao salvo"; ela sai quando o rascunho sai (salvar,
 * desfazer, o 409, trocar de secao ou de loja) e quando a pagina sai.
 * Comentario sem acento (catraca de i18n).
 */

type Aviso =
  | { tipo: "salvou"; nome: string }
  | { tipo: "conflito" }
  | { tipo: "servidor" }
  | { tipo: "erro"; texto: string }
  | { tipo: "desfeita" }
  | null;

type Secao = { chave: string; categoriaId: string | null; nome: string; ativa: boolean };

/** O ponteiro fino (mouse) arrasta; o toque e o teclado usam as setas. */
function ponteiroFino(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(hover: hover) and (pointer: fine)").matches;
}

function seletorDo(id: string): string {
  const escapado = typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(id) : id.replace(/["\\]/g, "");
  return `[data-produto="${escapado}"]`;
}

export default function PaginaOrdemDosProdutos() {
  const { t } = useTranslation();
  const ctx = useCasa();
  const { lugar, chegada, data, ir, pode, rascunhos, gravacao, catalog, coluna, largura } = ctx;
  const { token } = useAuth();
  const queryClient = useQueryClient();
  const idDoTitulo = useId();
  const editar = pode.editar;
  const origem: CasaAreaId = chegada.veioDe ?? "categorias";
  /* A loja da lente: o rascunho e desta loja (a troca de marca ja perguntou por ele). */
  const loja = data.lens.activeBrandId ?? null;

  /* As secoes que a lente mostra, na ordem da loja; "Sem categoria" por ultimo, quando existe. */
  const secoes = useMemo<Secao[]>(() => {
    const lista: Secao[] = categoriasEmOrdem(data.categories).map((categoria) => ({ chave: categoria.id, categoriaId: categoria.id, nome: categoria.name, ativa: categoria.isActive }));
    if (data.products.some((produto) => !produto.categoryId)) lista.push({ chave: SECAO_SEM_CATEGORIA, categoriaId: null, nome: t("cardapio.casa.categorias.ordem.semCategoria"), ativa: true });
    return lista;
  }, [data.categories, data.products, t]);
  const secao = secoes.find((item) => item.chave === lugar.categoria) ?? secoes[0] ?? null;

  const base = useMemo(() => (secao ? secaoDaCategoria(data.allProducts, secao.categoriaId) : []), [secao, data.allProducts]);
  const idsDeHoje = useMemo(() => base.map((produto) => produto.id), [base]);
  const [rascunho, setRascunho] = useState<{ secao: string; loja: string | null; ids: readonly string[] } | null>(null);
  const doRascunho = rascunho && secao && rascunho.secao === secao.chave && rascunho.loja === loja ? rascunho.ids : null;
  const itens = useMemo(() => itensDoRascunho(base, doRascunho), [base, doRascunho]);
  const ids = useMemo(() => itens.map((produto) => produto.id), [itens]);
  const sujo = ordemMudou(idsDeHoje, ids);
  const vitrine = useMemo(() => posicoesDaSecao(itens, secao?.ativa ?? true), [itens, secao]);

  const [aviso, setAviso] = useState<Aviso>(null);
  const [salvando, setSalvando] = useState(false);
  const [trava, setTrava] = useState(false);
  const [anuncio, setAnuncio] = useState("");
  const [saindo, setSaindo] = useState(false);
  const [arrastando, setArrastando] = useState<number | null>(null);
  const [ancora, setAncora] = useState<HTMLElement | null>(null);
  const lista = useRef<HTMLOListElement | null>(null);
  const focoDepois = useRef<{ id: string; seta: string } | null>(null);
  useListFlip(lista, ids.join("|"), secao?.chave ?? "");

  /* O rascunho registrado: o selo diz "Alteracao nao salva" e sair da casa pergunta. */
  const nomeDaSecao = secao?.nome ?? "";
  const chaveDaSecao = secao?.chave ?? "";
  useEffect(() => {
    if (!sujo || !chaveDaSecao) return;
    return rascunhos.registrar(`ordem:${chaveDaSecao}`, { key: "cardapio.casa.categorias.ordem.rascunho", params: { nome: nomeDaSecao } });
  }, [sujo, chaveDaSecao, nomeDaSecao, rascunhos]);

  /* Trocou de secao ou de loja com o rascunho de outra: ele foi descartado (a
     trava, a guarda ou a troca de marca ja perguntaram) e nunca volta sozinho. */
  useEffect(() => {
    setRascunho((antes) => (antes && (antes.secao !== chaveDaSecao || antes.loja !== loja) ? null : antes));
  }, [chaveDaSecao, loja]);

  /* O celular segue a secao aberta. */
  const { marcar, setPrevia } = coluna;
  const categoriaDaSecao = secao?.categoriaId ?? null;
  useEffect(() => {
    if (categoriaDaSecao) marcar({ tipo: "categoria", categoria: categoriaDaSecao });
  }, [categoriaDaSecao, marcar]);

  /* E acompanha cada troca (conceito 4.6): a previa de ordem leva o rascunho a
     vitrine do celular, com o selo "Previa, ainda nao salvo". Sem rascunho
     (salvou, desfez, o 409, outra secao, outra loja) ou fora da pagina, sai. */
  const idsAgora = useRef(ids);
  idsAgora.current = ids;
  const previaDaSecao = sujo && secao ? `${secao.chave}|${ids.join("|")}` : "";
  useEffect(() => {
    if (!previaDaSecao) return;
    setPrevia({ origem: "ordem", categoria: categoriaDaSecao, ids: idsAgora.current });
    return () => setPrevia(null);
  }, [previaDaSecao, categoriaDaSecao, setPrevia]);

  /* A pergunta de saida da casa por rascunho mora no rodape desta pagina enquanto ha rascunho
     (`receberSaida`). No celular, como o produto aberto, o rodape nao se registra: ela sobe ao
     topo do palco. */
  const registraSaida = editar && sujo && largura !== "celular";
  const { receberSaida } = gravacao;
  useEffect(() => (registraSaida ? receberSaida() : undefined), [registraSaida, receberSaida]);
  const saidaAqui = registraSaida ? gravacao.saidaNoLugar : null;

  /* Depois de mover pelas setas, o foco fica no mesmo botao da mesma linha. */
  useEffect(() => {
    const pedido = focoDepois.current;
    if (!pedido) return;
    focoDepois.current = null;
    lista.current?.querySelector<HTMLElement>(`${seletorDo(pedido.id)} [data-seta="${pedido.seta}"]`)?.focus();
  }, [ids]);

  const mover = useCallback(
    (de: number, para: number, seta: string | null) => {
      if (!editar || !secao || de === para) return;
      const proximos = moverItem(ids, de, para);
      const movido = itens[de];
      if (!movido) return;
      if (seta) focoDepois.current = { id: movido.id, seta };
      setAviso(null);
      setTrava(false);
      setRascunho({ secao: secao.chave, loja, ids: proximos });
      setAnuncio(t("cardapio.casa.categorias.ordem.anuncio", { nome: movido.name, n: proximos.indexOf(movido.id) + 1, total: proximos.length }));
      marcar({ tipo: "produto", produto: movido.id });
    },
    [editar, secao, loja, ids, itens, t, marcar],
  );

  const desfazer = () => {
    setRascunho(null);
    setTrava(false);
    setAviso({ tipo: "desfeita" });
  };

  const salvar = async () => {
    if (!editar || !secao || !sujo || salvando || !token || authenticationTransitionPending()) return;
    setSalvando(true);
    setAviso(null);
    const enviados = [...ids];
    const nome = secao.nome;
    try {
      const saida = await gravacao.acompanhar(async () => {
        try {
          return { ok: true as const, salvos: await api.reorderProducts(token, { categoryId: secao.categoriaId, productIds: enviados }) };
        } catch (falha) {
          return { ok: false as const, falha };
        }
      });
      if (saida.ok) {
        /* A secao relida do servidor, ja na ordem nova, entra no cache (o celular acompanha). */
        const ordem = new Map(saida.salvos.map((produto) => [produto.id, produto.sortOrder]));
        queryClient.setQueryData<Product[]>(PRODUCTS_KEY, (antes) =>
          antes?.map((produto) => (ordem.has(produto.id) ? { ...produto, sortOrder: ordem.get(produto.id) as number } : produto)),
        );
        void queryClient.invalidateQueries({ queryKey: ["products"] });
        catalog.note({ key: "cardapio.casa.categorias.historico.ordem", params: { name: nome } }, { entity: "category", id: secao.chave, name: nome });
        setRascunho(null);
        setAviso({ tipo: "salvou", nome });
        return;
      }
      const { falha } = saida;
      if (falha instanceof ApiError && falha.status === 409) {
        /* Alguem mexeu no cardapio noutro lugar: a ordem de agora vence. */
        await queryClient.invalidateQueries({ queryKey: ["products"] });
        setRascunho(null);
        setAviso({ tipo: "conflito" });
      } else if (falha instanceof ApiError && falha.status >= 500) setAviso({ tipo: "servidor" });
      else setAviso({ tipo: "erro", texto: catalog.messageOf(falha) });
    } finally {
      setSalvando(false);
    }
  };

  const voltar = () => {
    if (sujo) {
      /* O gesto daqui vale mais que a pergunta de outra ida aberta no rodape: ela fecha e esta abre. */
      saidaAqui?.ficar();
      setSaindo(true);
      return;
    }
    ir({ pagina: null, area: origem, categoria: origem === "categorias" ? (secao?.categoriaId ?? null) : null });
  };
  const descartarEVoltar = () => {
    setSaindo(false);
    setRascunho(null);
    /* A pergunta ja foi feita aqui: a guarda da casa nao pergunta de novo pelo rascunho que sai. */
    ir({ pagina: null, area: origem, categoria: origem === "categorias" ? (secao?.categoriaId ?? null) : null }, { jaPerguntou: true });
  };
  /* A pergunta da casa (o trilho, o voltar do navegador, outra marca) chegou ao rodape: ela vale mais que a do "< Categorias". */
  useEffect(() => {
    if (saidaAqui) setSaindo(false);
  }, [saidaAqui]);

  const escolherSecao = (chave: string) => {
    setAncora(null);
    if (chave === secao?.chave) return;
    if (sujo) {
      setTrava(true);
      return;
    }
    setAviso(null);
    setTrava(false);
    ir({ categoria: chave }, { modo: "replace" });
  };

  const aoSoltar = (evento: DragEvent<HTMLLIElement>, para: number) => {
    evento.preventDefault();
    if (arrastando === null) return;
    mover(arrastando, para, null);
    setArrastando(null);
  };

  const semOrdem = !sujo && itens.length > 1 && secaoSemOrdem(base);
  const fino = ponteiroFino();

  /* O conflito mora no topo (a ordem de agora ja esta na tela); o rodape fica com o resto da resposta. */
  let mensagem = null;
  if (aviso?.tipo === "servidor")
    mensagem = <RecusaNoLugar classe="cda-cat-recusa" texto={t("cardapio.casa.categorias.ordem.servidor")} tentar={() => void salvar()} />;
  else if (aviso?.tipo === "erro") mensagem = <RecusaNoLugar classe="cda-cat-recusa" texto={aviso.texto} tentar={() => void salvar()} />;
  else if (aviso?.tipo === "salvou")
    mensagem = (
      <p className="cda-cat-ordem__aviso" role="status">
        {t("cardapio.casa.categorias.ordem.salvou", { nome: nomeCurto(aviso.nome) })}
      </p>
    );
  else if (aviso?.tipo === "desfeita")
    mensagem = (
      <p className="cda-cat-ordem__aviso" role="status">
        {t("cardapio.casa.categorias.ordem.desfeita")}
      </p>
    );

  /* A pergunta de saida, com a frase da casa (conceito 4.11; GUIA 5.2, no rodape) para o "< Categorias" daqui e
     para a ida pedida de fora (a da casa): a mesma de todo rascunho do Cardapio, o foco em "Continuar editando" e
     o Esc ficando. A chave troca a caixa quando uma toma o lugar da outra (o foco nasce de novo no lugar certo). */
  const escolhas = saidaAqui
    ? { chave: "saida-da-casa", ficar: saidaAqui.ficar, descartar: saidaAqui.sair }
    : saindo
      ? { chave: "saida-daqui", ficar: () => setSaindo(false), descartar: descartarEVoltar }
      : null;
  const pergunta = escolhas ? (
    <PerguntaNoLugar
      key={escolhas.chave}
      pergunta={t("cardapio.casa.estado.descartarPergunta")}
      manter={t("cardapio.casa.estado.continuarEditando")}
      confirmar={t("cardapio.casa.estado.descartar")}
      perigo
      aoManter={escolhas.ficar}
      aoConfirmar={escolhas.descartar}
    />
  ) : null;

  return (
    <section className="cdk-stage cda-cat-ordem" aria-labelledby={idDoTitulo} data-casa-area="ordem">
      {/* A cabeca unica (regua 4.7): "< Categorias" (ou de onde veio) a esquerda, o titulo e, nas acoes, a secao. Sem pergunta: a nota fica no corpo. */}
      <CabecaDaCasa
        id={idDoTitulo}
        titulo={t("cardapio.casa.categorias.ordem.titulo")}
        classe="cda-cat-ordem__cabeca"
        voltar={{ rotulo: t("cardapio.casa.voltarPara", { lugar: t(areaDe(origem).rotulo) }), aoVoltar: voltar, classe: "cda-cat-ordem__voltar" }}
        acoes={
          secao ? (
            <span className="cda-cat-ordem__secao" data-inv="J2 J2.sem-categoria-por-ultimo J2.desligadas-listadas J7">
              <Button
                variant="ghost"
                className="cda-cat-ordem__trocar"
                iconRight={<ChevronDown size={16} aria-hidden="true" />}
                aria-haspopup="menu"
                aria-expanded={ancora !== null}
                onClick={(evento) => setAncora(ancora ? null : evento.currentTarget)}
              >
                {secao.nome}
              </Button>
              <PainelPreso ancora={ancora} aberto={ancora !== null} aoFechar={() => setAncora(null)} rotulo={t("cardapio.casa.categorias.ordem.escolher")}>
                {secoes.map((item) => (
                  <ItemDoPainel key={item.chave} escolhido={item.chave === secao.chave} aoEscolher={() => escolherSecao(item.chave)}>
                    {item.ativa ? item.nome : t("cardapio.casa.categorias.semCategoria.desligada", { nome: item.nome })}
                  </ItemDoPainel>
                ))}
              </PainelPreso>
            </span>
          ) : undefined
        }
      />
      <div className="cdk-stage__body">
        <div className="cdk-stage__notes cda-cat-ordem__notas">
          {aviso?.tipo === "conflito" ? (
            <div data-inv="J8">
              <RecusaNoLugar classe="cda-cat-recusa" texto={t("cardapio.casa.categorias.ordem.conflito")} tentar={null} />
            </div>
          ) : null}
          {trava ? (
            <p className="cda-cat-ordem__aviso" role="alert" data-inv="J7">
              {t("cardapio.casa.categorias.ordem.trava")}
            </p>
          ) : null}
          <p className="cda-cat-ordem__nota" data-inv="7.aviso J1 Q3">
            {t("cardapio.casa.categorias.nota")}
          </p>
          {semOrdem ? (
            <p className="cda-cat-ordem__nota" data-inv="J9 J9.nunca-organizada">
              {t("cardapio.casa.categorias.ordem.semOrdem")}
            </p>
          ) : null}
          {secao && !secao.ativa ? (
            <p className="cda-cat-ordem__nota" data-inv="J9.desligada J4.categoria-desligada">
              {t("cardapio.casa.categorias.ordem.desligada", { nome: secao.nome })}
            </p>
          ) : null}
          {!editar ? <p className="cda-cat-ordem__nota">{t("cardapio.casa.estado.soLeitura")}</p> : null}
        </div>
        <div className="cdk-boardwrap">
          {!data.hasData ? (
            <LugarGuardado forma="linhas" />
          ) : !itens.length ? (
            <p className="cda-cat-ordem__vazia">{t("cardapio.casa.categorias.ordem.vazia", { nome: nomeDaSecao })}</p>
          ) : (
            <div className="cda-cat-ordem__rolagem">
              <ol
                ref={lista}
                className="cda-cat-ordem__lista"
                aria-label={t("cardapio.casa.categorias.ordem.lista", { nome: nomeDaSecao })}
                data-inv="7.ordenar D8 N.posicao T4 J3"
              >
                {vitrine.map((item, indice) => (
                  <ItemDaOrdem
                    key={item.produto.id}
                    item={item}
                    indice={indice}
                    total={vitrine.length}
                    editar={editar}
                    arrastavel={editar && fino}
                    arrastando={arrastando === indice}
                    aoMover={mover}
                    aoComecar={() => setArrastando(indice)}
                    aoTerminar={() => setArrastando(null)}
                    aoSoltar={(evento) => aoSoltar(evento, indice)}
                  />
                ))}
              </ol>
            </div>
          )}
        </div>
      </div>
      <p className="ros-sr-only" role="status" aria-live="polite" data-inv="J5.anuncio">
        {anuncio}
      </p>
      {/* O rodape so existe quando tem o que dizer (o rascunho, a resposta ou a pergunta de saida): vazio, seria uma faixa sem nada. */}
      {editar && (sujo || mensagem || pergunta) ? (
        <RodapeDaCasa
          pergunta={pergunta}
          esquerda={mensagem}
          direita={
            sujo ? (
              <span className="cda-cat-ordem__acoes" data-inv="J6 J6.rascunho J6.secao-inteira">
                <Button variant="ghost" onClick={desfazer}>
                  {t("cardapio.casa.categorias.ordem.desfazer")}
                </Button>
                <Button variant="primary" state={salvando ? "loading" : "idle"} onClick={() => void salvar()}>
                  {t("cardapio.casa.categorias.ordem.salvar")}
                </Button>
              </span>
            ) : null
          }
        />
      ) : null}
    </section>
  );
}

type ItemDaOrdemProps = {
  item: ItemDaVitrine;
  indice: number;
  total: number;
  editar: boolean;
  arrastavel: boolean;
  arrastando: boolean;
  aoMover: (de: number, para: number, seta: string | null) => void;
  aoComecar: () => void;
  aoTerminar: () => void;
  aoSoltar: (evento: DragEvent<HTMLLIElement>) => void;
};

/** Uma linha da ordem: a alca, a posicao real (ou "--" com o motivo), a foto, o nome e as setas. */
function ItemDaOrdem({ item, indice, total, editar, arrastavel, arrastando, aoMover, aoComecar, aoTerminar, aoSoltar }: ItemDaOrdemProps) {
  const { t } = useTranslation();
  const { produto, visibilidade, posicao } = item;
  const idDoNome = useId();
  /* A linha que acabou de mudar de lugar so aceita o toque 300 ms depois (a guarda do polegar). */
  const armado = useGuardaDoPolegar(`${produto.id}:${indice}`);
  /* O arrasto so vale quando nasce na alca (o dragstart sempre aponta a linha, entao o aperto diz de onde ele veio). */
  const pegouNaAlca = useRef(false);
  let motivo: string | null = null;
  if (visibilidade === "HIDDEN") motivo = t("cardapio.casa.categorias.ordem.motivoFora");
  else if (visibilidade === "SECTION_OFF") motivo = t("cardapio.casa.categorias.ordem.motivoDesligada");
  else if (visibilidade === "SOLD_OUT") motivo = t("cardapio.casa.categorias.ordem.esgotado");
  const classes = [
    "cda-cat-ordem__item",
    posicao === null ? "cda-cat-ordem__item--fora" : "",
    visibilidade === "SOLD_OUT" ? "cda-cat-ordem__item--esgotado" : "",
    arrastando ? "cda-cat-ordem__item--arrastando" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const tocar = (de: number, para: number, seta: string) => {
    if (!armado) return;
    aoMover(de, para, seta);
  };
  const apertou = (evento: PointerEvent<HTMLLIElement>) => {
    const alvo = evento.target as Partial<Element> | null;
    pegouNaAlca.current = Boolean(alvo && typeof alvo.closest === "function" && alvo.closest(".cda-cat-ordem__alca"));
  };
  const comecou = (evento: DragEvent<HTMLLIElement>) => {
    if (!pegouNaAlca.current) {
      evento.preventDefault();
      return;
    }
    evento.dataTransfer.setData("text/plain", produto.id);
    evento.dataTransfer.effectAllowed = "move";
    aoComecar();
  };
  const terminou = () => {
    pegouNaAlca.current = false;
    aoTerminar();
  };
  return (
    <li
      className={classes}
      data-produto={produto.id}
      data-flip-id={produto.id}
      draggable={arrastavel}
      onPointerDown={arrastavel ? apertou : undefined}
      onDragStart={arrastavel ? comecou : undefined}
      onDragEnd={arrastavel ? terminou : undefined}
      onDragOver={
        arrastavel
          ? (evento) => {
              evento.preventDefault();
              evento.dataTransfer.dropEffect = "move";
            }
          : undefined
      }
      onDrop={arrastavel ? aoSoltar : undefined}
    >
      {editar ? (
        <span className="cda-cat-ordem__alca" aria-hidden="true" data-inv="J5">
          <GripVertical size={16} />
        </span>
      ) : null}
      <span className="cda-cat-ordem__pos" data-inv="J4 J4.inativo J4.esgotado">
        {posicao !== null ? t("cardapio.casa.categorias.ordem.posicao", { n: posicao }) : t("cardapio.casa.categorias.ordem.semPosicao")}
      </span>
      <FotoMini tamanho={44} url={produto.imageUrl ?? null} nome={produto.name} rotulo={produto.name} />
      <span className="cda-cat-ordem__texto">
        <span className="cda-cat-ordem__nome" id={idDoNome}>
          {produto.name}
        </span>
        {motivo ? (
          <span className="cda-cat-ordem__motivo">
            {visibilidade === "SECTION_OFF" ? <TriangleAlert size={16} aria-hidden="true" /> : null}
            {motivo}
          </span>
        ) : null}
      </span>
      {editar ? (
        <span className="cda-cat-ordem__setas">
          <Button
            variant="ghost"
            className="cda-cat-seta"
            data-seta="subir"
            aria-label={t("cardapio.casa.categorias.ordem.subir", { nome: produto.name })}
            aria-disabled={indice === 0 || !armado ? true : undefined}
            onClick={() => indice > 0 && tocar(indice, indice - 1, "subir")}
          >
            <ArrowUp size={20} aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            className="cda-cat-seta"
            data-seta="descer"
            aria-label={t("cardapio.casa.categorias.ordem.descer", { nome: produto.name })}
            aria-disabled={indice >= total - 1 || !armado ? true : undefined}
            onClick={() => indice < total - 1 && tocar(indice, indice + 1, "descer")}
          >
            <ArrowDown size={20} aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            className="cda-cat-pornotopo"
            data-seta="topo"
            iconLeft={<ArrowUpToLine size={16} aria-hidden="true" />}
            aria-describedby={idDoNome}
            aria-disabled={indice === 0 || !armado ? true : undefined}
            onClick={() => indice > 0 && tocar(indice, 0, "topo")}
          >
            {t("cardapio.casa.categorias.ordem.topo")}
          </Button>
        </span>
      ) : null}
    </li>
  );
}
