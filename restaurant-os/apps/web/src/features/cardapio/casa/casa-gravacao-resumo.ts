import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ContextType,
  type RefObject,
} from "react";
import type { MenuNavigationContext } from "../../../components/menu/menu-navigation";
import type { ModifierGroup, Product } from "../../../lib/api";
import { setBrandSwitchGuard } from "../../../lib/brand-switch-guard";
import { formatTime } from "../../../ui/formatters";
import { useWorkspaceNavigationGuard } from "../../../ui/use-workspace-navigation-guard";
import {
  requestWorkspaceNavigation,
  WORKSPACE_NAVIGATION_REQUEST,
  type WorkspaceNavigationRequest,
} from "../../../ui/workspace-navigation";
import type { BulkActions, BulkOutcome, ManyAction } from "../hooks/use-bulk-actions";
import type { CardapioActions } from "../hooks/use-cardapio-actions";
import type { CatalogActions } from "../hooks/use-catalog-actions";
import { BULK_ACTIONS, type BulkAction, type Change, type HistoryEntry, type HistoryStore } from "../model/historico";
import { splitForBulk, type ServerBulkAction } from "../model/lote";
import type { Outcome, PaginaActions } from "../pagina/use-pagina-actions";
import type {
  CasaContexto,
  CasaEstadoDaGravacao,
  CasaLote,
  CasaPaginaActions,
  CasaPode,
  CasaSaida,
  CasaSegurarTroca,
  CasaTexto,
} from "./casa-contexto";
import { assinarEnvios, chaveDoEnvioDaOpcao, chaveDoEnvioDoProduto, enviosEmCurso, escrever, lerRegistro } from "./envios-de-foto";

/*
 * O SELO DO RESUMO, OS RASCUNHOS E A GUARDA DE SAIDA (plano 2.3; conceito
 * 3.3 e 4.11).
 *
 * O selo diz a verdade da gravacao inteira da tela:
 *   muted  sem permissao de editar ("So leitura");
 *   busy   alguma gravacao em andamento ha mais de 400 ms ("Salvando...");
 *   bad    uma falha a vista ("Nao foi salvo", com o "confira");
 *   warn   um rascunho registrado, da ficha tecnica ou dos codigos fiscais;
 *   ok     tudo aceito, com a hora da ultima mudanca ("Tudo salvo" e "19:41").
 * Ele so volta a ok quando a ultima pendencia passa: o defeito de antes,
 * "Tudo salvo" logo depois de uma recusa, nao volta. Contam como gravacao e
 * como falha as sete fontes: o campo de produto, o catalogo (inclusive o
 * lote de catalogo, `patchMany`), o lote de produtos, as acoes de pagina
 * (produto novo, copia, ordem, categoria e opcao novas), o Desfazer de lote
 * ou de catalogo que falhou, a foto (o registro dos envios, envios-de-foto.ts:
 * subindo e gravacao; o envio que falhou com o arquivo guardado, ou a foto que
 * subiu e nao foi gravada, e falha, "foto:<chave do envio>", contada uma vez
 * com a recusa do PATCH dela) e a gravacao por fora das acoes (`acompanhar`
 * conta o "Salvando..."; a recusa que a area mostra no lugar entra pelo
 * registro de falhas por fora, `registrarFalha`). Os ganchos de lote e de pagina
 * so diziam a recusa a quem pediu; a casa os embrulha (`useLoteDaCasa`,
 * `useCatalogoDaCasa`, `usePaginaDaCasa`) e e o embrulho que vai para o
 * contexto. A recusa de um lote cai quando o mesmo produto (ou item) passa
 * num lote seguinte ou quando uma mudanca aceita mais nova grava por cima o
 * mesmo campo, por qualquer caminho: o embrulho assina o historico, como
 * use-cardapio-actions faz com as falhas de campo. Na nova tentativa a falha
 * some antes da resposta: nos primeiros 400 ms o selo guarda o estado de
 * antes, nunca melhora sem resposta.
 *
 * O rascunho de campo mora fora do componente (`campos`): mudar a largura
 * remonta a linha de um para dois andares sem perder o texto nem o foco. A
 * troca que espera o campo perder o foco (`useSemTrocarDigitando`, a coluna
 * nunca troca de objeto enquanto a pessoa digita) mora junto, exportada para
 * os testes.
 *
 * A GUARDA DE SAIDA e da casa (ela e o provedor da navegacao do Cardapio,
 * no lugar do `MenuNavigationGuard`, cuja janela nao e a da conceito). Os
 * tres caminhos de sair (o trilho do app, outra marca, o voltar do navegador
 * para fora do Cardapio) passam pela mesma decisao: com gravacao em
 * andamento, espera ate 2 s com "Terminando de salvar..." no selo e segue;
 * com falha ou rascunho, abre a pergunta de saida. A por falha o trilho
 * desenha presa ao selo (`gravacao.saida`); a por rascunho mora no lugar do
 * rascunho (`gravacao.saidaNoLugar`: no rodape do produto aberto, da pagina
 * Ordem (com rascunho) ou do Trazer) quando ha lugar registrado
 * (`receberSaida`), senao tambem no selo: no celular nenhum se registra e
 * ela fica no selo, no topo do palco. Andar dentro do Cardapio so pergunta
 * por rascunho (a falha continua a vista); com rascunho,
 * a gravacao da casa em andamento faz a ida esperar, e ela segue sozinha se a
 * gravacao limpou o rascunho ("Salvar ficha" e logo "< Produtos"). Os
 * editores de antes que moram dentro da casa (`useMenuEditorGuard`) entram na
 * mesma conta. "Sair sem salvar" para fora desiste de tudo o que nao foi
 * salvo: limpa as recusas das acoes, do catalogo, do lote e das paginas, as
 * falhas por fora, o Desfazer que falhou e o erro da foto que nao subiu (a
 * troca de marca nao desmonta a casa: sem isto o selo seguiria em "Nao foi
 * salvo" e toda saida perguntaria de novo).
 * Comentario sem acento (catraca de i18n).
 */

/** "Salvando..." so aparece passado este tempo de gravacao continua. */
export const ESPERA_DO_SELO_MS = 400;
/** Quanto a saida espera a gravacao terminar. */
export const ESPERA_DA_SAIDA_MS = 2000;
/** Quanto a casa espera o campo de destino aparecer (pedaco sob demanda) para dar o foco. */
export const ESPERA_DO_FOCO_MS = 2000;
/** De quanto em quanto a saida que espera confere de novo os editores de antes (eles nao avisam). */
const PASSO_DA_ESPERA_MS = 150;

/* ---------- o selo ---------- */

export type EntradaDoSelo = {
  podeEditar: boolean;
  /** Gravando ha mais de 400 ms, ou terminando antes de sair. */
  gravando: boolean;
  falhas: number;
  rascunhos: number;
  /**
   * O estado parado de antes da gravacao que acabou de comecar (ha menos de
   * 400 ms). A nova tentativa apaga a falha antes de enviar: sem isto o selo
   * diria "Tudo salvo" enquanto a resposta nao chega.
   */
  antes?: CasaEstadoDaGravacao | null;
};

const PESO_DO_SELO: Readonly<Record<CasaEstadoDaGravacao, number>> = { ok: 0, warn: 1, bad: 2, busy: 3, muted: 4 };

/** O estado do selo do resumo. A ordem decide quem fala quando ha mais de um. */
export function estadoDoSelo({ podeEditar, gravando, falhas, rascunhos, antes = null }: EntradaDoSelo): CasaEstadoDaGravacao {
  if (!podeEditar) return "muted";
  if (gravando) return "busy";
  const agora: CasaEstadoDaGravacao = falhas > 0 ? "bad" : rascunhos > 0 ? "warn" : "ok";
  if ((antes === "bad" || antes === "warn") && PESO_DO_SELO[antes] > PESO_DO_SELO[agora]) return antes;
  return agora;
}

function textos(fonte: object, campo: string): readonly string[] {
  const valor: unknown = (fonte as Record<string, unknown>)[campo];
  return Array.isArray(valor) ? valor.filter((item): item is string => typeof item === "string") : [];
}

function sinal(fonte: object, campo: string): boolean {
  return (fonte as Record<string, unknown>)[campo] === true;
}

export type FontesDasFalhas = {
  /** As acoes de produto (`errorKeys` "ID:campo"). */
  produtos: object;
  /** As acoes de catalogo (`errorKeys` "entidade:ID:campo"). */
  catalogo: object;
  /** O lote da casa (`errorKeys` "acao:ID"). */
  lote?: object;
  /** As acoes de pagina da casa (`errorKeys` "chave"). */
  pagina?: object;
  /** O historico: o Desfazer de lote ou de catalogo que falhou ainda pode ser tentado de novo. */
  entradas?: readonly Pick<HistoryEntry, "id" | "kind" | "status">[];
};

/**
 * As falhas a vista, cada uma pela chave (as de `gravacao.falhas`). A fonte
 * que expoe `errorKeys` da a chave de cada falha; sem ela, a falha entra so
 * com o nome da fonte. O Desfazer de produto que falhou ja vem das acoes de
 * produto ("produto:ID:undo"); o de lote e o de catalogo vem do historico.
 */
export function falhasAVista({ produtos, catalogo, lote = {}, pagina = {}, entradas = [] }: FontesDasFalhas): readonly string[] {
  const lista: string[] = [];
  const somar = (fonte: object, nome: string) => {
    const chaves = textos(fonte, "errorKeys");
    for (const chave of chaves) lista.push(`${nome}:${chave}`);
    if (!chaves.length && sinal(fonte, "hasErrors")) lista.push(nome);
  };
  somar(produtos, "produto");
  somar(catalogo, "catalogo");
  somar(lote, "lote");
  somar(pagina, "pagina");
  for (const entrada of entradas) {
    if (entrada.status === "failed" && (entrada.kind === "bulk" || entrada.kind === "catalog")) lista.push(`desfazer:${entrada.id}`);
  }
  return lista;
}

const FOTO = "foto:";

/**
 * As fotos que nao foram salvas, cada uma pela chave do envio
 * ("foto:produto:ID", "foto:opcao:GRUPO:OPCAO", e a galeria e o video do
 * produto, "foto:galeria:ID" e "foto:video:ID"), lidas do registro dos envios
 * (conceito 4.11, "Gravacao sem rede": no campo e no selo): o envio falhou
 * depois de comecar e o arquivo ficou guardado para tentar de novo, ou a foto
 * subiu e nao foi gravada (`semGravar`). O arquivo recusado antes de enviar
 * (grande, tipo) so diz no campo: nada foi gravado. O cancelado tambem nao
 * conta, nem a foto que ainda sobe. A galeria e o video que falharam tentam
 * de novo no lugar, com o produto aberto (o registro mora fora da casa e
 * sobrevive a fechar o produto); aqui eles acendem o selo e entram na
 * pergunta de saida.
 */
export function falhasDasFotos(
  produtos: Iterable<{ id: string }>,
  grupos: Iterable<{ id: string; modifiers?: readonly { id: string }[] }>,
): readonly string[] {
  const lista: string[] = [];
  const somar = (chave: string) => {
    const registro = lerRegistro(chave);
    if (!registro.envio && ((registro.erro && registro.arquivo) || registro.semGravar)) lista.push(`${FOTO}${chave}`);
  };
  for (const produto of produtos) {
    somar(chaveDoEnvioDoProduto(produto.id));
    /* As chaves da galeria e do video sao as de areas/produto/envio-de-midia.ts. */
    somar(`galeria:${produto.id}`);
    somar(`video:${produto.id}`);
  }
  for (const grupo of grupos) for (const opcao of grupo.modifiers ?? []) somar(chaveDoEnvioDaOpcao(grupo.id, opcao.id));
  return lista;
}

/** A falha do campo da foto (o PATCH recusado) que a falha "foto:..." ja conta. */
function campoDaFoto(foto: string): string | null {
  const [, tipo, id, opcao] = foto.split(":");
  if (tipo === "produto" && id) return `produto:${id}:image`;
  if (tipo === "galeria" && id) return `produto:${id}:gallery`;
  if (tipo === "video" && id) return `produto:${id}:video`;
  if (tipo === "opcao" && opcao) return `catalogo:modifier:${opcao}:image`;
  return null;
}

/**
 * As falhas da casa com as das fotos, cada foto contada uma vez: a recusa do
 * PATCH da foto ("produto:ID:image") sai quando a falha "foto:..." da mesma
 * foto esta a vista, que e a que sabe tentar de novo com o produto fechado.
 */
export function somarFalhasDasFotos(daCasa: readonly string[], fotos: readonly string[]): readonly string[] {
  if (!fotos.length) return daCasa;
  const cobertas = new Set(fotos.map(campoDaFoto));
  return [...daCasa.filter((falha) => !cobertas.has(falha)), ...fotos];
}

/** "Sair sem salvar" com foto que nao foi salva: ela sai do registro (ele mora fora da casa e acenderia o selo na volta). */
function dispensarFotos(falhas: readonly string[]) {
  for (const falha of falhas) {
    if (!falha.startsWith(FOTO)) continue;
    const chave = falha.slice(FOTO.length);
    const registro = lerRegistro(chave);
    if (registro.envio || !(registro.erro || registro.semGravar)) continue;
    escrever(chave, { ...registro, erro: null, cancelado: false, arquivo: null, semGravar: null });
  }
}

type ComNome = { id: string; name: string };

export type FontesDosNomes = {
  produtos: readonly ComNome[];
  categorias: readonly ComNome[];
  pracas: readonly ComNome[];
  grupos: Iterable<ComNome & { modifiers?: readonly ComNome[] }>;
  entradas: readonly HistoryEntry[];
  /** O nome guardado de uma acao de pagina recusada. */
  pagina?: (chave: string) => string | null;
  /** O nome que a area deu a uma falha por fora (`registrarFalha`); null quando a chave nao e de la. */
  porFora?: (chave: string) => string | null;
};

function nomesDaEntrada(entrada: HistoryEntry): readonly string[] {
  if (entrada.bulk) return entrada.bulk.items.map((item) => item.productName);
  if (entrada.catalog) return entrada.catalog.items.map((item) => item.name);
  return entrada.productName ? [entrada.productName] : [];
}

/** O nome de cada coisa que nao foi salva, sem repetir, na ordem das falhas (a pergunta de saida). */
export function nomesDasFalhas(falhas: readonly string[], fontes: FontesDosNomes): readonly string[] {
  const nomes: string[] = [];
  const somar = (nome: string | null | undefined) => {
    if (nome && !nomes.includes(nome)) nomes.push(nome);
  };
  const doProduto = (id: string) => fontes.produtos.find((item) => item.id === id)?.name ?? null;
  let grupos: (ComNome & { modifiers?: readonly ComNome[] })[] | null = null;
  const lerGrupos = () => (grupos ??= [...fontes.grupos]);
  const doCatalogo = (entidade: string, id: string) => {
    if (entidade === "category") return fontes.categorias.find((item) => item.id === id)?.name ?? null;
    if (entidade === "station") return fontes.pracas.find((item) => item.id === id)?.name ?? null;
    if (entidade === "group") return lerGrupos().find((item) => item.id === id)?.name ?? null;
    for (const grupo of lerGrupos()) {
      const opcao = grupo.modifiers?.find((item) => item.id === id);
      if (opcao) return opcao.name;
    }
    return null;
  };
  for (const chave of falhas) {
    const deFora = fontes.porFora?.(chave);
    if (deFora) {
      somar(deFora);
      continue;
    }
    const [fonte = "", ...resto] = chave.split(":");
    if (fonte === "produto" && resto.length) somar(doProduto(resto[0]));
    else if (fonte === "lote" && resto.length >= 2) somar(doProduto(resto[1]));
    else if (fonte === "catalogo" && resto.length >= 2) somar(doCatalogo(resto[0], resto[1]));
    else if (fonte === "pagina" && resto.length) somar(fontes.pagina?.(resto.join(":")));
    else if (fonte === "foto" && (resto[0] === "produto" || resto[0] === "galeria" || resto[0] === "video") && resto.length >= 2)
      somar(doProduto(resto[1]));
    else if (fonte === "foto" && resto[0] === "opcao" && resto.length >= 3) somar(doCatalogo("modifier", resto[2]));
    else if (fonte === "desfazer" && resto.length) {
      const entrada = fontes.entradas.find((item) => String(item.id) === resto[0]);
      if (entrada) for (const nome of nomesDaEntrada(entrada)) somar(nome);
    }
  }
  return nomes;
}

/** Verdadeiro so depois de `ativo` passar `ms` ligado sem interrupcao. */
export function useDepoisDe(ativo: boolean, ms: number): boolean {
  const [passou, setPassou] = useState(false);
  useEffect(() => {
    if (!ativo) {
      setPassou(false);
      return;
    }
    const prazo = window.setTimeout(() => setPassou(true), ms);
    return () => window.clearTimeout(prazo);
  }, [ativo, ms]);
  return ativo && passou;
}

/* ---------- tentar de novo ---------- */

export type Tentativas = {
  /** Registra como tentar de novo a falha desta chave; devolve quem tira o registro. */
  registrar(chave: string, tentar: () => unknown): () => void;
  /**
   * Roda, uma de cada vez, as tentativas destas chaves (a mesma funcao so
   * uma vez: um lote recusado tenta de novo inteiro). `reserva` diz como
   * tentar a chave que ninguem registrou. Sem nenhuma, null.
   */
  rodar(chaves: readonly string[], reserva?: (chave: string) => (() => unknown) | null): Promise<void> | null;
};

export function criarTentativas(): Tentativas {
  const mapa = new Map<string, { vez: number; tentar: () => unknown }>();
  let vez = 0;
  return {
    registrar(chave, tentar) {
      vez += 1;
      const minha = vez;
      mapa.set(chave, { vez: minha, tentar });
      return () => {
        if (mapa.get(chave)?.vez === minha) mapa.delete(chave);
      };
    },
    rodar(chaves, reserva) {
      const fila: (() => unknown)[] = [];
      for (const chave of chaves) {
        const tentar = mapa.get(chave)?.tentar ?? reserva?.(chave) ?? null;
        if (tentar && !fila.includes(tentar)) fila.push(tentar);
      }
      if (!fila.length) return null;
      return (async () => {
        for (const tentar of fila) {
          try {
            await tentar();
          } catch {
            /* A recusa volta pelo proprio gancho (a falha continua a vista). */
          }
        }
      })();
    },
  };
}

/* ---------- o lote de produtos da casa ---------- */

/** A linha da barra do lote que diz que o servidor recusou produtos. */
export const LINHA_DA_RECUSA_DO_LOTE = "cardapio.bulk.failed";

export type ResultadoDoLote = { recusados: readonly string[]; aceitos: readonly string[]; motivo: string };

/**
 * O que um lote deixou: os produtos que o servidor recusou e os que passaram.
 * "servidor" e o lote de pausar, voltar e tirar do cardapio (`runServer`): so
 * vao os que estao no cardapio, e quem ficou de fora nao foi recusado.
 * "um-por-um" e o PATCH por produto (`runMany`): "zeraria o preco" e "tempo
 * fora do passo" barram antes de enviar, e ai nada foi gravado nem recusado
 * (null). O lote que nem comecou (outro rodando, sem permissao) tambem e null.
 */
export function resultadoDoLote(
  jeito: "servidor" | "um-por-um",
  produtos: readonly Product[],
  saida: BulkOutcome | null,
): ResultadoDoLote | null {
  if (!saida) return null;
  const recusa = saida.lines.find((linha) => linha.key === LINHA_DA_RECUSA_DO_LOTE);
  const razao = recusa?.params?.reason;
  const motivo = typeof razao === "string" ? razao : "";
  const mantidos = new Set(saida.keepIds);
  if (jeito === "servidor") {
    const { targets } = splitForBulk(produtos);
    return {
      recusados: targets.filter((produto) => mantidos.has(produto.id)).map((produto) => produto.id),
      aceitos: targets.filter((produto) => !mantidos.has(produto.id)).map((produto) => produto.id),
      motivo,
    };
  }
  if (!recusa && saida.lines.some((linha) => linha.tone === "bad")) return null;
  const recusados = recusa ? produtos.filter((produto) => mantidos.has(produto.id)).map((produto) => produto.id) : [];
  return { recusados, aceitos: produtos.map((produto) => produto.id).filter((id) => !recusados.includes(id)), motivo };
}

type RecusaDoLote = { produto: string; motivo: string; vez: number };

function soltarTudo(mapa: Map<string, () => void>) {
  for (const soltar of mapa.values()) soltar();
  mapa.clear();
}

/** O historico da tela, do jeito que os embrulhos o leem (`HistoryStore`). */
export type HistoricoDaCasa = Pick<HistoryStore, "subscribe" | "snapshot">;

/** Chama `aoChegar` com as mudancas aceitas que entram no historico depois da montagem. */
function useNovasDoHistorico(historico: HistoricoDaCasa | undefined, aoChegar: (novas: readonly HistoryEntry[]) => void) {
  const chegar = useRef(aoChegar);
  chegar.current = aoChegar;
  useEffect(() => {
    if (!historico) return;
    let visto = historico.snapshot()[0]?.id ?? 0;
    return historico.subscribe(() => {
      const novas = historico.snapshot().filter((entrada) => entrada.id > visto);
      if (!novas.length) return;
      visto = Math.max(visto, ...novas.map((entrada) => entrada.id));
      chegar.current(novas);
    });
  }, [historico]);
}

/* O campo que cada acao de lote decide: a recusa dela e sobre ele. */
const CAMPO_DA_ACAO: Readonly<Record<BulkAction, keyof Change>> = {
  pause: "isAvailable",
  resume: "isAvailable",
  deactivate: "isActive",
  restore: "isActive",
  price: "priceCents",
  category: "categoryId",
  station: "kitchenStationId",
  prep: "preparationTimeMinutes",
};

/* Os campos que cada acao de lote aceita grava de fato (tirar e por de volta levam a venda junto). */
const GRAVA_A_ACAO: Readonly<Record<BulkAction, readonly (keyof Change)[]>> = {
  pause: ["isAvailable"],
  resume: ["isAvailable"],
  deactivate: ["isActive", "isAvailable"],
  restore: ["isActive", "isAvailable"],
  price: ["priceCents"],
  category: ["categoryId"],
  station: ["kitchenStationId"],
  prep: ["preparationTimeMinutes"],
};

/**
 * As recusas de lote ("acao:ID") que uma mudanca aceita cobre: ela gravou no
 * mesmo produto o campo que a acao recusada decide. A venda trocada a mao
 * cobre a pausa e a volta recusadas (nao o tirar do cardapio); o preco novo,
 * o reajuste; categoria, praca, tempo, tirar e por de volta, a acao do mesmo
 * campo. Vale para a mudanca de um produto so e para cada produto de um lote
 * aceito; a do catalogo nao cobre produto.
 */
export function recusasCobertas(entrada: Pick<HistoryEntry, "kind" | "productId" | "after" | "bulk">): readonly string[] {
  const lote = entrada.kind === "bulk" ? entrada.bulk : undefined;
  const gravados: { produto: string; campos: readonly string[] }[] = lote
    ? lote.items.map((item) => ({ produto: item.productId, campos: GRAVA_A_ACAO[lote.action] }))
    : entrada.kind === "catalog" || !entrada.productId
      ? []
      : [{ produto: entrada.productId, campos: Object.keys(entrada.after) }];
  const chaves: string[] = [];
  for (const { produto, campos } of gravados) {
    for (const acao of BULK_ACTIONS) if (campos.includes(CAMPO_DA_ACAO[acao])) chaves.push(`${acao}:${produto}`);
  }
  return chaves;
}

/**
 * O lote de produtos da casa: o gancho de sempre, mais a recusa de cada
 * produto ("acao:ID") ate ele passar num lote da mesma acao, ate uma mudanca
 * aceita mais nova gravar por cima o mesmo campo (`recusasCobertas`, pelo
 * historico), ou ate quem desistiu chamar `clearErrors`. Cada recusa
 * registra como tentar de novo (o mesmo lote, so com os que continuam
 * recusados, com os produtos de agora).
 */
export function useLoteDaCasa(
  bulk: BulkActions,
  produtos: readonly Product[],
  tentativas: Tentativas,
  historico?: HistoricoDaCasa,
): CasaLote {
  const [recusas, setRecusas] = useState<ReadonlyMap<string, RecusaDoLote>>(() => new Map());
  const recusasAgora = useRef(recusas);
  recusasAgora.current = recusas;
  const produtosAgora = useRef(produtos);
  produtosAgora.current = produtos;
  const soltar = useRef(new Map<string, () => void>());
  const vez = useRef(0);
  const { runServer, runMany } = bulk;

  /* A mudanca aceita mais nova tira a recusa que ela cobre e solta a tentativa: o
     "Tentar de novo" nunca grava o lote velho por cima dela. */
  const esquecer = useCallback((chaves: readonly string[]) => {
    setRecusas((antes) => {
      if (!chaves.some((chave) => antes.has(chave))) return antes;
      const proximo = new Map(antes);
      for (const chave of chaves) proximo.delete(chave);
      return proximo;
    });
    for (const chave of chaves) {
      soltar.current.get(chave)?.();
      soltar.current.delete(chave);
    }
  }, []);
  useNovasDoHistorico(historico, (novas) => {
    const cobertas = novas.flatMap(recusasCobertas);
    if (cobertas.length) esquecer(cobertas);
  });

  const atuais = useCallback((acao: string, ids: readonly string[]) => {
    const porId = new Map(produtosAgora.current.map((produto) => [produto.id, produto]));
    return ids.filter((id) => recusasAgora.current.has(`${acao}:${id}`)).flatMap((id) => porId.get(id) ?? []);
  }, []);

  const anotar = useCallback(
    (acao: string, resultado: ResultadoDoLote, refazer: (ids: readonly string[]) => Promise<unknown>) => {
      vez.current += 1;
      const minha = vez.current;
      setRecusas((antes) => {
        const proximo = new Map(antes);
        for (const id of resultado.aceitos) proximo.delete(`${acao}:${id}`);
        for (const id of resultado.recusados) proximo.set(`${acao}:${id}`, { produto: id, motivo: resultado.motivo, vez: minha });
        return proximo;
      });
      for (const id of resultado.aceitos) {
        const chave = `${acao}:${id}`;
        soltar.current.get(chave)?.();
        soltar.current.delete(chave);
      }
      if (!resultado.recusados.length) return;
      const ids = [...resultado.recusados];
      const tentar = () => refazer(ids);
      for (const id of ids) {
        const chave = `${acao}:${id}`;
        soltar.current.get(chave)?.();
        soltar.current.set(chave, tentativas.registrar(`lote:${chave}`, tentar));
      }
    },
    [tentativas],
  );

  const ultimo = useRef<Pick<CasaLote, "runServer" | "runMany"> | null>(null);

  const runServerDaCasa = useCallback(
    async (action: ServerBulkAction, products: readonly Product[]) => {
      const saida = await runServer(action, products);
      const resultado = resultadoDoLote("servidor", products, saida);
      if (resultado) {
        anotar(action, resultado, (ids) => {
          const lista = atuais(action, ids);
          return lista.length && ultimo.current ? ultimo.current.runServer(action, lista) : Promise.resolve(null);
        });
      }
      return saida;
    },
    [anotar, atuais, runServer],
  );

  const runManyDaCasa = useCallback(
    async (
      action: ManyAction,
      products: readonly Product[],
      valueOf?: (product: Product) => number | string | null,
      target?: string,
    ) => {
      const saida = await runMany(action, products, valueOf, target);
      const resultado = resultadoDoLote("um-por-um", products, saida);
      if (resultado) {
        anotar(action, resultado, (ids) => {
          const lista = atuais(action, ids);
          return lista.length && ultimo.current ? ultimo.current.runMany(action, lista, valueOf, target) : Promise.resolve(null);
        });
      }
      return saida;
    },
    [anotar, atuais, runMany],
  );
  ultimo.current = { runServer: runServerDaCasa, runMany: runManyDaCasa };

  const clearErrors = useCallback((ids?: readonly string[]) => {
    const alvo = ids ? new Set(ids) : null;
    const pega = (chave: string) => !alvo || alvo.has(chave.slice(chave.indexOf(":") + 1));
    setRecusas((antes) => {
      const proximo = new Map([...antes].filter(([chave]) => !pega(chave)));
      return proximo.size === antes.size ? antes : proximo;
    });
    for (const [chave, soltarUma] of [...soltar.current]) {
      if (!pega(chave)) continue;
      soltarUma();
      soltar.current.delete(chave);
    }
  }, []);

  useEffect(() => {
    const mapa = soltar.current;
    return () => soltarTudo(mapa);
  }, []);

  const errorKeys = useMemo<readonly string[]>(() => [...recusas.keys()], [recusas]);
  const errorOf = useCallback(
    (produtoId: string) => {
      let ultima: RecusaDoLote | null = null;
      for (const recusa of recusas.values()) if (recusa.produto === produtoId && (!ultima || recusa.vez > ultima.vez)) ultima = recusa;
      return ultima ? ultima.motivo : null;
    },
    [recusas],
  );

  return useMemo(
    () => ({
      ...bulk,
      runServer: runServerDaCasa,
      runMany: runManyDaCasa,
      errorKeys,
      hasErrors: errorKeys.length > 0,
      errorOf,
      clearErrors,
    }),
    [bulk, runServerDaCasa, runManyDaCasa, errorKeys, errorOf, clearErrors],
  );
}

/* ---------- o catalogo da casa ---------- */

/**
 * O catalogo da casa: o gancho de sempre, mas o lote de catalogo
 * (`patchMany`: "Pausar os 5", pausar a opcao em varios grupos) marca a
 * recusa de cada item ("entidade:ID:lote") pelo proprio `setError` do gancho,
 * ate o item passar num lote seguinte ou uma mudanca aceita mais nova (o
 * `patch` de um item so, ou outro lote) gravar no mesmo item um dos campos
 * que o lote recusado gravaria, e registra como tentar de novo (so com os
 * itens que continuam recusados).
 */
export function useCatalogoDaCasa(catalog: CatalogActions, tentativas: Tentativas, historico?: HistoricoDaCasa): CatalogActions {
  const { patchMany, setError, messageOf, errorKeys } = catalog;
  const soltar = useRef(new Map<string, () => void>());
  /* Os campos que cada item recusado gravaria: renomear a opcao nao resolve a pausa que nao foi salva. */
  const camposDaRecusa = useRef(new Map<string, readonly string[]>());
  const errosAgora = useRef(errorKeys);
  errosAgora.current = errorKeys;
  const ultimo = useRef<CatalogActions["patchMany"] | null>(null);

  const esquecer = useCallback(
    (chave: string) => {
      setError(chave, null);
      camposDaRecusa.current.delete(chave);
      soltar.current.get(chave)?.();
      soltar.current.delete(chave);
    },
    [setError],
  );
  useNovasDoHistorico(historico, (novas) => {
    for (const entrada of novas) {
      for (const item of entrada.catalog?.items ?? []) {
        const chave = `${item.entity}:${item.id}:lote`;
        const campos = camposDaRecusa.current.get(chave);
        if (campos && Object.keys(item.after).some((campo) => campos.includes(campo))) esquecer(chave);
      }
    }
  });

  const patchManyDaCasa = useCallback<CatalogActions["patchMany"]>(
    async (items, label) => {
      const saida = await patchMany(items, label);
      if (!saida) return saida;
      const recusados = new Set(saida.failed.map((item) => `${item.entity}:${item.id}`));
      const motivo = saida.reason || messageOf(null);
      for (const item of items) {
        const chave = `${item.entity}:${item.id}:lote`;
        if (!recusados.has(`${item.entity}:${item.id}`)) {
          esquecer(chave);
          continue;
        }
        setError(chave, motivo);
        camposDaRecusa.current.set(chave, Object.keys(item.after));
      }
      if (saida.failed.length) {
        const falhos = [...saida.failed];
        /* So os que continuam recusados: o item que gravou depois por outro
           caminho nao volta ao valor do lote velho. */
        const tentar = () => {
          const ainda = falhos.filter((item) => errosAgora.current.includes(`${item.entity}:${item.id}:lote`));
          return ainda.length ? ultimo.current?.(ainda, label) : undefined;
        };
        for (const item of falhos) {
          const chave = `${item.entity}:${item.id}:lote`;
          soltar.current.get(chave)?.();
          soltar.current.set(chave, tentativas.registrar(`catalogo:${chave}`, tentar));
        }
      }
      return saida;
    },
    [esquecer, messageOf, patchMany, setError, tentativas],
  );
  ultimo.current = patchManyDaCasa;

  useEffect(() => {
    const mapa = soltar.current;
    return () => soltarTudo(mapa);
  }, []);

  return useMemo(() => ({ ...catalog, patchMany: patchManyDaCasa }), [catalog, patchManyDaCasa]);
}

/* ---------- as acoes de pagina da casa ---------- */

type RecusaDaPagina = { nome: string; motivo: string };

/**
 * As acoes de pagina da casa: o gancho de sempre (o erro continua voltando a
 * quem pediu), mais o "gravando" de todas e a recusa de cada uma pela chave,
 * ate a mesma chave passar. A chave: "new:CATEGORIA" (produto novo),
 * "copy:PRODUTO", "move:PRODUTO", "new-category" e "option:GRUPO".
 */
export function usePaginaDaCasa(pagina: PaginaActions, tentativas: Tentativas): CasaPaginaActions {
  const [emCurso, setEmCurso] = useState(0);
  const [recusas, setRecusas] = useState<ReadonlyMap<string, RecusaDaPagina>>(() => new Map());
  const soltar = useRef(new Map<string, () => void>());
  const ultimo = useRef<CasaPaginaActions | null>(null);
  const { createProduct, duplicate, move, addCategory, addOption } = pagina;

  const contar = useCallback(async <T>(trabalho: () => Promise<T>): Promise<T> => {
    setEmCurso((quantos) => quantos + 1);
    try {
      return await trabalho();
    } finally {
      setEmCurso((quantos) => quantos - 1);
    }
  }, []);

  const anotar = useCallback(
    <T>(chave: string, nome: string, saida: Outcome<T>, refazer: () => unknown) => {
      if (saida.ok) {
        setRecusas((antes) => {
          if (!antes.has(chave)) return antes;
          const proximo = new Map(antes);
          proximo.delete(chave);
          return proximo;
        });
        soltar.current.get(chave)?.();
        soltar.current.delete(chave);
        return;
      }
      /* Erro vazio: nem comecou (sem permissao, ou a mesma acao ja corre). */
      if (!saida.error) return;
      const motivo = saida.error;
      setRecusas((antes) => new Map(antes).set(chave, { nome, motivo }));
      soltar.current.get(chave)?.();
      soltar.current.set(chave, tentativas.registrar(`pagina:${chave}`, refazer));
    },
    [tentativas],
  );

  const criarProduto = useCallback<PaginaActions["createProduct"]>(
    (category, name, priceCents) =>
      contar(async () => {
        const saida = await createProduct(category, name, priceCents);
        anotar(`new:${category?.id ?? ""}`, name, saida, () => ultimo.current?.createProduct(category, name, priceCents));
        return saida;
      }),
    [anotar, contar, createProduct],
  );
  const duplicar = useCallback<PaginaActions["duplicate"]>(
    (product, copyName) =>
      contar(async () => {
        const saida = await duplicate(product, copyName);
        anotar(`copy:${product.id}`, product.name, saida, () => ultimo.current?.duplicate(product, copyName));
        return saida;
      }),
    [anotar, contar, duplicate],
  );
  const mover = useCallback<PaginaActions["move"]>(
    (product, visibleIds, step) =>
      contar(async () => {
        const saida = await move(product, visibleIds, step);
        anotar(`move:${product.id}`, product.name, saida, () => ultimo.current?.move(product, visibleIds, step));
        return saida;
      }),
    [anotar, contar, move],
  );
  const novaCategoria = useCallback<PaginaActions["addCategory"]>(
    (name) =>
      contar(async () => {
        const saida = await addCategory(name);
        anotar("new-category", name, saida, () => ultimo.current?.addCategory(name));
        return saida;
      }),
    [anotar, contar, addCategory],
  );
  const novaOpcao = useCallback<PaginaActions["addOption"]>(
    (group, name, priceCents, flavor) =>
      contar(async () => {
        const saida = await addOption(group, name, priceCents, flavor);
        anotar(`option:${group.id}`, name, saida, () => ultimo.current?.addOption(group, name, priceCents, flavor));
        return saida;
      }),
    [anotar, contar, addOption],
  );

  const clearError = useCallback((chave: string) => {
    setRecusas((antes) => {
      if (!antes.has(chave)) return antes;
      const proximo = new Map(antes);
      proximo.delete(chave);
      return proximo;
    });
    soltar.current.get(chave)?.();
    soltar.current.delete(chave);
  }, []);

  useEffect(() => {
    const mapa = soltar.current;
    return () => soltarTudo(mapa);
  }, []);

  const errorKeys = useMemo<readonly string[]>(() => [...recusas.keys()], [recusas]);
  const errorOf = useCallback((chave: string) => recusas.get(chave)?.motivo ?? null, [recusas]);
  const nameOf = useCallback((chave: string) => recusas.get(chave)?.nome ?? null, [recusas]);

  const embrulho = useMemo<CasaPaginaActions>(
    () => ({
      ...pagina,
      createProduct: criarProduto,
      duplicate: duplicar,
      move: mover,
      addCategory: novaCategoria,
      addOption: novaOpcao,
      saving: emCurso > 0,
      errorKeys,
      hasErrors: errorKeys.length > 0,
      errorOf,
      nameOf,
      clearError,
    }),
    [pagina, criarProduto, duplicar, mover, novaCategoria, novaOpcao, emCurso, errorKeys, errorOf, nameOf, clearError],
  );
  ultimo.current = embrulho;
  return embrulho;
}

/* ---------- rascunhos registrados (ficha tecnica, codigos fiscais) ---------- */

export type RegistroDeRascunhos = {
  assinar: (ouvinte: () => void) => () => void;
  ler: () => ReadonlyMap<string, CasaTexto>;
  registrar: (id: string, rotulo: CasaTexto) => () => void;
};

/** O registro dos rascunhos que nao gravam sozinhos. `registrar` devolve quem tira o registro. */
export function criarRegistroDeRascunhos(): RegistroDeRascunhos {
  let mapa: ReadonlyMap<string, CasaTexto> = new Map();
  let vez = 0;
  const donos = new Map<string, number>();
  const ouvintes = new Set<() => void>();
  const avisar = () => {
    for (const ouvinte of [...ouvintes]) ouvinte();
  };
  return {
    assinar(ouvinte) {
      ouvintes.add(ouvinte);
      return () => {
        ouvintes.delete(ouvinte);
      };
    },
    ler: () => mapa,
    registrar(id, rotulo) {
      vez += 1;
      const minha = vez;
      donos.set(id, minha);
      const proximo = new Map(mapa);
      proximo.set(id, rotulo);
      mapa = proximo;
      avisar();
      return () => {
        if (donos.get(id) !== minha) return;
        donos.delete(id);
        const sem = new Map(mapa);
        sem.delete(id);
        mapa = sem;
        avisar();
      };
    },
  };
}

/* ---------- falhas por fora (a gravacao que a area faz por fora das acoes) ---------- */

export type FalhaPorFora = { nome: string };

export type RegistroDeFalhas = {
  assinar: (ouvinte: () => void) => () => void;
  ler: () => ReadonlyMap<string, FalhaPorFora>;
  /**
   * Registra a falha desta chave com o nome que a pergunta de saida diz;
   * `soltarJunto` sai com ela (a tentativa registrada). Devolve quem tira o
   * registro: so o registro de agora sai (o velho, trocado por um novo da
   * mesma chave, nao tira o novo).
   */
  registrar: (chave: string, nome: string, soltarJunto?: () => void) => () => void;
  /** "Sair sem salvar" para fora: tira todas (cada uma solta o que levou junto). */
  limpar: () => void;
};

/**
 * O registro das falhas por fora: a recusa de uma gravacao que passou por
 * `acompanhar` (voltar a herdar os codigos fiscais, a praca nova, copiar da
 * original, registrar uma alteracao sem confirmacao, o preco do canal). Sem
 * ele o selo voltava a "Tudo salvo" ao lado da recusa e a pergunta de saida
 * nao sabia dela (conceito 3.3: o defeito "Tudo salvo depois de uma falha"
 * morre).
 */
export function criarRegistroDeFalhas(): RegistroDeFalhas {
  let mapa: ReadonlyMap<string, FalhaPorFora> = new Map();
  let vez = 0;
  const donos = new Map<string, { vez: number; soltarJunto?: () => void }>();
  const ouvintes = new Set<() => void>();
  const avisar = () => {
    for (const ouvinte of [...ouvintes]) ouvinte();
  };
  const tirar = (chave: string) => {
    const dono = donos.get(chave);
    if (!dono) return;
    donos.delete(chave);
    dono.soltarJunto?.();
    const sem = new Map(mapa);
    sem.delete(chave);
    mapa = sem;
  };
  return {
    assinar(ouvinte) {
      ouvintes.add(ouvinte);
      return () => {
        ouvintes.delete(ouvinte);
      };
    },
    ler: () => mapa,
    registrar(chave, nome, soltarJunto) {
      vez += 1;
      const minha = vez;
      donos.set(chave, { vez: minha, soltarJunto });
      mapa = new Map(mapa).set(chave, { nome });
      avisar();
      return () => {
        if (donos.get(chave)?.vez !== minha) return;
        tirar(chave);
        avisar();
      };
    },
    limpar() {
      if (!donos.size) return;
      for (const chave of [...donos.keys()]) tirar(chave);
      avisar();
    },
  };
}

/** As duas listas numa so, sem repetir a chave e na ordem: as da casa primeiro. */
function juntarSemRepetir(primeiras: readonly string[], depois: readonly string[]): readonly string[] {
  if (!depois.length) return primeiras;
  const vistas = new Set(primeiras);
  return [...primeiras, ...depois.filter((chave) => !vistas.has(chave))];
}

/* ---------- campos: rascunho fora do componente e foco ---------- */

const FOCAVEL = "input, textarea, select, button, a[href], [tabindex]";

function escaparAtributo(valor: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") return CSS.escape(valor);
  return valor.replace(/["\\]/g, "\\$&");
}

function focarElemento(elemento: HTMLElement) {
  const alvo = elemento.matches(FOCAVEL) ? elemento : (elemento.querySelector<HTMLElement>(FOCAVEL) ?? elemento);
  alvo.focus();
}

/**
 * Da o foco ao campo `[data-campo="<chave>"]` dentro de `raiz`. Se ele ainda
 * nao existe (o pedaco da pagina esta chegando), espera aparecer por ate
 * 2 s. Devolve quem desiste da espera.
 */
export function focarCampo(raiz: HTMLElement | null, chave: string): () => void {
  if (!raiz || typeof window === "undefined") return () => undefined;
  const seletor = `[data-campo="${escaparAtributo(chave)}"]`;
  const tentar = () => {
    const alvo = raiz.querySelector<HTMLElement>(seletor);
    if (!alvo) return false;
    focarElemento(alvo);
    return true;
  };
  if (tentar() || typeof MutationObserver === "undefined") return () => undefined;
  const observador = new MutationObserver(() => {
    if (tentar()) parar();
  });
  const prazo = window.setTimeout(() => parar(), ESPERA_DO_FOCO_MS);
  function parar() {
    observador.disconnect();
    window.clearTimeout(prazo);
  }
  observador.observe(raiz, { childList: true, subtree: true });
  return parar;
}

/** O rascunho de cada campo, guardado na casa (e nao na linha que remonta). Troca de loja limpa. */
export function useCamposDaCasa(raiz: RefObject<HTMLElement | null>, lente: string | null): CasaContexto["campos"] {
  const rascunhos = useRef(new Map<string, string>());
  useEffect(() => {
    rascunhos.current.clear();
  }, [lente]);
  return useMemo(
    () => ({
      lerRascunho: (chave: string) => rascunhos.current.get(chave),
      guardarRascunho: (chave: string, valor: string | undefined) => {
        if (valor === undefined) rascunhos.current.delete(chave);
        else rascunhos.current.set(chave, valor);
      },
      focar: (chave: string) => {
        focarCampo(raiz.current, chave);
      },
    }),
    [raiz],
  );
}

const NAO_DIGITA = new Set(["checkbox", "radio", "button", "submit", "reset", "range", "color", "file", "image"]);

/**
 * Ha um campo de texto em foco. A chave, o botao e a caixa de marcar nao
 * contam: tocar neles troca na hora.
 */
export function digitandoAgora(): boolean {
  if (typeof document === "undefined") return false;
  const ativo = document.activeElement;
  if (!(ativo instanceof HTMLElement)) return false;
  if (ativo.isContentEditable || ativo instanceof HTMLTextAreaElement) return true;
  return ativo instanceof HTMLInputElement && !NAO_DIGITA.has(ativo.type);
}

/**
 * O valor pedido, mas so depois que o campo em foco perde o foco (plano 2.3;
 * conceito 3.4: a coluna nunca troca de objeto enquanto voce digita, espera
 * o `focusout`). Sem campo de texto em foco, troca na hora.
 */
export function useSemTrocarDigitando<T>(alvo: T): T {
  const [mostrado, setMostrado] = useState(alvo);
  useEffect(() => {
    if (Object.is(alvo, mostrado)) return;
    if (!digitandoAgora()) {
      setMostrado(alvo);
      return;
    }
    let espera = 0;
    const aoSairDoCampo = () => {
      window.clearTimeout(espera);
      espera = window.setTimeout(() => {
        if (!digitandoAgora()) setMostrado(alvo);
      }, 0);
    };
    document.addEventListener("focusout", aoSairDoCampo);
    return () => {
      document.removeEventListener("focusout", aoSairDoCampo);
      window.clearTimeout(espera);
    };
  }, [alvo, mostrado]);
  return mostrado;
}

/* ---------- guarda de saida ---------- */

/** A navegacao do Cardapio que a casa prove aos editores de dentro (a de `menu-navigation.ts`). */
export type NavegacaoDaCasa = NonNullable<ContextType<typeof MenuNavigationContext>>;

type LeituraDoEditor = () => { dirty: boolean; busy: boolean };

export type SituacaoDaSaida = {
  /** Sair do Cardapio (trilho do app, outra marca, voltar para fora); falso: andar dentro dele. */
  fora: boolean;
  ocupado: boolean;
  falhas: number;
  rascunhos: number;
  /** Passaram os 2 s de espera. */
  venceu?: boolean;
};

/**
 * O que fazer com um pedido de sair: esperar a gravacao (ate 2 s), perguntar
 * (falha a vista ao sair do Cardapio, ou rascunho) ou seguir. Passados os
 * 2 s ainda gravando e sem falha, segue: a gravacao continua no servidor.
 */
export function rumoDaSaida({ fora, ocupado, falhas, rascunhos, venceu = false }: SituacaoDaSaida): "seguir" | "esperar" | "perguntar" {
  if (ocupado && !venceu) return "esperar";
  if ((fora && falhas > 0) || rascunhos > 0) return "perguntar";
  return "seguir";
}

type FaseDaSaida = "esperando" | "pergunta" | "tentando";
type PedidoDeSaida = { id: number; fase: FaseDaSaida; seguir: () => void; fora: boolean; venceu: boolean };

export type GuardaDeSaida = {
  navegacao: NavegacaoDaCasa;
  /** Registra quem segura a troca de marca antes da guarda (`CasaContexto["gravacao"]["segurarTroca"]`). */
  segurarTroca: (segurar: CasaSegurarTroca) => () => void;
  /** A pessoa pediu para sair e a casa esta terminando de salvar ("Terminando de salvar..."). */
  terminando: boolean;
  /** A pergunta de saida aberta: sair do Cardapio, ou andar dentro dele. */
  pergunta: { fora: boolean } | null;
  tentarDeNovo: () => void;
  sair: () => void;
  ficar: () => void;
};

/**
 * A guarda de saida da casa. `ocupado`, `falhas` e `rascunhos` sao os da casa;
 * os editores de antes que moram dentro dela se registram pela navegacao que
 * ela prove (`navegacao`). `tentarDeNovo` roda as tentativas das falhas e diz
 * quando acabou (null: nada para tentar).
 */
export function useGuardaDeSaida({
  ocupado,
  falhas,
  rascunhos,
  tentarDeNovo,
}: {
  ocupado: boolean;
  falhas: number;
  rascunhos: number;
  tentarDeNovo: () => Promise<void> | null;
}): GuardaDeSaida {
  const leituras = useRef(new Set<LeituraDoEditor>());
  const agora = useRef({ ocupado, falhas, rascunhos });
  agora.current = { ocupado, falhas, rascunhos };
  const tentarAgora = useRef(tentarDeNovo);
  tentarAgora.current = tentarDeNovo;
  const caminho = useRef(typeof window === "undefined" ? "" : window.location.pathname);
  /* Ligado so enquanto a casa devolve um pedido que ela mesma soltou. */
  const liberado = useRef(false);
  /* Para onde ia o "voltar" que a guarda do historico segurou. */
  const destinoFora = useRef(true);
  const [pedido, setPedido] = useState<PedidoDeSaida | null>(null);
  const pedidoAgora = useRef(pedido);
  pedidoAgora.current = pedido;
  const vez = useRef(0);
  const [passo, setPasso] = useState(0);

  /* Dentro do Cardapio a falha nao conta, e a gravacao da casa so segura com
     rascunho: a ida espera ("Terminando de salvar...") e segue sozinha se a
     gravacao limpou o rascunho ("Salvar ficha" e logo "< Produtos"), em vez
     de perguntar "Descartar" sobre o que esta sendo salvo. Sem rascunho, a
     gravacao continua no selo e a ida nao espera. O editor de antes ocupado
     sempre segura. */
  const situacao = useCallback((fora: boolean, venceu = false): SituacaoDaSaida => {
    const editores = [...leituras.current].map((ler) => ler());
    const casa = agora.current;
    const rascunhosAgora = casa.rascunhos + (editores.some((estado) => estado.dirty) ? 1 : 0);
    return {
      fora,
      ocupado: editores.some((estado) => estado.busy) || ((fora || rascunhosAgora > 0) && casa.ocupado),
      falhas: casa.falhas,
      rascunhos: rascunhosAgora,
      venceu,
    };
  }, []);

  const pedir = useCallback(
    (seguir: () => void, fora: boolean) => {
      const rumo = rumoDaSaida(situacao(fora));
      if (rumo === "seguir") {
        setPedido(null);
        seguir();
        return;
      }
      vez.current += 1;
      setPedido({ id: vez.current, fase: rumo === "esperar" ? "esperando" : "pergunta", seguir, fora, venceu: false });
    },
    [situacao],
  );

  /* 1. O trilho do app e as outras secoes (`requestWorkspaceNavigation`). O
     ouvinte entra antes do da guarda do historico, logo abaixo, e segura o
     pedido; ao seguir, devolve o pedido para quem mais estiver ouvindo. */
  useLayoutEffect(() => {
    if (typeof window === "undefined") return;
    const aoPedirSaida = (evento: Event) => {
      if (liberado.current || evento.defaultPrevented) return;
      if (rumoDaSaida(situacao(true)) === "seguir") return;
      const { proceed } = (evento as WorkspaceNavigationRequest).detail;
      evento.preventDefault();
      evento.stopImmediatePropagation();
      pedir(() => {
        liberado.current = true;
        try {
          requestWorkspaceNavigation(proceed);
        } finally {
          liberado.current = false;
        }
      }, true);
    };
    window.addEventListener(WORKSPACE_NAVIGATION_REQUEST, aoPedirSaida);
    return () => window.removeEventListener(WORKSPACE_NAVIGATION_REQUEST, aoPedirSaida);
  }, [pedir, situacao]);

  /* 2. O voltar e o avancar do navegador: a guarda do painel desfaz o passo,
     pergunta pela casa e refaz se a casa deixar. Para fora do Cardapio vale a
     decisao inteira; dentro dele, so o rascunho. */
  const deveGuardar = useCallback(() => {
    if (liberado.current || typeof window === "undefined") return false;
    const fora = window.location.pathname !== caminho.current;
    destinoFora.current = fora;
    return rumoDaSaida(situacao(fora)) !== "seguir";
  }, [situacao]);
  const pedirPeloHistorico = useCallback((seguir: () => void) => pedir(seguir, destinoFora.current), [pedir]);
  useWorkspaceNavigationGuard(deveGuardar, pedirPeloHistorico);

  /* 3. Outra marca (`askBrandSwitch`). Instala depois dos efeitos de quem
     estiver por cima (num microtask), para nenhuma guarda de fora tomar o
     lugar da casa ao montar. A guarda e uma so e e da casa: quem pergunta
     antes dela (o produto aberto com a foto subindo) se registra em
     `seguradores` e, o ultimo registrado primeiro, pode segurar a troca e
     seguir depois pela regra da casa. */
  const seguradores = useRef(new Set<CasaSegurarTroca>());
  useEffect(() => {
    let vivo = true;
    let soltarGuarda: (() => void) | null = null;
    const instalar = () => {
      if (!vivo) return;
      soltarGuarda = setBrandSwitchGuard((proceed) => {
        const seguir = () => pedir(proceed, true);
        for (const segurar of [...seguradores.current].reverse()) if (segurar(seguir)) return;
        seguir();
      });
    };
    if (typeof queueMicrotask === "function") queueMicrotask(instalar);
    else void Promise.resolve().then(instalar);
    return () => {
      vivo = false;
      soltarGuarda?.();
    };
  }, [pedir]);

  /* Recarregar ou fechar a aba com falha, rascunho ou gravacao: o navegador pergunta. */
  useEffect(() => {
    if (typeof window === "undefined") return;
    const aoDescarregar = (evento: BeforeUnloadEvent) => {
      const casa = agora.current;
      if (!casa.ocupado && !casa.falhas && !casa.rascunhos) return;
      evento.preventDefault();
      evento.returnValue = "";
    };
    window.addEventListener("beforeunload", aoDescarregar);
    return () => window.removeEventListener("beforeunload", aoDescarregar);
  }, []);

  /* O prazo dos 2 s, contado uma vez por espera. */
  const fase = pedido?.fase ?? null;
  const pedidoId = pedido?.id ?? 0;
  useEffect(() => {
    if (fase !== "esperando") return;
    const prazo = window.setTimeout(() => {
      setPedido((atual) => (atual && atual.id === pedidoId && atual.fase === "esperando" ? { ...atual, venceu: true } : atual));
    }, ESPERA_DA_SAIDA_MS);
    return () => window.clearTimeout(prazo);
  }, [fase, pedidoId]);

  /* A espera: a gravacao passou, o prazo venceu ou uma falha apareceu. Os
     editores de antes nao avisam quando param: confere de novo a cada passo. */
  useEffect(() => {
    if (!pedido || pedido.fase !== "esperando") return;
    const rumo = rumoDaSaida(situacao(pedido.fora, pedido.venceu));
    if (rumo === "seguir") {
      setPedido(null);
      pedido.seguir();
      return;
    }
    if (rumo === "perguntar") {
      setPedido({ ...pedido, fase: "pergunta" });
      return;
    }
    const relogio = window.setTimeout(() => setPasso((quantos) => quantos + 1), PASSO_DA_ESPERA_MS);
    return () => window.clearTimeout(relogio);
  }, [pedido, ocupado, falhas, rascunhos, passo, situacao]);

  /* A pergunta aberta fecha sozinha se o que a segurava passou no lugar. */
  useEffect(() => {
    if (!pedido || pedido.fase !== "pergunta") return;
    if (rumoDaSaida(situacao(pedido.fora)) === "seguir") setPedido(null);
  }, [pedido, ocupado, falhas, rascunhos, situacao]);

  const sair = useCallback(() => {
    const atual = pedidoAgora.current;
    if (!atual) return;
    setPedido(null);
    atual.seguir();
  }, []);
  const ficar = useCallback(() => setPedido(null), []);
  const tentar = useCallback(() => {
    const atual = pedidoAgora.current;
    if (!atual) return;
    const rodando = tentarAgora.current();
    if (!rodando) {
      setPedido(null);
      return;
    }
    setPedido({ ...atual, fase: "tentando", venceu: false });
    void rodando.then(() => {
      setPedido((depois) =>
        depois && depois.id === atual.id && depois.fase === "tentando" ? { ...depois, fase: "esperando", venceu: false } : depois,
      );
    });
  }, []);

  const navegacao = useMemo<NavegacaoDaCasa>(
    () => ({
      request: (acao: () => void) => pedir(acao, false),
      register: (ler: LeituraDoEditor) => {
        leituras.current.add(ler);
        return () => {
          leituras.current.delete(ler);
        };
      },
      hasOtherChanges: (ler: LeituraDoEditor) => {
        const casa = agora.current;
        if (casa.ocupado || casa.falhas > 0 || casa.rascunhos > 0) return true;
        return [...leituras.current].some((outra) => {
          if (outra === ler) return false;
          const estado = outra();
          return estado.dirty || estado.busy;
        });
      },
    }),
    [pedir],
  );

  const segurarTroca = useCallback((segurar: CasaSegurarTroca) => {
    seguradores.current.add(segurar);
    return () => {
      seguradores.current.delete(segurar);
    };
  }, []);

  const aberta = pedido?.fase === "pergunta" ? pedido.fora : null;
  const pergunta = useMemo(() => (aberta === null ? null : { fora: aberta }), [aberta]);
  return {
    navegacao,
    segurarTroca,
    terminando: pedido !== null && pedido.fase !== "pergunta",
    pergunta,
    tentarDeNovo: tentar,
    sair,
    ficar,
  };
}

/* ---------- tudo junto: o que a casa poe no contexto ---------- */

const SEM_FALHAS: readonly string[] = [];
const SEM_NOMES: readonly string[] = [];

export function useGravacaoDaCasa(entrada: {
  pode: Pick<CasaPode, "editar">;
  actions: CardapioActions;
  catalog: CatalogActions;
  bulk: CasaLote;
  pagina: CasaPaginaActions;
  entradas: readonly HistoryEntry[];
  raiz: RefObject<HTMLElement | null>;
  lente: string | null;
  tentativas: Tentativas;
  /** Desfaz uma mudanca de novo: o "Tentar de novo" de um Desfazer que falhou. */
  desfazer: (entrada: HistoryEntry) => unknown;
  /** De onde vem o nome de cada coisa que nao foi salva. */
  nomes: {
    produtos: readonly ComNome[];
    categorias: readonly ComNome[];
    pracas: readonly ComNome[];
    grupos: ReadonlyMap<string, ModifierGroup>;
  };
}): Pick<CasaContexto, "gravacao" | "rascunhos" | "campos"> & { navegacao: NavegacaoDaCasa } {
  const { pode, actions, catalog, bulk, pagina, entradas, raiz, lente, tentativas, desfazer, nomes } = entrada;
  const { produtos, categorias, pracas, grupos } = nomes;
  /* Foto subindo tambem e gravacao: o selo diz "Salvando..." e sair espera
     (o envio mora fora dos componentes, em use-gravacao.ts, e sobrevive a
     "Proximo"; a pergunta da troca de marca com foto subindo e do produto).
     A foto que nao subiu e falha, ate subir ou a pessoa desistir: o campo diz
     o erro curto e o selo, "Nao foi salvo". */
  const enviando = useSyncExternalStore(assinarEnvios, enviosEmCurso, enviosEmCurso);
  /* A gravacao que a area faz por fora das acoes da casa (`acompanhar`). */
  const [porFora, setPorFora] = useState(0);
  const acompanhar = useCallback(async <T>(trabalho: () => Promise<T>): Promise<T> => {
    setPorFora((quantos) => quantos + 1);
    try {
      return await trabalho();
    } finally {
      setPorFora((quantos) => quantos - 1);
    }
  }, []);
  const gravando =
    actions.saving || catalog.saving || bulk.busy !== null || pagina.saving || enviando > 0 || porFora > 0;
  const gravandoHaTempo = useDepoisDe(gravando, ESPERA_DO_SELO_MS);
  const lerFotos = useCallback(() => falhasDasFotos(produtos, grupos.values()).join("\n"), [produtos, grupos]);
  const chaveDasFotos = useSyncExternalStore(assinarEnvios, lerFotos, lerFotos);

  /* As falhas por fora (`registrarFalha`): cada uma leva junto a tentativa
     dela, que o "Tentar de novo" da pergunta roda pela mesma chave. */
  const [falhasDeFora] = useState(criarRegistroDeFalhas);
  const mapaDeFora = useSyncExternalStore(falhasDeFora.assinar, falhasDeFora.ler, falhasDeFora.ler);
  const registrarFalha = useCallback(
    (chave: string, nome: string, tentar: () => unknown) => falhasDeFora.registrar(chave, nome, tentativas.registrar(chave, tentar)),
    [falhasDeFora, tentativas],
  );

  /* O Desfazer que falhou e do historico (nada o tira de la): o "Sair sem
     salvar" para fora o dispensa enquanto ele continuar falho. */
  const [dispensadas, setDispensadas] = useState<ReadonlySet<string>>(() => new Set());
  const daCasaBruta = falhasAVista({ produtos: actions, catalogo: catalog, lote: bulk, pagina, entradas });
  const chaveDaCasaBruta = daCasaBruta.join("\n");
  useEffect(() => {
    setDispensadas((antes) => {
      if (!antes.size) return antes;
      const aVista = new Set(chaveDaCasaBruta.split("\n"));
      const ainda = [...antes].filter((chave) => aVista.has(chave));
      return ainda.length === antes.size ? antes : new Set(ainda);
    });
  }, [chaveDaCasaBruta]);
  const daCasa = dispensadas.size ? daCasaBruta.filter((chave) => !dispensadas.has(chave)) : daCasaBruta;
  const comFotos = somarFalhasDasFotos(daCasa, chaveDasFotos ? chaveDasFotos.split("\n") : SEM_FALHAS);
  const chaveDasFalhas = juntarSemRepetir(comFotos, [...mapaDeFora.keys()]).join("\n");
  const falhas = useMemo(() => (chaveDasFalhas ? chaveDasFalhas.split("\n") : SEM_FALHAS), [chaveDasFalhas]);

  /* O objeto dos rascunhos nunca muda (as tres funcoes do registro sao fixas):
     quem o poe nas dependencias de um efeito que registra nao entra em laco. */
  const [registro] = useState(criarRegistroDeRascunhos);
  const mapa = useSyncExternalStore(registro.assinar, registro.ler, registro.ler);
  const rascunhos = useMemo(() => ({ registrar: registro.registrar, assinar: registro.assinar, ler: registro.ler }), [registro]);
  const rotulos = useMemo(() => [...mapa.values()], [mapa]);

  /* O "Tentar de novo" da pergunta: o que cada dono registrou e, para o
     Desfazer que falhou, desfazer de novo a mesma entrada. */
  const falhasAgora = useRef(falhas);
  falhasAgora.current = falhas;
  const entradasAgora = useRef(entradas);
  entradasAgora.current = entradas;
  const desfazerAgora = useRef(desfazer);
  desfazerAgora.current = desfazer;
  const tentarDeNovo = useCallback(
    () =>
      tentativas.rodar(falhasAgora.current, (chave) => {
        const [fonte, id, campo] = chave.split(":");
        const lista = entradasAgora.current;
        const alvo =
          fonte === "desfazer"
            ? lista.find((item) => String(item.id) === id)
            : fonte === "produto" && campo === "undo"
              ? lista.find((item) => item.productId === id && item.status === "failed")
              : undefined;
        return alvo ? () => desfazerAgora.current(alvo) : null;
      }),
    [tentativas],
  );

  const guarda = useGuardaDeSaida({ ocupado: gravando, falhas: falhas.length, rascunhos: mapa.size, tentarDeNovo });
  const campos = useCamposDaCasa(raiz, lente);

  /* O selo nunca melhora antes da resposta: o estado parado de antes da
     gravacao que comecou vale ate os 400 ms (depois, "Salvando..."). */
  const parado = estadoDoSelo({ podeEditar: pode.editar, gravando: false, falhas: falhas.length, rascunhos: mapa.size });
  const paradoAntes = useRef(parado);
  useEffect(() => {
    if (!gravando) paradoAntes.current = parado;
  }, [gravando, parado]);
  const estado = estadoDoSelo({
    podeEditar: pode.editar,
    gravando: gravandoHaTempo || guarda.terminando,
    falhas: falhas.length,
    rascunhos: mapa.size,
    antes: gravando ? paradoAntes.current : null,
  });

  const ultima = entradas[0]?.at ?? null;
  const hora = ultima !== null ? formatTime(ultima) : null;

  const { nameOf } = pagina;
  const aberta = guarda.pergunta;
  const nomesDaPergunta = useMemo(
    () =>
      aberta
        ? nomesDasFalhas(falhas, {
            produtos,
            categorias,
            pracas,
            grupos: grupos.values(),
            entradas,
            pagina: nameOf,
            porFora: (chave) => mapaDeFora.get(chave)?.nome ?? null,
          })
        : SEM_NOMES,
    [aberta, falhas, produtos, categorias, pracas, grupos, entradas, nameOf, mapaDeFora],
  );
  const { tentarDeNovo: tentarDaPergunta, sair: sairDaGuarda, ficar } = guarda;
  /* "Sair sem salvar" (do Cardapio ou para outra marca) desiste de tudo o que
     nao foi salvo: a troca de marca nao desmonta a casa, e sem isto o selo
     seguiria em "Nao foi salvo" e toda saida perguntaria de novo (os ganchos
     esperam este `clearErrors`). O registro dos envios mora fora da casa e
     tambem sai. Dentro do Cardapio ("Descartar" o rascunho), as falhas ficam. */
  const fontesAgora = useRef({ actions, catalog, bulk, pagina });
  fontesAgora.current = { actions, catalog, bulk, pagina };
  const sairDoCardapio = aberta?.fora === true;
  const sair = useCallback(() => {
    if (sairDoCardapio) {
      const agora = falhasAgora.current;
      const fontes = fontesAgora.current;
      dispensarFotos(agora);
      fontes.actions.clearErrors();
      fontes.catalog.clearErrors();
      fontes.bulk.clearErrors();
      for (const chave of fontes.pagina.errorKeys) fontes.pagina.clearError(chave);
      falhasDeFora.limpar();
      const desfeitas = agora.filter((chave) => chave.startsWith("desfazer:"));
      if (desfeitas.length) setDispensadas((antes) => new Set([...antes, ...desfeitas]));
    }
    sairDaGuarda();
  }, [sairDoCardapio, sairDaGuarda, falhasDeFora]);

  /* Quem desenha a pergunta por rascunho no lugar dele: o rodape do produto
     aberto, da pagina Ordem (com rascunho) ou do Trazer; no celular nenhum se
     registra e ela fica no selo, no topo do palco. */
  const [lugares, setLugares] = useState(0);
  const receberSaida = useCallback(() => {
    let solto = false;
    setLugares((quantos) => quantos + 1);
    return () => {
      if (solto) return;
      solto = true;
      setLugares((quantos) => quantos - 1);
    };
  }, []);
  const pergunta = useMemo<CasaSaida | null>(
    () =>
      aberta
        ? {
            motivo: aberta.fora && falhas.length > 0 ? "falha" : "rascunho",
            fora: aberta.fora,
            falhas,
            nomes: nomesDaPergunta,
            rascunhos: rotulos,
            tentarDeNovo: tentarDaPergunta,
            sair,
            ficar,
          }
        : null,
    [aberta, falhas, nomesDaPergunta, rotulos, tentarDaPergunta, sair, ficar],
  );
  /* A pergunta por rascunho mora no lugar do rascunho quando ha quem a
     desenhe (conceito 4.11; GUIA 5.2, no rodape); a por falha, no selo. */
  const noLugar = pergunta !== null && pergunta.motivo === "rascunho" && lugares > 0;
  const saida = noLugar ? null : pergunta;
  const saidaNoLugar = noLugar ? pergunta : null;

  const terminando = guarda.terminando;
  const registrarTentativa = tentativas.registrar;
  const segurarTroca = guarda.segurarTroca;
  /* Andar dentro da casa: so o rascunho (e o editor de antes) segura; a falha
     a vista nao, porque ela fica no selo (a regra de `rumoDaSaida`). */
  const andar = guarda.navegacao.request;
  const gravacao = useMemo(
    () => ({
      estado,
      hora,
      falhas,
      terminando,
      saida,
      saidaNoLugar,
      receberSaida,
      registrarFalha,
      registrarTentativa,
      segurarTroca,
      acompanhar,
      andar,
    }),
    [estado, hora, falhas, terminando, saida, saidaNoLugar, receberSaida, registrarFalha, registrarTentativa, segurarTroca, acompanhar, andar],
  );
  return { gravacao, rascunhos, campos, navegacao: guarda.navegacao };
}
