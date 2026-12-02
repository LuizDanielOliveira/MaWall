/*
 * Parte "cardapio" do catálogo pt-BR: o Cardápio novo (19/11/2026). Fora do
 * núcleo e fora de `LOCALE_PARTS`, como o Novo Pedido: o texto chega junto
 * com o pedaço da tela (`features/cardapio/cardapio-locale.ts`). A faixa
 * "Experimentar" mora na parte "menu", que chega com a tela de antes.
 * A casa nova (Prato) tem um arquivo por ramo em `cardapio-casa/`, cada um do
 * seu dono; aqui a casca se espalha em `cardapio.casa` e cada ramo entra em
 * `cardapio.casa.<ramo>` (nenhuma chave da casca tem nome de ramo). So este
 * arquivo e o en-US os juntam.
 */
import espelhoPtBR from "./cardapio-casa/espelho.pt-BR";
import cascaPtBR from "./cardapio-casa/casca.pt-BR";
import completudePtBR from "./cardapio-casa/completude.pt-BR";
import foraPtBR from "./cardapio-casa/fora.pt-BR";
import comumPtBR from "./cardapio-casa/comum.pt-BR";
import trilhoPtBR from "./cardapio-casa/trilho.pt-BR";
import colunaPtBR from "./cardapio-casa/coluna.pt-BR";
import inicioPtBR from "./cardapio-casa/inicio.pt-BR";
import buscaPtBR from "./cardapio-casa/busca.pt-BR";
import produtosPtBR from "./cardapio-casa/produtos.pt-BR";
import produtoPtBR from "./cardapio-casa/produto.pt-BR";
import saboresPtBR from "./cardapio-casa/sabores.pt-BR";
import complementosPtBR from "./cardapio-casa/complementos.pt-BR";
import categoriasPtBR from "./cardapio-casa/categorias.pt-BR";
import producaoPtBR from "./cardapio-casa/producao.pt-BR";
import canaisPtBR from "./cardapio-casa/canais.pt-BR";
import custoPtBR from "./cardapio-casa/custo.pt-BR";
import trazerPtBR from "./cardapio-casa/trazer.pt-BR";

const ptBRCardapio = {
  cardapio: {
    pagina: {
      rule: {
        optional_one: "O cliente pode escolher {{max}}, se quiser",
        optional_other: "O cliente pode escolher até {{max}}, se quiser",
        exact: "O cliente precisa escolher {{min}}",
        range: "O cliente precisa escolher de {{min}} a {{max}}",
      },
      history: {
        productCreated: "Criou o produto {{name}}",
        productCopied: "Fez uma cópia de {{name}}",
        productUp: "{{name}} subiu",
        productDown: "{{name}} desceu",
        categoryCreated: "Criou a categoria {{name}}",
        flavorCreated: "Criou o sabor {{name}}",
      },
    },
    undoRefused: "Não deu para desfazer: {{name}} mudou depois. Confira e mude de novo.",
    undoFailed: "Não deu para desfazer. Tente de novo.",
    undoPartial: "Desfez quase tudo. Faltou: {{names}}. Tente de novo.",
    undoHalves: "Não religou o meio a meio de {{name}}: falta o grupo de metades pronto.",
    price: {
      empty: "Digite o valor. Ex.: 7,50",
      format: "Não entendi esse valor. Escreva só números, como 7,50",
      negative: "O valor não pode ser negativo.",
      fraction: "Use só dois números depois da vírgula. Ex.: 7,50",
      range: "Esse valor é alto demais. Confira e digite de novo.",
    },
    errors: {
      generic: "Não deu para salvar. Tente de novo.",
      short: {
        storage: "Fotos desligadas nesta instalação",
        permission: "Sem permissão para mudar",
        changed: "Mudou no meio: tente de novo",
        size: "Foto grande demais",
        type: "Use JPG, PNG ou WebP",
        other: "Não salvou. Tente de novo",
      },
    },
    history: {
      paused: "Pausou {{name}}",
      resumed: "Voltou a vender {{name}}",
      price: "Preço de {{name}}: {{from}} para {{to}}",
      offMenu: "Tirou {{name}} do cardápio",
      backOnMenu: "Pôs {{name}} de volta no cardápio",
      description: "Descrição de {{name}}",
      image: "Foto de {{name}}",
      halvesOn: "Ligou o meio a meio de {{name}}",
      halvesOff: "Desligou o meio a meio de {{name}}",
      optionCreated: "Criou a opção {{name}} em {{group}}",
      bulk: {
        pause_one: "Pausou {{count}} produto",
        pause_other: "Pausou {{count}} produtos",
        resume_one: "Voltou a vender {{count}} produto",
        resume_other: "Voltou a vender {{count}} produtos",
        deactivate_one: "Tirou {{count}} produto do cardápio",
        deactivate_other: "Tirou {{count}} produtos do cardápio",
        price_one: "Reajustou o preço de {{count}} produto",
        price_other: "Reajustou o preço de {{count}} produtos",
        category_one: "Mudou {{count}} produto para {{target}}",
        category_other: "Mudou {{count}} produtos para {{target}}",
        station_one: "Mandou {{count}} produto para {{target}}",
        station_other: "Mandou {{count}} produtos para {{target}}",
        restore_one: "Pôs {{count}} produto de volta no cardápio",
        restore_other: "Pôs {{count}} produtos de volta no cardápio",
        prep_one: "Mudou o tempo de {{count}} produto para {{target}} min",
        prep_other: "Mudou o tempo de {{count}} produtos para {{target}} min",
      },
    },
    reason: {
      categoryOff: "Não vende: a categoria {{name}} está desligada",
      stationOff: "Não vende: a estação {{name}} está desligada",
      noStation: "Não vende: a filial não tem estação ligada",
      groupEmpty: "Não vende: {{name}} está sem opção ligada",
    },
    bulk: {
      nothing: "Nada para mudar: todos já estavam assim.",
      done: {
        pause_one: "{{count}} pausado.",
        pause_other: "{{count}} pausados.",
        resume_one: "{{count}} voltou a vender.",
        resume_other: "{{count}} voltaram a vender.",
        deactivate_one: "{{count}} saiu do cardápio.",
        deactivate_other: "{{count}} saíram do cardápio.",
        price_one: "{{count}} preço reajustado.",
        price_other: "{{count}} preços reajustados.",
        category_one: "{{count}} foi para {{target}}.",
        category_other: "{{count}} foram para {{target}}.",
        station_one: "{{count}} vai para {{target}}.",
        station_other: "{{count}} vão para {{target}}.",
        restore_one: "Pôs {{count}} de volta, pausado. Ligue a venda quando conferir.",
        restore_other: "Pôs {{count}} de volta, pausados. Ligue a venda quando conferir.",
        prep_one: "{{count}} ficou com {{target}} min.",
        prep_other: "{{count}} ficaram com {{target}} min.",
      },
      prepRange: "O tempo vai de 1 a 240 minutos.",
      skippedResume_one: "{{names}} está fora do cardápio e ficou de fora: use “Pôr de volta” na linha.",
      skippedResume_other: "{{names}} estão fora do cardápio e ficaram de fora: use “Pôr de volta” na linha.",
      skippedOff_one: "{{names}} já está fora do cardápio.",
      skippedOff_other: "{{names}} já estão fora do cardápio.",
      failed_one: "Não salvou {{names}}: {{reason}}",
      failed_other: "Não salvou {{names}}: {{reason}}",
    },
    reajuste: {
      zeroed_one: "Zeraria o preço de {{names}}: diminua o reajuste.",
      zeroed_other: "Zeraria o preço de {{count}}: {{names}}. Diminua o reajuste.",
    },
    editor: {
      errors: {
        name: "O nome precisa de pelo menos 2 letras.",
        prepTime: "Falta o tempo de preparo, em minutos (1 ou mais).",
        category: "Dentro de uma marca, escolha a categoria: sem ela o produto não aparece na loja.",
        video: "O link do vídeo precisa começar com https e terminar em .mp4 ou .webm.",
        gallery: {
          invalid: "Uma das fotos tem um link que não serve (precisa começar com https).",
          duplicate: "A mesma foto aparece duas vezes.",
          limit: "São no máximo 8 fotos.",
        },
        price: "O preço tem um valor que não se lê: corrija antes de salvar.",
        cost: "O custo tem um valor que não se lê: corrija antes de salvar.",
      },
    },
    espelho: espelhoPtBR,
    casa: {
      ...cascaPtBR,
      completude: completudePtBR,
      fora: foraPtBR,
      comum: comumPtBR,
      trilho: trilhoPtBR,
      coluna: colunaPtBR,
      inicio: inicioPtBR,
      busca: buscaPtBR,
      produtos: produtosPtBR,
      produto: produtoPtBR,
      sabores: saboresPtBR,
      complementos: complementosPtBR,
      categorias: categoriasPtBR,
      producao: producaoPtBR,
      canais: canaisPtBR,
      custo: custoPtBR,
      trazer: trazerPtBR,
    },
  },
} as const;

export default ptBRCardapio;
