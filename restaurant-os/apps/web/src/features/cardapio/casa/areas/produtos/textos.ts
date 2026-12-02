import type { ProductType } from "../../../../../lib/api";
import type { Pendencia } from "../../../model/completude";
import type { HistoryEntry } from "../../../model/historico";
import type { LoteAcao } from "../../../model/lote";
import type { CasaOrdem, CasaTexto } from "../../casa-contexto";
import type { FaltaDoFiltro, FiltroLigado, PilulaDeProdutos, VendaDoProduto } from "./filtros";

/*
 * OS MAPAS DE CHAVES DE PRODUTOS (plano 2.7: chave montada so por mapa tipado
 * de literais, cada literal escrito por extenso para o contrato da casa
 * conferir que existe nos dois idiomas). Nada de texto aqui: so chaves.
 * Comentario sem acento (catraca de i18n).
 */

export const ROTULO_DA_PILULA: Readonly<Record<PilulaDeProdutos, string>> = {
  tudo: "cardapio.casa.produtos.pilula.tudo",
  pausados: "cardapio.casa.produtos.pilula.pausados",
  falta: "cardapio.casa.produtos.pilula.falta",
  fora: "cardapio.casa.produtos.pilula.fora",
};

export const VAZIO_DA_PILULA: Readonly<Record<Exclude<PilulaDeProdutos, "tudo">, string>> = {
  pausados: "cardapio.casa.produtos.vazio.pausados",
  falta: "cardapio.casa.produtos.vazio.falta",
  fora: "cardapio.casa.produtos.vazio.fora",
};

/** O nome da serie do "Proximo" quando a lista vem de uma pilula ("Proximo pausado (2 de 3)"). */
export const SERIE_DA_PILULA: Readonly<Record<Exclude<PilulaDeProdutos, "tudo">, string>> = {
  pausados: "cardapio.casa.produtos.serie.pausados",
  falta: "cardapio.casa.produtos.serie.falta",
  fora: "cardapio.casa.produtos.serie.fora",
};

export const ROTULO_DA_ORDEM: Readonly<Record<CasaOrdem, string>> = {
  loja: "cardapio.casa.produtos.ordem.loja",
  falta: "cardapio.casa.produtos.ordem.falta",
  nome: "cardapio.casa.produtos.ordem.nome",
  "maior-preco": "cardapio.casa.produtos.ordem.maiorPreco",
  "menor-preco": "cardapio.casa.produtos.ordem.menorPreco",
  "maior-margem": "cardapio.casa.produtos.ordem.maiorMargem",
  "menor-margem": "cardapio.casa.produtos.ordem.menorMargem",
  novos: "cardapio.casa.produtos.ordem.novos",
};

export const ROTULO_DA_VENDA: Readonly<Record<VendaDoProduto, string>> = {
  vendendo: "cardapio.casa.produtos.venda.vendendo",
  pausado: "cardapio.casa.produtos.venda.pausado",
  naoVende: "cardapio.casa.produtos.venda.naoVende",
};

export const ROTULO_DA_FALTA: Readonly<Record<FaltaDoFiltro, string>> = {
  naoVende: "cardapio.casa.produtos.falta.naoVende",
  confira: "cardapio.casa.produtos.falta.confira",
  completar: "cardapio.casa.produtos.falta.completar",
  semCusto: "cardapio.casa.produtos.falta.semCusto",
  semFicha: "cardapio.casa.produtos.falta.semFicha",
  semCodigo: "cardapio.casa.produtos.falta.semCodigo",
};

export const ROTULO_DO_TIPO: Readonly<Record<ProductType, string>> = {
  SIMPLE: "cardapio.casa.produtos.tipo.simples",
  COMBO: "cardapio.casa.produtos.tipo.combo",
  SERVICE: "cardapio.casa.produtos.tipo.servico",
};

export const ROTULO_DA_FOTO: Readonly<Record<"com" | "sem", string>> = {
  com: "cardapio.casa.produtos.foto.com",
  sem: "cardapio.casa.produtos.foto.sem",
};

export const ROTULO_DAS_ESCOLHAS: Readonly<Record<"com" | "sem", string>> = {
  com: "cardapio.casa.produtos.escolhas.com",
  sem: "cardapio.casa.produtos.escolhas.sem",
};

/** O titulo de cada grupo do painel "Filtrar e ordenar". */
export const TITULO_DO_FILTRO: Readonly<Record<FiltroLigado, string>> = {
  venda: "cardapio.casa.produtos.painel.venda",
  falta: "cardapio.casa.produtos.painel.falta",
  foto: "cardapio.casa.produtos.painel.foto",
  tipo: "cardapio.casa.produtos.painel.tipo",
  praca: "cardapio.casa.produtos.painel.praca",
  categoria: "cardapio.casa.produtos.painel.categoria",
  escolhas: "cardapio.casa.produtos.painel.escolhas",
  nomeLongo: "cardapio.casa.produtos.painel.nomeLongo",
  marca: "cardapio.casa.produtos.painel.marca",
};

/** O que o lote fez, por acao (o "Desfazer" fica ao lado). */
export const FEITO_DO_LOTE: Readonly<Record<LoteAcao, string>> = {
  pause: "cardapio.casa.produtos.lote.feito.pausar",
  resume: "cardapio.casa.produtos.lote.feito.voltar",
  deactivate: "cardapio.casa.produtos.lote.feito.tirar",
  price: "cardapio.casa.produtos.lote.feito.preco",
  category: "cardapio.casa.produtos.lote.feito.categoria",
  station: "cardapio.casa.produtos.lote.feito.praca",
  restore: "cardapio.casa.produtos.lote.feito.deVolta",
  prep: "cardapio.casa.produtos.lote.feito.tempo",
};

/** O erro de cada codigo da leitura de dinheiro em fala de gente: a tabela unica da casa (casa-dinheiro.ts). */
export { chaveDoErroDoDinheiro } from "../../casa-dinheiro";

/* O motivo de quem continua sem vender, na linha de impacto do lote ("1 continua sem vender: o Bar esta desligado"). */
const MOTIVO_DO_IMPACTO: Readonly<Record<string, string>> = {
  "category-inactive": "cardapio.casa.produtos.lote.motivo.categoria",
  "station-inactive": "cardapio.casa.produtos.lote.motivo.praca",
  "no-station": "cardapio.casa.produtos.lote.motivo.semPraca",
  "group-empty": "cardapio.casa.produtos.lote.motivo.grupo",
  "no-price": "cardapio.casa.produtos.lote.motivo.semPreco",
  "no-category": "cardapio.casa.produtos.lote.motivo.semCategoria",
};

export function motivoDoImpacto(pendencia: Pendencia): CasaTexto | null {
  const chave = MOTIVO_DO_IMPACTO[pendencia.regra];
  if (!chave) return null;
  const params = pendencia.texto.params ?? {};
  return { key: chave, params: { nome: String(params.nome ?? ""), loja: String(params.loja ?? "") } };
}

/* O que mudou numa mudanca do historico, numa palavra ("Mudou preco e descricao", na volta do produto). */
type CampoDaVolta =
  | "preco"
  | "venda"
  | "descricao"
  | "foto"
  | "nome"
  | "categoria"
  | "praca"
  | "tempo"
  | "precoDeAntes"
  | "etiquetas"
  | "meioAMeio"
  | "cardapio"
  | "outro";

const PALAVRA_DO_CAMPO: Readonly<Record<CampoDaVolta, string>> = {
  preco: "cardapio.casa.produtos.volta.campo.preco",
  venda: "cardapio.casa.produtos.volta.campo.venda",
  descricao: "cardapio.casa.produtos.volta.campo.descricao",
  foto: "cardapio.casa.produtos.volta.campo.foto",
  nome: "cardapio.casa.produtos.volta.campo.nome",
  categoria: "cardapio.casa.produtos.volta.campo.categoria",
  praca: "cardapio.casa.produtos.volta.campo.praca",
  tempo: "cardapio.casa.produtos.volta.campo.tempo",
  precoDeAntes: "cardapio.casa.produtos.volta.campo.precoDeAntes",
  etiquetas: "cardapio.casa.produtos.volta.campo.etiquetas",
  meioAMeio: "cardapio.casa.produtos.volta.campo.meioAMeio",
  cardapio: "cardapio.casa.produtos.volta.campo.cardapio",
  outro: "cardapio.casa.produtos.volta.campo.outro",
};

const CAMPO_DA_MUDANCA: Readonly<Record<string, CampoDaVolta>> = {
  priceCents: "preco",
  isAvailable: "venda",
  description: "descricao",
  imageUrl: "foto",
  galleryImageUrls: "foto",
  name: "nome",
  categoryId: "categoria",
  kitchenStationId: "praca",
  preparationTimeMinutes: "tempo",
  compareAtCents: "precoDeAntes",
  tags: "etiquetas",
  builderKind: "meioAMeio",
  isActive: "cardapio",
};

function camposDaEntrada(entrada: HistoryEntry): CampoDaVolta[] {
  if (entrada.kind === "price") return ["preco"];
  if (entrada.kind === "availability") return ["venda"];
  if (entrada.kind === "description") return ["descricao"];
  if (entrada.kind === "image") return ["foto"];
  if (entrada.kind === "builder") return ["meioAMeio"];
  if (entrada.kind === "active") return ["cardapio"];
  if (entrada.kind === "field") {
    const campos = Object.keys(entrada.after).map((chave) => CAMPO_DA_MUDANCA[chave] ?? "outro");
    return campos.length ? campos : ["outro"];
  }
  return ["outro"];
}

/** As chaves das palavras do que mudou, sem repetir, na ordem em que mudou (a mais velha primeiro). */
export function palavrasDaVolta(entradas: readonly HistoryEntry[]): string[] {
  const vistos: CampoDaVolta[] = [];
  for (const entrada of [...entradas].reverse()) {
    for (const campo of camposDaEntrada(entrada)) if (!vistos.includes(campo)) vistos.push(campo);
  }
  return vistos.map((campo) => PALAVRA_DO_CAMPO[campo]);
}
