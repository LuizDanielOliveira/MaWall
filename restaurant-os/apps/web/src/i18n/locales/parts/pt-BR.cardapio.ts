/*
 * Parte "cardapio" do catálogo pt-BR: o Cardápio novo (19/11/2026). Fora do
 * núcleo e fora de `LOCALE_PARTS`, como o Novo Pedido: o texto chega junto
 * com o pedaço da tela (`features/cardapio/cardapio-locale.ts`). A faixa
 * "Experimentar" mora na parte "menu", que chega com a tela de antes.
 */
const ptBRCardapio = {
  cardapio: {
    title: "Cardápio",
    navLabel: "Partes do cardápio",
    backToOld: "Voltar ao Cardápio de antes",
    sum: {
      selling_one: "{{count}} vendendo agora",
      selling_other: "{{count}} vendendo agora",
      off_one: "{{count}} fora de venda",
      off_other: "{{count}} fora de venda",
    },
    store: {
      label: "Loja",
      all: "Todas as lojas",
      main: "Loja principal",
    },
    place: {
      hoje: "Hoje",
      produtos: "Produtos",
      categorias: "Categorias",
      complementos: "Complementos",
      pizza: "Pizza meio a meio",
      producao: "Produção",
    },
    soon: {
      hoje_one: "{{count}} produto pede atenção agora: fora de venda ou faltando preço, descrição ou foto.",
      hoje_other: "{{count}} produtos pedem atenção agora: fora de venda ou faltando preço, descrição ou foto.",
      categorias_one: "{{count}} categoria nesta loja.",
      categorias_other: "{{count}} categorias nesta loja.",
      complementos_one: "{{count}} grupo de complementos nesta loja.",
      complementos_other: "{{count}} grupos de complementos nesta loja.",
      pizza_one: "{{count}} sabor que dá o preço da pizza nesta loja.",
      pizza_other: "{{count}} sabores que dão o preço da pizza nesta loja.",
      producao_one: "{{count}} estação de preparo na filial.",
      producao_other: "{{count}} estações de preparo na filial.",
      body: "Este lugar chega numa próxima etapa do Cardápio novo. Enquanto isso, faça isso no Cardápio de antes.",
      useOld: "Abrir o Cardápio de antes",
    },
    produtos: {
      title: "Produtos",
      lead: "Todos os produtos, por categoria, na ordem que o cliente vê.",
      searchPlaceholder: "Buscar produto pelo nome",
      searchLabel: "Buscar produto",
      empty: "Nenhum produto aqui.",
      showAll: "Mostrar todos",
      noCategory: "Sem categoria",
      categoryOff: "Categoria desligada",
      count_one: "{{count}} produto",
      count_other: "{{count}} produtos",
    },
    row: {
      noPhoto: "Sem foto",
      flavors_one: "{{count}} sabor",
      flavors_other: "{{count}} sabores",
      halves: "meio a meio",
      stationDefault: "{{name}} (padrão)",
      noStation: "Sem estação",
      missing: "Falta {{list}}",
      from: "a partir de",
      noPrice: "Sem preço",
    },
    missing: {
      price: "preço",
      description: "descrição",
      photo: "foto",
    },
    state: {
      selling: "Vendendo",
      paused: "Pausado",
      offMenu: "Fora do cardápio",
      backWhenOn: "Volta quando você ligar",
    },
    reason: {
      categoryOff: "Não vende: a categoria {{name}} está desligada",
      stationOff: "Não vende: a estação {{name}} está desligada",
      noStation: "Não vende: a filial não tem estação ligada",
      groupEmpty: "Não vende: {{name}} está sem opção ligada",
    },
  },
} as const;

export default ptBRCardapio;
