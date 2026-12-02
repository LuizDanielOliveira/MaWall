import type { TFunction } from "i18next";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { canUndo, type HistoryEntry } from "../../../model/historico";
import { joinList } from "../../../model/texto";
import { useCasa, type CasaChegada } from "../../casa-contexto";
import { FOCO_DO_ACABOU } from "../../indice/focos";
import { useFalhaPorFora } from "../../use-gravacao";
import {
  aPausar,
  aVoltar,
  achar,
  entradasDoGesto,
  itemDaCelula,
  itemPausado,
  itensDaLente,
  linhasDosPausados,
  nomesDaFrase,
  palavrasDaBusca,
  produtosBloqueados,
  type AlvoDoGesto,
  type GestoDoAcabou,
  type ItemDoAcabou,
} from "./acabou";

/*
 * O ESTADO DO "O QUE ACABOU?" (conceito 4.1): a busca, a lista dos pausados
 * desta visita, os gestos de varias linhas ("Pausar os 5" e "Voltar todos a
 * vender") e o resultado deles com o Desfazer de uma vez (`desfazerVarios`).
 *
 * TUDO MORA NA CASA, COM A VISITA (`ctx.campos`; licao j da revisao D): o
 * palco e o celular (767) trocam de arvore e a busca, a lista dos pausados e
 * o resultado voltam como estavam; outra visita comeca do zero, e a troca de
 * loja limpa.
 *
 * A CHEGADA: o "Pausar tudo com calabresa" de Produtos chega com
 * `chegada.foco === "inicio.acabou"` e o termo: o campo ja vem com ele (a casa
 * da o foco ao `data-campo`). A chegada vale uma vez (a arvore que remonta na
 * mesma visita nao a le de novo); a que chega com a tela ja montada (a busca
 * do trilho com o Inicio aberto) troca o termo como a pessoa trocaria: o
 * resultado do gesto da outra busca sai.
 *
 * OS GESTOS NAO SAO OTIMISTAS: os produtos vao pelo lote do servidor (pausar
 * ou voltar, um lote atomico com o Desfazer atomico) e as opcoes pelo lote de
 * catalogo, com a frase do Inicio (a entrada que responde ao gesto e achada
 * por ela). A frase do resultado sai da resposta do servidor (licao c), nunca
 * da lista de antes: "Pausou 5 itens com calabresa." so com 5 aceitos. A
 * recusa de cada item fica nas recusas da casa (o selo diz "Nao foi salvo" e a
 * pergunta de saida tenta de novo), e aqui no lugar, com "Tentar de novo". O
 * lote que nem saiu (outra gravacao em andamento) nao deixa recusa na casa:
 * este gancho a registra no selo (`useFalhaPorFora`, chave "inicio:acabou")
 * e a solta no proximo resultado, na troca do termo, na troca de loja e ao
 * desmontar.
 *
 * O RESULTADO VALE PARA A BUSCA E A LOJA DO GESTO: a resposta que chega
 * depois de a pessoa trocar o termo (o campo nao trava) ou a loja e
 * descartada (as entradas continuam no historico, com o Desfazer do resumo):
 * a frase velha nunca fica sob a busca nova, e o "Tentar de novo" dela nunca
 * age sobre os achados de agora.
 *
 * O BLOQUEIO VENCE A PAUSA: o produto bloqueado (a mesma conta da linha e de
 * Produtos) nao conta como pausado nem volta a vender pelo "Voltar todos".
 * Comentario sem acento (catraca de i18n).
 */

/** O foco que leva ao campo do "O que acabou?" (o `data-campo` da busca); mora em indice/focos.ts. */
export { FOCO_DO_ACABOU };

/** As frases do lote de catalogo do Inicio (o historico e o Desfazer acham o gesto por elas). */
export const ROTULO_DA_PAUSA = "cardapio.casa.inicio.acabou.historico.pausouComTermo";
export const ROTULO_DA_VOLTA = "cardapio.casa.inicio.acabou.historico.voltou";

/** A chave da falha do gesto que nem saiu, no selo da casa (`gravacao.registrarFalha`, comeca pela area). */
export const FALHA_DO_GESTO = "inicio:acabou";

export type ResultadoDoAcabou = GestoDoAcabou & {
  termo: string;
  /** Quantos o servidor aceitou e quantos foram pedidos (itens no pausar; linhas no voltar). */
  feitos: number;
  total: number;
  /** Os nomes do que o servidor recusou (ou do que nem saiu: outra gravacao em andamento). */
  falhos: readonly string[];
  motivo: string | null;
};

/** O que o Desfazer do resultado diz, lido do historico (o estado de cada entrada do gesto). */
export type DesfazerDoAcabou =
  | { estado: "aberto"; entradas: readonly HistoryEntry[]; desde: number }
  | { estado: "desfeito" }
  | { estado: "recusado"; nomes: readonly string[] }
  | { estado: "nenhum" };

/**
 * Os nomes de uma frase de retorno no lugar, juntos no idioma da tela: curtos
 * e sem repetir (`nomesDaFrase`), "A e B" ou "A, B e mais 3".
 */
export function juntarNomes(t: TFunction, idioma: string, nomes: readonly string[]): string {
  const ditos = nomesDaFrase(nomes);
  return ditos.mais > 0
    ? t("cardapio.casa.inicio.heroi.nomesEMais", { a: ditos.nomes[0] ?? "", b: ditos.nomes[1] ?? "", count: ditos.mais })
    : joinList(idioma, ditos.nomes);
}

/* A chegada lida (o objeto da chegada vale a visita inteira; a arvore que remonta nao le de novo). */
const CHEGADAS_LIDAS = new WeakSet<CasaChegada>();

function lerConjunto(texto: string | undefined): ReadonlySet<string> {
  if (!texto) return new Set();
  try {
    const lido: unknown = JSON.parse(texto);
    return new Set(Array.isArray(lido) ? lido.filter((item): item is string => typeof item === "string") : []);
  } catch {
    return new Set();
  }
}

function textos(valor: unknown): string[] {
  return Array.isArray(valor) ? valor.filter((item): item is string => typeof item === "string") : [];
}

function lerResultado(texto: string | undefined): ResultadoDoAcabou | null {
  if (!texto) return null;
  try {
    const lido: unknown = JSON.parse(texto);
    if (!lido || typeof lido !== "object") return null;
    const r = lido as Record<string, unknown>;
    if ((r.acao !== "pausar" && r.acao !== "voltar") || typeof r.desde !== "number" || typeof r.rotulo !== "string") return null;
    return {
      acao: r.acao,
      desde: r.desde,
      rotulo: r.rotulo,
      produtos: textos(r.produtos),
      opcoes: textos(r.opcoes),
      termo: typeof r.termo === "string" ? r.termo : "",
      feitos: typeof r.feitos === "number" ? r.feitos : 0,
      total: typeof r.total === "number" ? r.total : 0,
      falhos: textos(r.falhos),
      motivo: typeof r.motivo === "string" ? r.motivo : null,
    };
  } catch {
    return null;
  }
}

/** Os nomes do que cada entrada do gesto mexeu (a frase da recusa do Desfazer). */
function nomesDasEntradas(entradas: readonly HistoryEntry[]): string[] {
  const nomes: string[] = [];
  for (const entrada of entradas) {
    const deles = entrada.bulk ? entrada.bulk.items.map((item) => item.productName) : entrada.catalog ? entrada.catalog.items.map((item) => item.name) : [entrada.productName];
    for (const nome of deles) if (nome && !nomes.includes(nome)) nomes.push(nome);
  }
  return nomes;
}

/** O estado do Desfazer do resultado, pelas entradas do gesto no historico. */
export function desfazerDoResultado(entradas: readonly HistoryEntry[]): DesfazerDoAcabou {
  if (!entradas.length) return { estado: "nenhum" };
  const recusadas = entradas.filter((entrada) => entrada.status === "refused");
  if (recusadas.length) return { estado: "recusado", nomes: nomesDasEntradas(recusadas) };
  if (entradas.every((entrada) => entrada.status === "done")) return { estado: "desfeito" };
  const abertas = entradas.filter(canUndo);
  if (!abertas.length) return { estado: "nenhum" };
  return { estado: "aberto", entradas: abertas, desde: Math.max(...abertas.map((entrada) => entrada.at)) };
}

/** As linhas que um gesto de volta pegou por inteiro (o que o servidor aceitou em todos os grupos da linha). */
function linhasFeitas(linhas: readonly ItemDoAcabou[], alvo: AlvoDoGesto, produtosFalhos: ReadonlySet<string>, opcoesFalhas: ReadonlySet<string>) {
  const produtos = new Set(alvo.produtos.map((produto) => produto.id));
  const opcoes = new Set(alvo.celulas.map((celula) => celula.opcao.id));
  let pedidas = 0;
  let feitas = 0;
  for (const linha of linhas) {
    const ids = linha.tipo === "produto" ? [linha.produto.id].filter((id) => produtos.has(id)) : linha.celulas.map((celula) => celula.opcao.id).filter((id) => opcoes.has(id));
    if (!ids.length) continue;
    pedidas += 1;
    const falhou = linha.tipo === "produto" ? ids.some((id) => produtosFalhos.has(id)) : ids.some((id) => opcoesFalhas.has(id));
    if (!falhou) feitas += 1;
  }
  return { pedidas, feitas };
}

export type EstadoDoAcabou = {
  termo: string;
  setTermo: (termo: string) => void;
  temTexto: boolean;
  /** Todo o cardapio da lente que vende (produtos, sabores e opcoes). */
  itens: readonly ItemDoAcabou[];
  achados: readonly ItemDoAcabou[];
  /** As linhas da lista dos pausados desta visita (as pausadas agora e as que ja estiveram). */
  linhasPausadas: readonly ItemDoAcabou[];
  /** "PAUSADOS AGORA - 3": as linhas pausadas agora (o heroi completo diz o mesmo numero). */
  pausadosAgora: number;
  paraPausar: AlvoDoGesto;
  paraVoltar: AlvoDoGesto;
  /** As linhas que "Voltar todos a vender" volta (as pausadas agora da lista). */
  linhasParaVoltar: number;
  gravando: "pausar" | "voltar" | null;
  pausar: () => Promise<void>;
  voltar: () => Promise<void>;
  resultado: ResultadoDoAcabou | null;
  desfazer: DesfazerDoAcabou;
  /** O Desfazer de uma vez esta no ar (as linhas trocam secas, como no gesto). */
  desfazendo: boolean;
  /** O Desfazer recusado pelo servidor sem leitura (a falha de rede ao desfazer). */
  falhaAoDesfazer: boolean;
  aoDesfazer: () => Promise<void>;
};

export function useAcabou(): EstadoDoAcabou {
  const { t, i18n } = useTranslation();
  const ctx = useCasa();
  const { data, campos, coluna, chegada, historico, pode, prontidao } = ctx;
  const visita = coluna.visita;
  const chaves = useMemo(
    () => ({ termo: `inicio.acabou.termo@${visita}`, vistos: `inicio.acabou.vistos@${visita}`, resultado: `inicio.acabou.resultado@${visita}` }),
    [visita],
  );
  const falhaNoSelo = useFalhaPorFora(FALHA_DO_GESTO);
  const { soltar: soltarFalha } = falhaNoSelo;

  /* A geracao da busca e da loja: o resultado de um gesto so vale se ela nao mudou enquanto ele ia ao servidor. */
  const geracao = useRef(0);

  /* ---------- a busca ---------- */

  const [termo, setTermoCru] = useState<string>(() => {
    const guardado = campos.lerRascunho(chaves.termo);
    if (guardado !== undefined) return guardado;
    return chegada.foco === FOCO_DO_ACABOU && chegada.termo && !CHEGADAS_LIDAS.has(chegada) ? chegada.termo : "";
  });
  const [resultado, setResultadoCru] = useState<ResultadoDoAcabou | null>(() => lerResultado(campos.lerRascunho(chaves.resultado)));
  const [falhaAoDesfazer, setFalhaAoDesfazer] = useState(false);

  const setResultado = useCallback(
    (novo: ResultadoDoAcabou | null) => {
      /* Cada resultado novo (ou nenhum) solta a falha do gesto anterior no selo. */
      soltarFalha();
      setResultadoCru(novo);
      setFalhaAoDesfazer(false);
      campos.guardarRascunho(chaves.resultado, novo ? JSON.stringify(novo) : undefined);
    },
    [campos, chaves.resultado, soltarFalha],
  );

  const setTermo = useCallback(
    (novo: string) => {
      geracao.current += 1;
      setTermoCru(novo);
      campos.guardarRascunho(chaves.termo, novo);
      /* O resultado de um gesto vale para a busca em que foi feito. */
      setResultado(null);
    },
    [campos, chaves.termo, setResultado],
  );

  /* A chegada com o termo, uma vez por visita (a que chega com a tela ja montada tambem, como a pessoa escreveria). */
  useEffect(() => {
    if (chegada.foco !== FOCO_DO_ACABOU || !chegada.termo || CHEGADAS_LIDAS.has(chegada)) return;
    CHEGADAS_LIDAS.add(chegada);
    setTermo(chegada.termo);
  }, [chegada, setTermo]);

  /* ---------- o cardapio da lente ---------- */

  const bloqueados = useMemo(
    () => produtosBloqueados(data.products, { porProduto: prontidao.porProduto, views: data.views }),
    [data.products, prontidao.porProduto, data.views],
  );
  const itens = useMemo(
    () => itensDaLente({ produtos: data.products, gruposPorId: data.groupsById, bloqueados }),
    [data.products, data.groupsById, bloqueados],
  );
  const temTexto = palavrasDaBusca(termo).length > 0;
  const achados = useMemo(() => (temTexto ? achar(itens, termo) : []), [itens, termo, temTexto]);

  /* ---------- os pausados desta visita ---------- */

  const [vistos, setVistos] = useState<ReadonlySet<string>>(() => lerConjunto(campos.lerRascunho(chaves.vistos)));
  const pausadosAgoraLista = useMemo(() => itens.filter(itemPausado), [itens]);
  useEffect(() => {
    const novos = pausadosAgoraLista.map((item) => item.chave).filter((chave) => !vistos.has(chave));
    if (!novos.length) return;
    const proximo = new Set([...vistos, ...novos]);
    setVistos(proximo);
    campos.guardarRascunho(chaves.vistos, JSON.stringify([...proximo]));
  }, [pausadosAgoraLista, vistos, campos, chaves.vistos]);
  const linhasPausadas = useMemo(() => linhasDosPausados(itens, vistos), [itens, vistos]);

  /* A troca de loja: a casa ja limpou os rascunhos; a tela montada zera o que mostra (e o gesto no ar perde a vez). */
  const marca = data.lens.activeBrandId;
  const marcaAntes = useRef(marca);
  useEffect(() => {
    if (marcaAntes.current === marca) return;
    marcaAntes.current = marca;
    geracao.current += 1;
    soltarFalha();
    setTermoCru("");
    setResultadoCru(null);
    setFalhaAoDesfazer(false);
    setVistos(new Set());
  }, [marca, soltarFalha]);

  const paraPausar = useMemo(() => aPausar(achados), [achados]);
  const paraVoltar = useMemo(() => aVoltar(linhasPausadas), [linhasPausadas]);
  const linhasParaVoltar = useMemo(() => linhasPausadas.filter(itemPausado).length, [linhasPausadas]);

  /* ---------- os gestos de varias linhas ---------- */

  const agora = useRef({ achados, linhasPausadas, termo, ctx });
  agora.current = { achados, linhasPausadas, termo, ctx };
  const [gravando, setGravando] = useState<"pausar" | "voltar" | null>(null);
  const correndo = useRef(false);
  /* O gesto de agora, para o "Tentar de novo" da pergunta de saida (a falha do gesto que nem saiu). */
  const repetir = useRef<(acao: "pausar" | "voltar") => Promise<void>>(async () => undefined);

  const mandar = useCallback(
    async (acao: "pausar" | "voltar") => {
      const atual = agora.current;
      if (correndo.current || !atual.ctx.pode.editar) return;
      const linhas = acao === "pausar" ? atual.achados : atual.linhasPausadas;
      const alvo = acao === "pausar" ? aPausar(linhas) : aVoltar(linhas);
      if (!alvo.total) return;
      const { bulk, catalog } = atual.ctx;
      const desde = atual.ctx.historico.entries[0]?.id ?? 0;
      const termoDoGesto = atual.termo.trim();
      const rotulo = acao === "pausar" ? ROTULO_DA_PAUSA : ROTULO_DA_VOLTA;
      const vezDoGesto = geracao.current;
      const lojaDoGesto = atual.ctx.data.lens.activeBrandId;
      correndo.current = true;
      setGravando(acao);
      try {
        const [lote, lista] = await Promise.all([
          alvo.produtos.length ? bulk.runServer(acao === "pausar" ? "pause" : "resume", alvo.produtos) : Promise.resolve(null),
          alvo.celulas.length
            ? catalog.patchMany(
                alvo.celulas.map((celula) => itemDaCelula(celula, acao === "voltar")),
                { key: rotulo, params: acao === "pausar" ? { termo: termoDoGesto } : {} },
              )
            : Promise.resolve(null),
        ]);
        /* A busca ou a loja mudaram enquanto o gesto ia: o resultado e de outra tela (o historico guarda as entradas). */
        if (geracao.current !== vezDoGesto || agora.current.ctx.data.lens.activeBrandId !== lojaDoGesto) return;
        /* O que nao saiu (outra gravacao em andamento devolve null) conta como recusado. */
        const produtosFalhos = alvo.produtos.filter((produto) => !lote || lote.keepIds.includes(produto.id));
        const celulasFalhas = alvo.celulas.filter((celula) => !lista || lista.failed.some((item) => item.id === celula.opcao.id));
        const motivoDoLote = lote?.lines.find((linha) => linha.tone === "bad")?.params?.reason;
        const naoSaiu = (alvo.produtos.length > 0 && !lote) || (alvo.celulas.length > 0 && !lista);
        const motivo = (typeof motivoDoLote === "string" && motivoDoLote) || lista?.reason || (naoSaiu ? t("cardapio.casa.inicio.acabou.ocupado") : null);
        const falhos: string[] = [];
        for (const nome of [...produtosFalhos.map((produto) => produto.name), ...celulasFalhas.map((celula) => celula.opcao.name)]) {
          if (!falhos.includes(nome)) falhos.push(nome);
        }
        const contas =
          acao === "pausar"
            ? { feitos: alvo.total - produtosFalhos.length - celulasFalhas.length, total: alvo.total }
            : (() => {
                const linhasDaVolta = linhasFeitas(
                  linhas,
                  alvo,
                  new Set(produtosFalhos.map((produto) => produto.id)),
                  new Set(celulasFalhas.map((celula) => celula.opcao.id)),
                );
                return { feitos: linhasDaVolta.feitas, total: linhasDaVolta.pedidas };
              })();
        setResultado({
          acao,
          desde,
          rotulo,
          produtos: alvo.produtos.map((produto) => produto.id),
          opcoes: alvo.celulas.map((celula) => celula.opcao.id),
          termo: termoDoGesto,
          feitos: contas.feitos,
          total: contas.total,
          falhos,
          motivo: falhos.length ? motivo : null,
        });
        /* O lote que nem saiu nao deixou recusa na casa: o selo diz "Nao foi salvo" pela falha registrada aqui. */
        if (naoSaiu && falhos.length) {
          falhaNoSelo.registrar(juntarNomes(t, i18n.language, falhos), () => repetir.current(acao));
        }
      } finally {
        correndo.current = false;
        setGravando(null);
      }
    },
    [setResultado, falhaNoSelo, t, i18n.language],
  );
  repetir.current = mandar;

  const pausar = useCallback(() => mandar("pausar"), [mandar]);
  const voltar = useCallback(() => mandar("voltar"), [mandar]);

  /* ---------- o Desfazer do resultado ---------- */

  const entradas = historico.entries;
  const entradasDoResultado = useMemo(() => (resultado ? entradasDoGesto(entradas, resultado) : []), [resultado, entradas]);
  const desfazer = useMemo(() => desfazerDoResultado(entradasDoResultado), [entradasDoResultado]);
  const [desfazendo, setDesfazendo] = useState(false);
  const desfazendoAgora = useRef(false);
  const aoDesfazer = useCallback(async () => {
    if (desfazer.estado !== "aberto" || desfazendoAgora.current) return;
    desfazendoAgora.current = true;
    setFalhaAoDesfazer(false);
    setDesfazendo(true);
    try {
      const saida = await agora.current.ctx.historico.desfazerVarios(desfazer.entradas);
      /* A recusa (mudou depois) ja fica nas entradas; a falha (sem rede) fica aqui, e a entrada continua para tentar de novo. */
      if (!saida.recusadas.length && saida.falharam.length) setFalhaAoDesfazer(true);
    } finally {
      desfazendoAgora.current = false;
      setDesfazendo(false);
    }
  }, [desfazer]);

  /* Sem permissao de editar, nenhum gesto (a busca continua: ver o que acabou). */
  const podeEditar = pode.editar;

  return {
    termo,
    setTermo,
    temTexto,
    itens,
    achados,
    linhasPausadas,
    pausadosAgora: pausadosAgoraLista.length,
    paraPausar: podeEditar ? paraPausar : { produtos: [], celulas: [], total: 0 },
    paraVoltar: podeEditar ? paraVoltar : { produtos: [], celulas: [], total: 0 },
    linhasParaVoltar: podeEditar ? linhasParaVoltar : 0,
    gravando,
    pausar,
    voltar,
    resultado,
    desfazer,
    desfazendo,
    falhaAoDesfazer,
    aoDesfazer,
  };
}
