// Ramo da BUSCA DO TRILHO do Cardapio "Prato" (conceito 4.10): os grupos de
// resultado, o "onde esta" de cada linha, os dois lugares que os sinonimos
// chamam, os campos de "No produto" com a frase do "Escolha o produto" e as
// frases da busca. O titulo, o exemplo do campo, "Fechar", "Em outras telas"
// e o vazio moram no ramo da casca (cardapio.casa.*). Espalhado em
// `cardapio.casa.busca` por `../en-US.cardapio.ts`. Dono: P9. As mesmas
// chaves moram em `busca.pt-BR.ts`.
export default {
  grupo: {
    partes: "Menu parts",
    produtos: "Products",
    sabores: "Flavors",
    complementos: "Add-ons",
    categorias: "Categories",
    pracas: "Stations",
    noProduto: "In the product",
  },
  // O "onde esta" de cada linha (12/600 embaixo do nome).
  onde: {
    pausado: "paused · {{categoria}}",
    semCategoria: "no category",
    pausadoSemCategoria: "paused · no category",
    fora: "off the menu",
    sabor_one: "flavor in {{count}} list",
    sabor_other: "flavor in {{count}} lists",
    grupo_one: "group in {{count}} product",
    grupo_other: "group in {{count}} products",
    grupoSemProduto: "group with no product",
    opcao: "option in {{grupo}}",
    opcaoEmGrupos_one: "option in {{count}} group",
    opcaoEmGrupos_other: "option in {{count}} groups",
    categoria_one: "category with {{count}} product",
    categoria_other: "category with {{count}} products",
    categoriaVazia: "category with no products",
    categoriaDesligada: "category turned off",
    praca_one: "station with {{count}} product",
    praca_other: "station with {{count}} products",
    pracaVazia: "station with no products",
    pracaDesligada: "station turned off",
  },
  // Os lugares que os sinonimos chamam: "esgotar" e "foto" (conceito 4.10).
  lugar: {
    acabou: {
      rotulo: "What ran out?",
      onde: "Home",
    },
    fotos: {
      rotulo: "Product photos",
      onde: "Products › Photos",
    },
  },
  // Onde cada campo de "No produto" mora: uma frase por parte do produto.
  ondeNoProduto: {
    nome: "in each product › Name and price",
    preparo: "in each product › Preparation",
    canais: "in each product › Channels",
    custo: "in each product › Cost and tax invoice",
    foto: "in each product › Photo",
  },
  // "No produto": os campos que moram dentro do produto e a frase do
  // "Escolha o produto" (sem produto aberto).
  campo: {
    ficha: {
      rotulo: "Recipe",
      escolha: "Pick the product. The recipe is in Cost and tax invoice.",
    },
    codigos: {
      rotulo: "Tax codes (NCM, CFOP, CSOSN)",
      escolha: "Pick the product. The tax codes are in Cost and tax invoice.",
    },
    custo: {
      rotulo: "Cost and margin",
      escolha: "Pick the product. Cost and margin are in Cost and tax invoice.",
    },
    codigo: {
      rotulo: "Code (SKU)",
      escolha: "Pick the product. The code is in Cost and tax invoice.",
    },
    precoIfood: {
      rotulo: "Price only on iFood",
      escolha: "Pick the product. The price only on iFood is in Channels.",
    },
    nomeCanais: {
      rotulo: "Name on iFood and 99Food",
      escolha: "Pick the product. The name on iFood and 99Food is in Channels.",
    },
    tempo: {
      rotulo: "Preparation time",
      escolha: "Pick the product. The preparation time is in Preparation.",
    },
    praca: {
      rotulo: "Who makes it",
      escolha: "Pick the product. Who makes it is in Preparation.",
    },
    tipo: {
      rotulo: "Type (Simple, Combo, Service)",
      escolha: "Pick the product. The type is in Preparation.",
    },
    etiquetas: {
      rotulo: "Tags",
      escolha: "Pick the product. The tags are in Name and price.",
    },
    precoAntes: {
      rotulo: "Price before",
      escolha: "Pick the product. The price before is in Name and price.",
    },
    galeria: {
      rotulo: "Gallery and video",
      escolha: "Pick the product. The gallery and the video are next to the photo.",
    },
  },
  voltarABusca: "‹ Back to search",
  // So para o leitor de tela, a cada termo.
  resultados_one: "{{count}} result",
  resultados_other: "{{count}} results",
  // A serie do "Proximo" do produto aberto pela busca.
  serie: "with “{{termo}}”",
} as const;
