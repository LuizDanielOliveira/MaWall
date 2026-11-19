/**
 * AS FRASES DO INICIO 2.0 (Loja publica 2.0, grupo A, 17/11/2026).
 *
 * Capa, cartao de receber, "Presente da casa", trilho de sabores, "Oi de
 * novo" e a busca por ingrediente. Cada frase cabe em uma linha a 360 px no
 * lugar onde mora (regra do dono: mensagem no maximo 2 linhas, rotulo de
 * botao em 1). Leitura estatica `tv.chave` so: e o que deixa o renomeio de
 * chaves (`dictionary-keys.mjs`) encurtar este dicionario no build.
 */
export const tv = {
  noMinimum: "Sem pedido mínimo",
  minimum: (amount: string) => `Pedido mínimo ${amount}`,
  payPickup: "você só paga na retirada",
  payDelivery: "você só paga na entrega",
  brands: (count: number) => `${count} cardápios`,
  brandsTitle: (count: number) => `Mesma cozinha, ${count} cardápios`,
  brandsBody: "Cada marca fecha a sua sacola. A entrega sai da mesma casa.",
  brandHere: "Você está aqui",
  brandOpen: "Aberto agora",
  brandClosed: "Fechado agora",
  search: "Buscar no cardápio",
  giftTitle: "Presente da casa",
  giftFirst: "1º pedido",
  giftMinimum: (amount: string) => `mín. ${amount}`,
  giftTake: "Pegar",
  giftTaken: "Pego",
  giftDone: "Cupom guardado. O desconto é conferido no fechamento.",
  off: (percent: number) => `${percent}% OFF`,
  save: (amount: string) => `Economize ${amount}`,
  was: "Antes",
  flavors: (count: number) => `${count} sabores`,
  flavorHint: "Toque num sabor para ver do que é feito.",
  fromLabel: "a partir de",
  seeAll: "Ver todos",
  seeAllHalf: "e montar meio a meio",
  seeAllOne: "e montar a sua",
  hello: (name: string) => `Oi de novo, ${name}`,
  lastOrder: "Seu último pedido",
  orderOf: (when: string) => `Seu pedido de ${when}`,
  again: "Repetir",
  againNamed: (amount: string) => `Repetir o último pedido, ${amount}`,
  more: (count: number) => `+ ${count} ${count === 1 ? "item" : "itens"}`,
  searchFlavors: (category: string) => `Sabores · ${category}`,
  searchNone: (term: string) => `Nada com “${term}”. Tente um ingrediente, como “bacon”.`,
  searchAll: "Ver todo o cardápio",
  soldOut: "Esgotado",
  openUntil: (hour: string) => `Aberto até ${hour}`,
  closedOpens: (hour: string) => `Fechado · abre ${hour}`,
  makeChip: "Monte a sua",
  feeLine: (fee: string) => `entrega ${fee}`,
  feeFree: "entrega grátis",
  searchBack: "Voltar ao cardápio",
  bagPickup: (min: number, max: number) => `Retire em ${min}–${max} min`,
  bagDelivery: (min: number, max: number) => `Entrega em ${min}–${max} min`,
  halfCircle: "Meio a meio",
  offers: (count: number) => `${count} ofertas`,
  offersHint: "Preço de antes riscado, sem precisar ler a descrição.",
} as const;
