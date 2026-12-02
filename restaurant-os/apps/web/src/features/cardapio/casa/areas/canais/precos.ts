import { ApiError, type ChannelPriceList, type ChannelPriceRow } from "../../../../../lib/api";
import {
  canClearChannelPrice,
  canDecideChannelPrice,
  channelPriceErrorKey,
  channelPriceRows,
  countUsingHousePrice,
  type ChannelPriceFilter,
} from "../../../../../lib/channel-price-ui";
import type { CasaTexto } from "../../casa-contexto";

/*
 * O PRECO SO NO iFOOD, EM CONTA PURA (conceito 4.8 e 5.2). A regra que tudo
 * aqui defende e a de `lib/channel-price-ui.js`: APAGAR NAO E GRAVAR ZERO. O
 * campo vazio volta ao preco da loja (`clearChannelPrice`, o DELETE da
 * decisao); zero e um preco decidido (brinde), que o iFood recusa ao publicar.
 * Os filtros, a ordem (categoria e nome), quem pode decidir e quem pode
 * voltar sao os da biblioteca; aqui so a frase da casa e o que cada gesto
 * pede ao servidor.
 * Comentario sem acento (catraca de i18n).
 */

export type { ChannelPriceFilter };

/** As linhas da grade no filtro pedido, na ordem da biblioteca (categoria, depois nome). */
export function linhasDoPreco(lista: ChannelPriceList | null, filtro: ChannelPriceFilter): ChannelPriceRow[] {
  return channelPriceRows(lista?.products, { filter: filtro });
}

/** "Todos - Usando o preco da loja (58) - Com preco proprio (3)", contados da lista (nunca do resumo do servidor). */
export function contagensDoPreco(lista: ChannelPriceList | null): { todos: number; casa: number; proprio: number } {
  const produtos = lista?.products ?? [];
  const casa = countUsingHousePrice(produtos);
  return { todos: produtos.length, casa, proprio: produtos.length - casa };
}

export type GestoDoPreco = { tipo: "decidir"; centavos: number } | { tipo: "voltar" } | { tipo: "nada" };

/**
 * O que o campo pede ao servidor: o vazio volta ao preco da loja (so quando
 * havia decisao: sem ela, nada a apagar); um valor, zero inclusive, e uma
 * decisao (o PUT). O mesmo valor ja decidido nao grava de novo.
 */
export function gestoDoPreco(linha: Pick<ChannelPriceRow, "channelPriceCents"> | null | undefined, centavos: number | null): GestoDoPreco {
  if (centavos === null) return canClearChannelPrice(linha) ? { tipo: "voltar" } : { tipo: "nada" };
  if (linha && linha.channelPriceCents === centavos) return { tipo: "nada" };
  return { tipo: "decidir", centavos };
}

/** A conexao aceita decisao nova? So a desconectada recusa (apagar continua valendo nela). */
export function aceitaDecisao(status: string | null | undefined): boolean {
  return status ? canDecideChannelPrice(status) : true;
}

const FRASE_DO_ERRO: Readonly<Record<ReturnType<typeof channelPriceErrorKey>, string | null>> = {
  CHANNEL_PRICE_NOT_SET: "cardapio.casa.canais.preco.erro.naoDecidido",
  CHANNEL_PRICE_ALREADY_CLEARED: "cardapio.casa.canais.preco.erro.jaVoltou",
  INTEGRATION_CONNECTION_TERMINAL: "cardapio.casa.canais.preco.erro.desconectada",
  unknown: null,
};

/**
 * A recusa do preco em frase da casa: os tres codigos da biblioteca, o 403
 * ("Seu perfil nao pode mudar isto.") e a falta de rede; o resto fica com a
 * frase do servidor (quem chama passa pelo tradutor da operacao). `corrida`
 * diz que outra pessoa mexeu na mesma linha: a grade le de novo.
 */
export function erroDoPreco(erro: unknown): { texto: CasaTexto | null; corrida: boolean } {
  const chave = channelPriceErrorKey(erro);
  const frase = FRASE_DO_ERRO[chave];
  if (frase) return { texto: { key: frase }, corrida: chave !== "INTEGRATION_CONNECTION_TERMINAL" };
  if (erro instanceof ApiError) {
    if (erro.kind === "network") return { texto: { key: "cardapio.casa.canais.erro.semRede" }, corrida: false };
    if (erro.status === 403) return { texto: { key: "cardapio.casa.estado.semPermissao" }, corrida: false };
    if (erro.status === 404 || erro.status === 409) return { texto: null, corrida: true };
  }
  return { texto: null, corrida: false };
}

/** Troca uma linha da lista pela resposta do servidor (a grade nao espera a releitura). */
export function trocarLinha(lista: ChannelPriceList | undefined, linha: ChannelPriceRow): ChannelPriceList | undefined {
  if (!lista) return lista;
  const produtos = lista.products.map((item) => (item.productId === linha.productId ? linha : item));
  const comPreco = produtos.filter((item) => item.channelPriceCents !== null).length;
  return { ...lista, products: produtos, summary: { products: produtos.length, withChannelPrice: comPreco, usingHousePrice: produtos.length - comPreco } };
}
