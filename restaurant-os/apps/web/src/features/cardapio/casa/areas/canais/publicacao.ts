import {
  ApiError,
  type CatalogPublicationBlocker,
  type CatalogPublicationItemResult,
  type CatalogPublicationPreview,
  type CatalogPublicationResult,
  type ModifierGroup,
  type Product,
} from "../../../../../lib/api";
import {
  CATALOG_PLAN_TTL_MS,
  CATALOG_REASON_MAX,
  CATALOG_REASON_MIN,
  canPublishCatalog,
  catalogReviewRows,
  countHousePricedChanges,
  hasCatalogChanges,
  hasImageWarning,
  type CatalogReviewRow,
} from "../../../../../lib/catalog-publication-ui";
import { serverErrorCode } from "../../../../../lib/operator-error";
import type { CasaTexto } from "../../casa-contexto";

/*
 * A PUBLICACAO NO iFOOD, EM CONTA PURA (conceito 4.8, "Publicar" em tres
 * passos). Toda decisao vem de `lib/catalog-publication-ui.js` (a mesma do
 * painel de Integracoes, coberta pelos testes dele): as linhas da revisao, o
 * que sobe com o preco da loja, quando o botao pode publicar, o que conta como
 * falha. Aqui so se poe a decisao em frase da casa:
 *   1. Conferir: os numeros do plano (so os que nao sao zero), os bloqueadores
 *      com o lugar de conserto no Cardapio e os avisos (orfaos, teto, categoria
 *      pausada no iFood);
 *   2. Riscos: um reconhecimento por risco que o plano prova (a maior variacao
 *      de preco e o que vai com o preco da loja), nunca um ritual vazio;
 *   3. Confirmar: o que falta para publicar e o conflito da resposta;
 *   e o resultado item por item, com a palavra do desfecho.
 * Comentario sem acento (catraca de i18n).
 */

export { CATALOG_PLAN_TTL_MS, CATALOG_REASON_MAX, CATALOG_REASON_MIN };

/* ---------- 1. Conferir ---------- */

export type ContagemDoPlano = { id: "criar" | "atualizar" | "sobem" | "caem" | "pausados"; n: number; rotulo: string };

const ROTULO_DA_CONTAGEM: Readonly<Record<ContagemDoPlano["id"], string>> = {
  criar: "cardapio.casa.canais.publicar.n.criar",
  atualizar: "cardapio.casa.canais.publicar.n.atualizar",
  sobem: "cardapio.casa.canais.publicar.n.sobem",
  caem: "cardapio.casa.canais.publicar.n.caem",
  pausados: "cardapio.casa.canais.publicar.n.pausados",
};

/**
 * Os numeros do plano na ordem da conceito ("12 a criar - 30 a atualizar - 4
 * precos sobem - 2 caem - 3 sobem pausados"), so os que nao sao zero: zero nao
 * vira numero ("0 preco sobe" e o plural errado do pt-BR).
 */
export function contagensDoPlano(preview: CatalogPublicationPreview["plan"]["preview"]): ContagemDoPlano[] {
  const todas: ContagemDoPlano[] = [
    { id: "criar", n: preview.itemsToCreate, rotulo: ROTULO_DA_CONTAGEM.criar },
    { id: "atualizar", n: preview.itemsToUpdate, rotulo: ROTULO_DA_CONTAGEM.atualizar },
    { id: "sobem", n: preview.priceIncreases, rotulo: ROTULO_DA_CONTAGEM.sobem },
    { id: "caem", n: preview.priceDecreases, rotulo: ROTULO_DA_CONTAGEM.caem },
    { id: "pausados", n: preview.itemsPublishedPaused, rotulo: ROTULO_DA_CONTAGEM.pausados },
  ];
  return todas.filter((contagem) => contagem.n > 0);
}

/** Onde o bloqueador se conserta no Cardapio: o campo do produto, ou o grupo em Complementos. */
export type AlvoDoBloqueio = { tipo: "produto"; produto: string; foco: string } | { tipo: "grupo"; grupo: string } | null;

export type BloqueioDoPlano = { chave: string; texto: CasaTexto; alvo: AlvoDoBloqueio };

const FRASE_DO_BLOQUEIO: Readonly<Record<CatalogPublicationBlocker["code"], string>> = {
  INVALID_PRICE: "cardapio.casa.canais.publicar.bloqueio.precoInvalido",
  ZERO_PRICE: "cardapio.casa.canais.publicar.bloqueio.precoZero",
  NAME_TOO_LONG: "cardapio.casa.canais.publicar.bloqueio.nomeLongo",
  DESCRIPTION_TOO_LONG: "cardapio.casa.canais.publicar.bloqueio.descricaoLonga",
  MISSING_CATEGORY: "cardapio.casa.canais.publicar.bloqueio.semCategoria",
  REQUIRED_GROUP_WITHOUT_OPTIONS: "cardapio.casa.canais.publicar.bloqueio.grupoVazio",
};

/* O campo do produto aberto (o `data-campo` da pagina do produto) que conserta cada bloqueador. */
const CAMPO_DO_BLOQUEIO: Readonly<Record<Exclude<CatalogPublicationBlocker["code"], "REQUIRED_GROUP_WITHOUT_OPTIONS">, string>> = {
  INVALID_PRICE: "produto.preco",
  ZERO_PRICE: "produto.preco",
  NAME_TOO_LONG: "produto.nome",
  DESCRIPTION_TOO_LONG: "produto.descricao",
  MISSING_CATEGORY: "produto.categoria",
};

/**
 * Os bloqueadores com o produto e o lugar do conserto. O servidor manda o
 * nome (nao o id): o produto e achado pelo nome entre os da loja da conexao
 * (o mesmo cardapio que o plano leu); o grupo obrigatorio vazio, pelo nome do
 * grupo. Sem achar, a linha fica sem "Abrir no Cardapio".
 */
export function bloqueiosDoPlano(
  bloqueadores: readonly CatalogPublicationBlocker[],
  produtos: readonly Pick<Product, "id" | "name">[],
  grupos: Iterable<Pick<ModifierGroup, "id" | "name">>,
): BloqueioDoPlano[] {
  const listaDeGrupos = [...grupos];
  const vistos = new Set<string>();
  const saida: BloqueioDoPlano[] = [];
  for (const bloqueio of bloqueadores) {
    const chave = `${bloqueio.code}:${bloqueio.name}:${bloqueio.groupName ?? ""}`;
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    const params = { nome: bloqueio.name, grupo: bloqueio.groupName ?? "", letras: bloqueio.length ?? 0, limite: bloqueio.limit ?? 0 };
    let alvo: AlvoDoBloqueio = null;
    if (bloqueio.code === "REQUIRED_GROUP_WITHOUT_OPTIONS") {
      const grupo = listaDeGrupos.find((item) => item.name === bloqueio.groupName);
      alvo = grupo ? { tipo: "grupo", grupo: grupo.id } : null;
    } else {
      const produto = produtos.find((item) => item.name === bloqueio.name);
      alvo = produto ? { tipo: "produto", produto: produto.id, foco: `${CAMPO_DO_BLOQUEIO[bloqueio.code]}:${produto.id}` } : null;
    }
    saida.push({ chave, texto: { key: FRASE_DO_BLOQUEIO[bloqueio.code], params }, alvo });
  }
  return saida;
}

/** Os avisos que nao travam, mas mudam a decisao: o que fica no iFood, o teto da vez e a categoria pausada la. */
export function avisosDoPlano(previa: CatalogPublicationPreview): CasaTexto[] {
  const avisos: CasaTexto[] = [];
  const detalhe = previa.plan;
  if (detalhe.orphans.length) avisos.push({ key: "cardapio.casa.canais.publicar.aviso.orfaos", params: { count: detalhe.orphans.length } });
  if (previa.itemsOverCap > 0) {
    const limite = detalhe.preview.itemsToCreate + detalhe.preview.itemsToUpdate - previa.itemsOverCap;
    avisos.push({ key: "cardapio.casa.canais.publicar.aviso.teto", params: { count: previa.itemsOverCap, limite } });
  }
  for (const aviso of detalhe.warnings) avisos.push({ key: "cardapio.casa.canais.publicar.aviso.categoriaPausada", params: { nome: aviso.name } });
  return avisos;
}

/* ---------- 2. Riscos ---------- */

export type RiscoDoPlano = { id: "variacao" | "casa"; texto: CasaTexto };

/**
 * Os riscos que o plano prova, cada um para um reconhecimento (as mesmas
 * condicoes de `canPublishCatalog`): a maior variacao de preco (a linha que
 * `catalogReviewRows` poe primeiro) e os itens que mudam com o preco da loja.
 */
export function riscosDoPlano(previa: CatalogPublicationPreview, dinheiro: (centavos: number) => string): RiscoDoPlano[] {
  const detalhe = previa.plan;
  const riscos: RiscoDoPlano[] = [];
  if ((detalhe.preview.largestPriceSwingCents ?? 0) > 0) {
    const maior = catalogReviewRows(detalhe.items).find((linha) => linha.deltaCents && linha.publishedCents !== null);
    if (maior && maior.publishedCents !== null) {
      riscos.push({
        id: "variacao",
        texto: {
          key: maior.direction === "down" ? "cardapio.casa.canais.publicar.risco.variacaoCai" : "cardapio.casa.canais.publicar.risco.variacaoSobe",
          params: { nome: maior.item.name, de: dinheiro(maior.publishedCents), para: dinheiro(maior.item.priceCents) },
        },
      });
    } else {
      riscos.push({ id: "variacao", texto: { key: "cardapio.casa.canais.publicar.risco.variacao", params: { valor: dinheiro(detalhe.preview.largestPriceSwingCents) } } });
    }
  }
  const casa = countHousePricedChanges(detalhe.items);
  if (casa > 0) riscos.push({ id: "casa", texto: { key: "cardapio.casa.canais.publicar.risco.casa", params: { count: casa } } });
  return riscos;
}

/* ---------- 3. Confirmar ---------- */

export type FaltaDaPublicacao = "riscos" | "motivo" | "codigo";

export type RitualDaPublicacao = {
  /** O plano descreve o que mudaria e nada impede: o ritual e oferecido (com a permissao). */
  oferecido: boolean;
  /** A conexao impede (status ou matriz de autoridade), com a frase do servidor. */
  conexaoImpede: readonly string[];
  podePublicar: boolean;
  /** O que falta para o botao valer, na ordem da tela. */
  faltas: FaltaDaPublicacao[];
};

/**
 * O estado do ritual: a mesma porta de `canPublishCatalog` (a do painel de
 * Integracoes) e, quando ela fecha, o que falta escrito por extenso.
 */
export function ritualDaPublicacao(entrada: {
  previa: CatalogPublicationPreview | null;
  publicId: string;
  confirmacao: string;
  motivo: string;
  cientes: { variacao: boolean; casa: boolean };
  pendente: boolean;
  inutil: boolean;
  travada: boolean;
  permitido: boolean;
}): RitualDaPublicacao {
  const { previa, publicId, confirmacao, motivo, cientes, pendente, inutil, travada, permitido } = entrada;
  const detalhe = previa?.plan ?? null;
  const mudancas = detalhe !== null && hasCatalogChanges(detalhe.items);
  const acionavel = mudancas && (detalhe?.blockers.length ?? 0) === 0 && !inutil;
  const conexaoImpede = acionavel ? (previa?.connectionBlockers ?? []) : [];
  const oferecido = acionavel && conexaoImpede.length === 0 && !travada;
  const podePublicar = canPublishCatalog({
    plan: previa,
    publicId,
    confirm: confirmacao.trim(),
    reason: motivo,
    houseAcknowledged: cientes.casa,
    swingAcknowledged: cientes.variacao,
    pending: pendente,
    expired: inutil,
    locked: travada,
    allowed: permitido,
  });
  const faltas: FaltaDaPublicacao[] = [];
  if (oferecido && detalhe) {
    if (((detalhe.preview.largestPriceSwingCents ?? 0) > 0 && !cientes.variacao) || (countHousePricedChanges(detalhe.items) > 0 && !cientes.casa)) faltas.push("riscos");
    const letras = motivo.trim().length;
    if (letras < CATALOG_REASON_MIN || letras > CATALOG_REASON_MAX) faltas.push("motivo");
    if (confirmacao.trim() !== publicId) faltas.push("codigo");
  }
  return { oferecido, conexaoImpede, podePublicar, faltas };
}

export type ConflitoDaPublicacao = "mudou" | "semConfirmacao" | "confirmar" | null;

/**
 * O que a recusa do servidor quer dizer para o ritual: 409 de resultado
 * incerto aponta "Sem confirmacao"; outro 409 e o cardapio que mudou durante a
 * revisao; a confirmacao de identidade que venceu (ou que a pessoa fechou)
 * pede para confirmar de novo.
 */
export function conflitoDaPublicacao(erro: unknown): ConflitoDaPublicacao {
  if (!(erro instanceof ApiError)) return null;
  const codigo = serverErrorCode(erro);
  if (codigo === "MFA_STEP_UP_REQUIRED" || codigo === "MFA_STEP_UP_CANCELLED") return "confirmar";
  if (erro.status !== 409) return null;
  return codigo === "CATALOG_COMMAND_OUTCOME_UNKNOWN" || erro.code === "CATALOG_COMMAND_OUTCOME_UNKNOWN" ? "semConfirmacao" : "mudou";
}

/* ---------- o resultado ---------- */

export type TomDoDesfecho = "ok" | "neutro" | "aviso" | "erro";

export type LinhaDoResultado = {
  id: string;
  nome: string;
  palavra: CasaTexto;
  tom: TomDoDesfecho;
  /** O texto cru do parceiro, em letra pequena, quando ha. */
  detalhe: string | null;
  /** A foto que nao subiu num item que subiu (aviso, nunca falha do item). */
  foto: string | null;
};

const MOTIVO_DA_RECUSA: Readonly<Record<NonNullable<CatalogPublicationItemResult["outcomeKey"]>, string>> = {
  PARTNER_CONFLICT: "cardapio.casa.canais.publicar.motivo.conflito",
  PARTNER_NOT_FOUND: "cardapio.casa.canais.publicar.motivo.naoEncontrado",
  PARTNER_VALIDATION: "cardapio.casa.canais.publicar.motivo.validacao",
  PARTNER_REJECTED: "cardapio.casa.canais.publicar.motivo.recusado",
};

const MOTIVO_DO_PULO: Readonly<Record<NonNullable<CatalogPublicationItemResult["skipReason"]>, string>> = {
  CATEGORY_FAILED: "cardapio.casa.canais.publicar.motivo.categoria",
  DEADLINE: "cardapio.casa.canais.publicar.motivo.prazo",
  CAP: "cardapio.casa.canais.publicar.motivo.teto",
  LEASE_LOST: "cardapio.casa.canais.publicar.motivo.vez",
};

const SEM_MOTIVO = "cardapio.casa.canais.publicar.motivo.semMotivo";

/** A palavra do desfecho de um item ("Publicado", "Recusado: ...", "Sem confirmacao: nao repita"). */
export function linhaDoResultado(item: CatalogPublicationItemResult, traduzir: (texto: CasaTexto) => string): LinhaDoResultado {
  const base = { id: item.localProductId, nome: item.name, detalhe: null as string | null, foto: hasImageWarning(item) ? item.photoWarning : null };
  switch (item.outcome) {
    case "PUBLISHED":
      return { ...base, palavra: { key: "cardapio.casa.canais.publicar.palavra.publicado" }, tom: "ok" };
    case "UNCHANGED":
      return { ...base, palavra: { key: "cardapio.casa.canais.publicar.palavra.semMudanca" }, tom: "neutro" };
    case "QUEUED":
      return { ...base, palavra: { key: "cardapio.casa.canais.publicar.palavra.naFila" }, tom: "neutro" };
    case "PARTIAL":
      return { ...base, palavra: { key: "cardapio.casa.canais.publicar.palavra.emParte" }, tom: "aviso", detalhe: item.detail ?? item.error };
    case "RETRYABLE":
      return { ...base, palavra: { key: "cardapio.casa.canais.publicar.palavra.tentar" }, tom: "aviso", detalhe: item.detail ?? item.error };
    case "UNKNOWN":
      return { ...base, palavra: { key: "cardapio.casa.canais.publicar.palavra.semConfirmacao" }, tom: "aviso" };
    case "SKIPPED": {
      const motivo = item.skipReason ? MOTIVO_DO_PULO[item.skipReason] : SEM_MOTIVO;
      return { ...base, palavra: { key: "cardapio.casa.canais.publicar.palavra.pulado", params: { motivo: traduzir({ key: motivo }) } }, tom: "aviso" };
    }
    case "REJECTED":
    default: {
      const motivo = item.outcomeKey ? traduzir({ key: MOTIVO_DA_RECUSA[item.outcomeKey] }) : (item.detail ?? item.error ?? traduzir({ key: SEM_MOTIVO }));
      return {
        ...base,
        palavra: { key: "cardapio.casa.canais.publicar.palavra.recusado", params: { motivo } },
        tom: "erro",
        detalhe: item.outcomeKey ? (item.detail ?? null) : null,
      };
    }
  }
}

export type ResumoDoResultado = { textos: CasaTexto[]; temFalha: boolean };

/**
 * O resumo do resultado CONTADO DA LISTA de itens (nunca do numero do
 * payload): "28 publicados - 2 recusados - 1 sem confirmacao". So entram os
 * desfechos que aconteceram.
 */
export function resumoDoResultado(resultado: CatalogPublicationResult): ResumoDoResultado {
  const conta = (desfecho: CatalogPublicationItemResult["outcome"]) => resultado.items.filter((item) => item.outcome === desfecho).length;
  const partes: [string, number][] = [
    ["cardapio.casa.canais.publicar.resultado.publicados", conta("PUBLISHED")],
    ["cardapio.casa.canais.publicar.resultado.semMudanca", conta("UNCHANGED")],
    ["cardapio.casa.canais.publicar.resultado.naFila", conta("QUEUED")],
    ["cardapio.casa.canais.publicar.resultado.emParte", conta("PARTIAL")],
    ["cardapio.casa.canais.publicar.resultado.recusados", conta("REJECTED")],
    ["cardapio.casa.canais.publicar.resultado.tentar", conta("RETRYABLE")],
    ["cardapio.casa.canais.publicar.resultado.semConfirmacao", conta("UNKNOWN")],
    ["cardapio.casa.canais.publicar.resultado.pulados", conta("SKIPPED")],
  ];
  const textos = partes.filter(([, n]) => n > 0).map(([key, count]) => ({ key, params: { count } }));
  const temFalha = resultado.items.some((item) => item.outcome !== "PUBLISHED" && item.outcome !== "UNCHANGED");
  return { textos, temFalha };
}

/** As linhas da revisao, como o painel de Integracoes as ordena (a paridade que o teste prende). */
export function linhasDaRevisao(previa: CatalogPublicationPreview | null): CatalogReviewRow[] {
  return previa ? catalogReviewRows(previa.plan.items) : [];
}
