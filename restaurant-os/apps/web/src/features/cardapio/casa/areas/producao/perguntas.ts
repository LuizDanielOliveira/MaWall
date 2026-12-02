import type { KitchenStation, KitchenStationType, Product } from "../../../../../lib/api";
import { stationOffEffect } from "../../../../../lib/station-off-effect";
import type { CardapioData } from "../../../hooks/use-cardapio-data";
import { orderPatches, type OrderPatch } from "../../../model/categorias";
import type { BulkAction, CatalogItem, HistoryEntry } from "../../../model/historico";
import { saleStates } from "../../../model/venda";

/*
 * AS CONTAS DE PRODUCAO (conceito 4.7 e L1-L8 de antes), puras: o que as
 * bandejas desenham e o que as perguntas no lugar dizem sai daqui, e os
 * testes conferem aqui, sem DOM.
 *   - A ordem das pracas e a do servidor (`compareStations`: posicao, nome em
 *     ordem de byte, id). A praca padrao e a primeira COZINHA ligada, e sem
 *     cozinha a primeira ligada (`pickDefaultStation`).
 *   - As bandejas: uma por praca, mais "Sem praca propria" so quando ha
 *     produto no cardapio sem praca (servico nao passa pela cozinha e fica
 *     fora). Cada uma conta os produtos e os que vendem.
 *   - As perguntas de desligar: a ultima ligada (`stationOffEffect`,
 *     LAST_ACTIVE: a loja publica inteira esgota), a padrao (DEFAULT: os
 *     produtos dela param como os de qualquer praca desligada, e os sem praca
 *     propria vao para a nova padrao) e a comum (quantos dela param). Mover
 *     de lugar tambem pode trocar a padrao. As contas da pergunta sao da
 *     filial (a praca e uma so para todas as lojas): quem chama passa os
 *     numeros de todas as lojas, nunca os da lente, e eles saem de uma conta
 *     so (`contasDaFilial`), a da cabeca da praca e a da chave da praca em
 *     Produtos.
 * Comentario sem acento (catraca de i18n).
 */

type Ordenavel = Pick<KitchenStation, "id" | "name" | "sortOrder">;

/** A ordem do servidor (`compareStations` de sale-availability.ts). */
export function compararPracas(a: Ordenavel, b: Ordenavel): number {
  if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
  if (a.name !== b.name) return a.name < b.name ? -1 : 1;
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}

export function pracasEmOrdem<T extends Ordenavel>(pracas: readonly T[]): T[] {
  return [...pracas].sort(compararPracas);
}

/** A praca padrao (`pickDefaultStation`): a primeira cozinha ligada, senao a primeira ligada; null sem nenhuma ligada. */
export function pracaPadrao<T extends Ordenavel & Pick<KitchenStation, "isActive" | "type">>(pracas: readonly T[]): T | null {
  const ligadas = pracasEmOrdem(pracas.filter((praca) => praca.isActive));
  return ligadas.find((praca) => praca.type === "KITCHEN") ?? ligadas[0] ?? null;
}

/**
 * A praca e a padrao? O `isDefault` do servidor quando vem; sem ele (servidor
 * anterior, a bancada), a regra de `pickDefaultStation`. A pilula "Padrao" e a
 * pergunta de desligar leem daqui: as duas nunca discordam.
 */
export function ehPadrao<T extends Ordenavel & Pick<KitchenStation, "isActive" | "type" | "isDefault">>(praca: T, pracas: readonly T[]): boolean {
  if (typeof praca.isDefault === "boolean") return praca.isDefault;
  return pracaPadrao(pracas)?.id === praca.id;
}

/** A padrao de agora (a de `ehPadrao`): para onde vao os produtos sem praca propria. */
export function padraoAtual<T extends Ordenavel & Pick<KitchenStation, "isActive" | "type" | "isDefault">>(pracas: readonly T[]): T | null {
  return pracasEmOrdem(pracas).find((praca) => ehPadrao(praca, pracas)) ?? null;
}

/** O produto entra numa bandeja: no cardapio e nao e servico (servico nao vai para a cozinha). */
export function vaiParaPraca(produto: Pick<Product, "isActive" | "type">): boolean {
  return produto.isActive && produto.type !== "SERVICE";
}

export type BandejaDaProducao =
  | { tipo: "praca"; id: string; praca: KitchenStation; produtos: Product[]; vendendo: number; padrao: boolean }
  | { tipo: "sem"; id: string; produtos: Product[]; vendendo: number };

export const BANDEJA_SEM_PRACA = "__sem_praca__";

/* Por nome, na ordem do idioma do aparelho (a regionalizacao da casa nao escreve idioma fixo). */
const porNome = (a: Pick<Product, "name">, b: Pick<Product, "name">) => a.name.localeCompare(b.name);

/**
 * As bandejas da Producao: as pracas na ordem do servidor, cada uma com os
 * produtos dela (por nome), e "Sem praca propria" no fim, so quando existe.
 * O produto de uma praca que a lista nao tem (apagada noutra tela) cai em
 * "Sem praca propria": e para la que ele vai de fato.
 */
export function bandejasDaProducao(entrada: {
  produtos: readonly Product[];
  pracas: readonly KitchenStation[];
  vende: (produto: Product) => boolean;
}): BandejaDaProducao[] {
  const ordenadas = pracasEmOrdem(entrada.pracas);
  const conhecidas = new Set(ordenadas.map((praca) => praca.id));
  const daProducao = entrada.produtos.filter(vaiParaPraca);
  const bandejas: BandejaDaProducao[] = ordenadas.map((praca) => {
    const produtos = daProducao.filter((produto) => produto.kitchenStationId === praca.id).sort(porNome);
    return { tipo: "praca", id: praca.id, praca, produtos, vendendo: produtos.filter(entrada.vende).length, padrao: ehPadrao(praca, ordenadas) };
  });
  const soltos = daProducao.filter((produto) => !produto.kitchenStationId || !conhecidas.has(produto.kitchenStationId)).sort(porNome);
  if (soltos.length) bandejas.push({ tipo: "sem", id: BANDEJA_SEM_PRACA, produtos: soltos, vendendo: soltos.filter(entrada.vende).length });
  return bandejas;
}

/** O que as perguntas de desligar e de mudar a padrao contam: todas as lojas da filial. */
export type ContasDaFilial = {
  /** Quantos produtos de cada praca vendem agora, em todas as lojas. */
  vendendo: ReadonlyMap<string, number>;
  /** Quantos produtos estao sem praca propria em todas as lojas (vao para a padrao). */
  soltos: number;
  /** A lente esta numa loja: a tela mostra so ela, e a pergunta diz "em todas as lojas". */
  recortada: boolean;
};

/** O que a conta da filial le dos dados da casa (da lente, so a loja dela). */
export type DadosDaFilial = Pick<CardapioData, "products" | "allProducts" | "stations" | "views" | "groupsById"> & {
  lens: Pick<CardapioData["lens"], "activeBrandId">;
};

/**
 * AS CONTAS DA FILIAL, numa conta so: a cabeca da praca na Producao
 * (`useBandejas().filial`, use-producao.ts) e a chave "Ligada" de Produtos
 * agrupado por praca (`contasDaPraca`, publico.ts) leem daqui. A praca e uma
 * so para todas as lojas, entao conta a FILIAL: sem lente, a filial e a tela
 * (o estado de venda da tela, `views`); com lente, o mesmo estado de venda
 * (`saleStates`) sobre todas as lojas. Nunca o recorte da lista (a pilula, a
 * busca, o painel de filtros): desligar a praca trava todos os produtos dela,
 * nao so os que a lista mostra.
 */
export function contasDaFilial(dados: DadosDaFilial): ContasDaFilial {
  const recortada = dados.lens.activeBrandId !== null;
  const estados = recortada ? saleStates(dados.allProducts, [...dados.groupsById.values()], dados.stations) : null;
  const bandejas = bandejasDaProducao({
    produtos: recortada ? dados.allProducts : dados.products,
    pracas: dados.stations,
    vende: (produto) => (estados ? estados.get(produto.id)?.state : dados.views.get(produto.id)?.state?.state) === "SELLING",
  });
  return {
    vendendo: new Map(bandejas.flatMap((bandeja): [string, number][] => (bandeja.tipo === "praca" ? [[bandeja.id, bandeja.vendendo]] : []))),
    soltos: bandejas.find((bandeja) => bandeja.id === BANDEJA_SEM_PRACA)?.produtos.length ?? 0,
    recortada,
  };
}

export type FraseDaPergunta = { key: string; params?: Record<string, string | number> };

/**
 * A consequencia de desligar a praca (a pergunta no lugar), pela regra de
 * `stationOffEffect` e de `station-sale.js`: a ultima ligada esgota a loja
 * inteira; a comum trava os dela. A padrao tambem trava os dela (a praca
 * desligada trava a venda de quem e dela, padrao ou nao) e, com produto sem
 * praca propria, passa o papel adiante: a frase diz as duas coisas, os dela
 * que param primeiro. Sem nenhum dela vendendo, so a troca da padrao.
 * `vendendo` e `soltos` sao da filial (todas as lojas).
 */
export function consequenciaDeDesligar(praca: KitchenStation, pracas: readonly KitchenStation[], vendendo: number, soltos: number): FraseDaPergunta {
  const efeito = stationOffEffect({ ...praca, isDefault: ehPadrao(praca, pracas) }, [...pracas]);
  if (efeito === "LAST_ACTIVE") return { key: "cardapio.casa.producao.perguntas.ultima" };
  if (efeito === "DEFAULT" && soltos > 0) {
    const nova = pracaPadrao(pracas.map((item) => (item.id === praca.id ? { ...item, isActive: false } : item)));
    if (nova && vendendo > 0) return { key: "cardapio.casa.producao.perguntas.padraoEDela", params: { count: vendendo, soltos, nova: nova.name } };
    if (nova) return { key: "cardapio.casa.producao.perguntas.padrao", params: { nova: nova.name, count: soltos } };
  }
  if (vendendo <= 0) return { key: "cardapio.casa.producao.perguntas.normalNenhum" };
  return { key: "cardapio.casa.producao.perguntas.normal", params: { count: vendendo } };
}

/** As trocas de posicao para mover a praca uma casa (a mesma conta de `orderPatches`). */
export function trocaDeOrdem(pracas: readonly KitchenStation[], pracaId: string, passo: -1 | 1): OrderPatch[] {
  const ordenadas = pracasEmOrdem(pracas);
  const indice = ordenadas.findIndex((praca) => praca.id === pracaId);
  if (indice < 0) return [];
  return orderPatches(ordenadas, ordenadas, indice, passo);
}

/** Os itens do lote de catalogo de uma troca de ordem de praca. */
export function itensDaTroca(patches: readonly OrderPatch[], pracas: readonly KitchenStation[]): CatalogItem[] {
  const nomes = new Map(pracas.map((praca) => [praca.id, praca.name]));
  return patches.map((patch) => ({
    entity: "station",
    id: patch.id,
    name: nomes.get(patch.id) ?? "",
    before: { sortOrder: patch.before },
    after: { sortOrder: patch.sortOrder },
  }));
}

/**
 * A praca padrao muda com a troca de ordem? Devolve a nova padrao (a pergunta
 * "Mudar a praca padrao?"), ou null quando a padrao continua a mesma.
 */
export function padraoDepoisDaTroca(pracas: readonly KitchenStation[], patches: readonly OrderPatch[]): KitchenStation | null {
  if (!patches.length) return null;
  const antes = padraoAtual(pracas);
  const novos = new Map(patches.map((patch) => [patch.id, patch.sortOrder]));
  const depois = pracaPadrao(pracas.map((praca) => (novos.has(praca.id) ? { ...praca, sortOrder: novos.get(praca.id) as number } : praca)));
  return depois && depois.id !== antes?.id ? depois : null;
}

/** A posicao da praca nova: depois de todas (o servidor poe 0 sem pedido, e ela iria para o comeco). */
export function posicaoDaNova(pracas: readonly Pick<KitchenStation, "sortOrder">[]): number {
  return pracas.reduce((maior, praca) => Math.max(maior, praca.sortOrder), 0) + 1;
}

/** Nome repetido na filial (o servidor recusa com 409; a tela avisa antes de mandar). */
export function nomeRepetido(nome: string, pracas: readonly Pick<KitchenStation, "id" | "name">[], ignorar?: string): boolean {
  const limpo = nome.trim();
  return pracas.some((praca) => praca.id !== ignorar && praca.name === limpo);
}

/** O que a bandeja da praca nova mandou ao servidor (o "Tentar de novo" manda o mesmo). */
export type EnvioDaNova = { nome: string; tipo: KitchenStationType };

/** A recusa do servidor a praca nova: a frase dele e o envio recusado. */
export type RecusaDaNova = { texto: string; envio: EnvioDaNova };

/*
 * A recusa a vista mora na casa (`campos.guardarRascunho`) com a visita em
 * que nasceu (`coluna.visita`): a bandeja que remonta pela largura (o palco e
 * o celular) a traz de volta, e o selo com ela. Sair da area e voltar e outra
 * visita, e a recusa de antes nao volta.
 */
export function guardarRecusaDaNova(visita: number, recusa: RecusaDaNova): string {
  return JSON.stringify({ visita, texto: recusa.texto, envio: { nome: recusa.envio.nome, tipo: recusa.envio.tipo } });
}

/** A recusa guardada nesta visita, ou null (nada guardado, outra visita, forma estranha). */
export function lerRecusaDaNova(texto: string | undefined, visita: number): RecusaDaNova | null {
  if (!texto) return null;
  try {
    const lido: unknown = JSON.parse(texto);
    if (!lido || typeof lido !== "object" || Array.isArray(lido)) return null;
    const registro = lido as Record<string, unknown>;
    if (registro.visita !== visita || typeof registro.texto !== "string" || !registro.texto) return null;
    const envio = registro.envio;
    if (!envio || typeof envio !== "object" || Array.isArray(envio)) return null;
    const { nome, tipo } = envio as Record<string, unknown>;
    if (typeof nome !== "string" || !nome || typeof tipo !== "string" || !tipo) return null;
    return { texto: registro.texto, envio: { nome, tipo: tipo as KitchenStationType } };
  } catch {
    return null;
  }
}

/** Os tipos que o segmentado mostra: Cozinha e Bar, mais o da praca quando e outro (Chapa, Cafe...). */
export function tiposDoSegmentado(atual: KitchenStationType): KitchenStationType[] {
  const base: KitchenStationType[] = ["KITCHEN", "BAR"];
  return base.includes(atual) ? base : [...base, atual];
}

/** As pracas por onde os marcados passam (a linha de impacto do lote), na ordem das bandejas. */
export function pracasDosMarcados(bandejas: readonly BandejaDaProducao[], marcados: ReadonlySet<string>): { nomes: string[]; semPraca: boolean } {
  const nomes: string[] = [];
  let semPraca = false;
  for (const bandeja of bandejas) {
    if (!bandeja.produtos.some((produto) => marcados.has(produto.id))) continue;
    if (bandeja.tipo === "praca") nomes.push(bandeja.praca.name);
    else semPraca = true;
  }
  return { nomes, semPraca };
}

/*
 * A ENTRADA DO HISTORICO DE UM PEDIDO (o Desfazer no lugar), a mesma conta de
 * areas/categorias/ordem.ts (a regra 4 do plano nao deixa importar de la). O
 * historico vem do mais novo para o mais velho; a entrada do pedido e a MAIS
 * ANTIGA depois de `desde` que casa com ele, procurada de tras para frente.
 * A gravacao seguinte da mesma praca (o tipo depois do nome) ou o lote
 * seguinte dos mesmos produtos (pausar os da praca depois de mandar para o
 * Bar) e outro pedido e nunca toma o lugar do Desfazer deste.
 */

/** A entrada de catalogo deste pedido: depois de `desde`, em `id`, com um dos `campos` gravados. */
export function entradaDepoisDe(entradas: readonly HistoryEntry[], desde: number, id: string, campos: readonly string[]): HistoryEntry | null {
  for (let indice = entradas.length - 1; indice >= 0; indice -= 1) {
    const entrada = entradas[indice];
    if (entrada.id <= desde) continue;
    if ((entrada.catalog?.items ?? []).some((item) => item.id === id && campos.some((campo) => campo in item.after))) return entrada;
  }
  return null;
}

/** A entrada de lote deste pedido: depois de `desde`, com a mesma acao, em algum destes produtos. */
export function loteDepoisDe(entradas: readonly HistoryEntry[], desde: number, produtos: readonly string[], acao: BulkAction): HistoryEntry | null {
  const ids = new Set(produtos);
  for (let indice = entradas.length - 1; indice >= 0; indice -= 1) {
    const entrada = entradas[indice];
    const lote = entrada.bulk;
    if (entrada.id <= desde || !lote || lote.action !== acao) continue;
    if (lote.items.some((item) => ids.has(item.productId))) return entrada;
  }
  return null;
}
