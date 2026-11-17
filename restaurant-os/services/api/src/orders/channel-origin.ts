import { OrderOrigin } from '@prisma/client';

/**
 * Pedido de MARKETPLACE — a pergunta que o codigo fazia como "e do iFood?".
 *
 * Ate 13/11/2026 `OrderOrigin.IFOOD` era o unico marketplace, e por isso
 * dezenas de pontos (fila, passe da cozinha, conta, pagamento na porta,
 * comanda impressa, relatorio) testavam `origin === IFOOD` querendo dizer
 * "este pedido veio de um canal parceiro, e o parceiro e dono do ciclo dele".
 * Com a 99Food a pergunta precisa de UM lugar para morar: um segundo
 * marketplace que nao passasse em cada um daqueles testes seria tratado como
 * pedido da casa — editavel aqui, concluido pelo passe, cobrado sem conta.
 *
 * REGRA DE OURO: para `IFOOD` toda funcao deste arquivo responde exatamente o
 * que o teste antigo respondia. Trocar `origin === IFOOD` por
 * `isChannelOrderOrigin(origin)` nao muda nada para o iFood, por construcao.
 *
 * O QUE NAO MORA AQUI: o que e do iFood de verdade (fiscal intermediado pelo
 * CNPJ do iFood, avaliacoes, Sob Demanda, catalogo). Esses pontos continuam
 * testando `IFOOD` e NAO devem ser trocados por este predicado.
 */
export const CHANNEL_ORDER_ORIGINS: readonly OrderOrigin[] = [
  OrderOrigin.IFOOD,
  OrderOrigin.NINETYNINE_FOOD,
];

export function isChannelOrderOrigin(
  origin: string | null | undefined,
): boolean {
  return origin === OrderOrigin.IFOOD || origin === OrderOrigin.NINETYNINE_FOOD;
}

/** Nome do parceiro como o operador o conhece, para mensagens. */
export function channelOriginLabel(origin: string | null | undefined): string {
  return origin === OrderOrigin.NINETYNINE_FOOD ? '99Food' : 'iFood';
}

/**
 * Como o artigo entra antes do nome do parceiro (pronto pelo tempo,
 * 15/11/2026). A forma e dada pela do iFood: `'o'` (o iFood / a 99Food),
 * `'do'` (do iFood / da 99Food) e `'pelo'` (pelo iFood / pela 99Food).
 */
export type ChannelOriginArticleForm = 'o' | 'do' | 'pelo';

const CHANNEL_ORIGIN_FEMININE: Readonly<
  Record<ChannelOriginArticleForm, string>
> = { o: 'a', do: 'da', pelo: 'pela' };

/**
 * O nome do parceiro com o artigo certo: "o iFood", mas "a 99Food". Sem isto
 * a mensagem da 99Food saia "Avisar o 99Food" e "cancele pelo 99Food". Para o
 * iFood (e para qualquer origem que nao seja a 99Food) a resposta e a mesma
 * que se escrevia a mao, como em `channelOriginLabel`.
 */
export function channelOriginArticle(
  origin: string | null | undefined,
  form: ChannelOriginArticleForm = 'o',
): string {
  return origin === OrderOrigin.NINETYNINE_FOOD
    ? `${CHANNEL_ORIGIN_FEMININE[form]} 99Food`
    : `${form} iFood`;
}

/**
 * Origem que o pedido de uma conexao recebe ao virar venda.
 *
 * O padrao e `IFOOD` de proposito: era o valor fixo antes desta funcao
 * existir, e qualquer provider que ela nao conheca continua gravando o que
 * sempre gravou. So a chave exata da 99Food muda a resposta.
 */
export function channelOriginForProvider(
  provider: string | null | undefined,
): OrderOrigin {
  return provider === 'ninetynine-food'
    ? OrderOrigin.NINETYNINE_FOOD
    : OrderOrigin.IFOOD;
}

/**
 * Valor de `deliveredBy` quando o entregador e da 99Food.
 *
 * Separado de `'IFOOD'` de proposito: o que e do iFood de verdade (rastreio,
 * codigo de coleta, Sob Demanda) continua testando `'IFOOD'` e nao pode
 * acender para um pedido da 99Food.
 */
export const NINETYNINE_FOOD_DELIVERED_BY = '99FOOD';

/**
 * A ENTREGA E DO PARCEIRO? — a pergunta que o codigo fazia como
 * `deliveredBy === 'IFOOD'` querendo dizer "o motoboy nao e nosso": nao abre
 * corrida propria, nao despacha daqui, a taxa de entrega sai do liquido.
 *
 * `null`/ausente continua contando como entrega PROPRIA, a regra de sempre.
 * Para `'IFOOD'` a resposta e a mesma do teste antigo.
 */
export function isPartnerDelivery(
  deliveredBy: string | null | undefined,
): boolean {
  return (
    deliveredBy === 'IFOOD' || deliveredBy === NINETYNINE_FOOD_DELIVERED_BY
  );
}

/** Nome do parceiro dono do entregador, para texto de comanda e mensagem. */
export function partnerDeliveryLabel(
  deliveredBy: string | null | undefined,
): string {
  return deliveredBy === NINETYNINE_FOOD_DELIVERED_BY ? '99Food' : 'iFood';
}

/** Recortes agrupados de origem aceitos pela fila (`originGroup`). */
export const ORDER_ORIGIN_GROUPS = ['MARKETPLACE'] as const;
export type OrderOriginGroup = (typeof ORDER_ORIGIN_GROUPS)[number];

/**
 * O `where` de origem da fila. `originGroup` vence `origin`; sem nenhum dos
 * dois, nao ha recorte. Para quem so manda `origin` (o painel de sempre) o
 * resultado e o mesmo de antes.
 */
export function orderOriginWhere(query: {
  origin?: OrderOrigin | null;
  originGroup?: OrderOriginGroup | null;
}): { origin?: OrderOrigin | { in: OrderOrigin[] } } {
  if (query.originGroup === 'MARKETPLACE') {
    return { origin: { in: [...CHANNEL_ORDER_ORIGINS] } };
  }
  return query.origin ? { origin: query.origin } : {};
}
