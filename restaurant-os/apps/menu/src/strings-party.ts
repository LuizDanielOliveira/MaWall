/**
 * AS FRASES DAS DUAS PECAS NOVAS DO INICIO (prototipo v7, 19/11/2026): "Para
 * quantas pessoas?" e "Mais pedidos" numerado. Moram FORA de strings-home.ts de
 * proposito: aquele dicionario viaja na primeira carga da loja; este so chega
 * junto com as duas pecas, que carregam sob demanda. Leitura estatica tq.chave.
 */
export const tq = {
  // "Para quantas pessoas?" (prototipo v7)
  partyAria: "Sugestão pelo tamanho do grupo",
  partyTitle: "Para quantas pessoas?",
  partySub: "A casa monta a sugestão",
  partyOne: "Só eu",
  partyTwo: "2 pessoas",
  partyFour: "3 ou 4",
  partySix: "5 ou mais",
  partySlices: (count: number) => `${count} fatias`,
  partySmall: "1 broto de 1 sabor",
  partySmallHint: "bem servido para uma pessoa",
  partySmallGo: "Escolher o sabor",
  partyHalf: "1 grande meio a meio",
  partyHalfHint: "cada um escolhe a sua metade",
  partyHalfGo: "Montar a pizza",
  partyComboRanked: "o combo que mais sai para 3 ou 4",
  partyComboHint: "na medida para 3 ou 4",
  partyComboGo: "Ver o combo",
  partyComboSweet: "Combo de 2 + 1 broto doce",
  partySweetHint: "sobra pizza para 5 ou 6",
  partySweetGo: "Começar pelo combo",
  // "Mais pedidos hoje", numerado (prototipo v7)
  rankTitle: "Mais pedidos",
  rankAt: (store: string) => `na ${store}`,
  rankSub: "Contado dos pedidos dos últimos 30 dias, não escolhido a dedo.",
  rankPlace: (place: number) => `${place}º`,
  rankPlaceSpoken: (place: number) => `${place}º mais pedido:`,
  // "Monte sua pizza" e "Da mesma cozinha" (fidelidade ao prototipo v7)
  makeTitle: "Monte sua pizza",
  makeHintBroto: "Broto ou grande · meio a meio pelo sabor mais caro",
  makeHint: "Meio a meio pelo sabor mais caro",
  makeGo: "Começar",
  kitchenTitle: "Da mesma cozinha",
  kitchenBody: (count: number) => `A casa tem mais ${count} ${count === 1 ? "cardápio" : "cardápios"}. Cada um fecha a sua sacola.`,
} as const;
