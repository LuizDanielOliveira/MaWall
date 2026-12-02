// Ramo da BUSCA DO TRILHO do Cardapio "Prato" (conceito 4.10): os grupos de
// resultado, o "onde esta" de cada linha, os dois lugares que os sinonimos
// chamam, os campos de "No produto" com a frase do "Escolha o produto" e as
// frases da busca. O titulo, o exemplo do campo, "Fechar", "Em outras telas"
// e o vazio moram no ramo da casca (cardapio.casa.*). Espalhado em
// `cardapio.casa.busca` por `../pt-BR.cardapio.ts`. Dono: P9. As mesmas
// chaves moram em `busca.en-US.ts`.
export default {
  grupo: {
    partes: "Partes do cardápio",
    produtos: "Produtos",
    sabores: "Sabores",
    complementos: "Complementos",
    categorias: "Categorias",
    pracas: "Praças",
    noProduto: "No produto",
  },
  // O "onde esta" de cada linha (12/600 embaixo do nome).
  onde: {
    pausado: "pausado · {{categoria}}",
    semCategoria: "sem categoria",
    pausadoSemCategoria: "pausado · sem categoria",
    fora: "fora do cardápio",
    sabor_one: "sabor em {{count}} lista",
    sabor_other: "sabor em {{count}} listas",
    grupo_one: "grupo em {{count}} produto",
    grupo_other: "grupo em {{count}} produtos",
    grupoSemProduto: "grupo sem produto",
    opcao: "opção em {{grupo}}",
    opcaoEmGrupos_one: "opção em {{count}} grupo",
    opcaoEmGrupos_other: "opção em {{count}} grupos",
    categoria_one: "categoria com {{count}} produto",
    categoria_other: "categoria com {{count}} produtos",
    categoriaVazia: "categoria sem produtos",
    categoriaDesligada: "categoria desligada",
    praca_one: "praça com {{count}} produto",
    praca_other: "praça com {{count}} produtos",
    pracaVazia: "praça sem produtos",
    pracaDesligada: "praça desligada",
  },
  // Os lugares que os sinonimos chamam: "esgotar" e "foto" (conceito 4.10).
  lugar: {
    acabou: {
      rotulo: "O que acabou?",
      onde: "Início",
    },
    fotos: {
      rotulo: "Fotos dos produtos",
      onde: "Produtos › Fotos",
    },
  },
  // Onde cada campo de "No produto" mora: uma frase por parte do produto.
  ondeNoProduto: {
    nome: "em cada produto › Nome e preço",
    preparo: "em cada produto › Preparo",
    canais: "em cada produto › Canais",
    custo: "em cada produto › Custo e nota fiscal",
    foto: "em cada produto › Foto",
  },
  // "No produto": os campos que moram dentro do produto e a frase do
  // "Escolha o produto" (sem produto aberto).
  campo: {
    ficha: {
      rotulo: "Ficha técnica",
      escolha: "Escolha o produto. A ficha técnica fica em Custo e nota fiscal.",
    },
    codigos: {
      rotulo: "Códigos fiscais (NCM, CFOP, CSOSN)",
      escolha: "Escolha o produto. Os códigos fiscais ficam em Custo e nota fiscal.",
    },
    custo: {
      rotulo: "Custo e margem",
      escolha: "Escolha o produto. O custo e a margem ficam em Custo e nota fiscal.",
    },
    codigo: {
      rotulo: "Código (SKU)",
      escolha: "Escolha o produto. O código fica em Custo e nota fiscal.",
    },
    precoIfood: {
      rotulo: "Preço só no iFood",
      escolha: "Escolha o produto. O preço só no iFood fica em Canais.",
    },
    nomeCanais: {
      rotulo: "Nome no iFood e na 99Food",
      escolha: "Escolha o produto. O nome no iFood e na 99Food fica em Canais.",
    },
    tempo: {
      rotulo: "Tempo de preparo",
      escolha: "Escolha o produto. O tempo de preparo fica em Preparo.",
    },
    praca: {
      rotulo: "Quem prepara",
      escolha: "Escolha o produto. Quem prepara fica em Preparo.",
    },
    tipo: {
      rotulo: "Tipo (Simples, Combo, Serviço)",
      escolha: "Escolha o produto. O tipo fica em Preparo.",
    },
    etiquetas: {
      rotulo: "Etiquetas",
      escolha: "Escolha o produto. As etiquetas ficam em Nome e preço.",
    },
    precoAntes: {
      rotulo: "Preço de antes",
      escolha: "Escolha o produto. O preço de antes fica em Nome e preço.",
    },
    galeria: {
      rotulo: "Galeria e vídeo",
      escolha: "Escolha o produto. A galeria e o vídeo ficam ao lado da foto.",
    },
  },
  voltarABusca: "‹ Voltar à busca",
  // So para o leitor de tela, a cada termo.
  resultados_one: "{{count}} resultado",
  resultados_other: "{{count}} resultados",
  // A serie do "Proximo" do produto aberto pela busca.
  serie: "com “{{termo}}”",
} as const;
