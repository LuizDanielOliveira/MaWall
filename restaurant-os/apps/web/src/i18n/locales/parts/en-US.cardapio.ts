/*
 * "cardapio" part of the en-US catalog: the new Menu (11/19/2026). Outside
 * the core and outside `LOCALE_PARTS`, like the New Order: the text arrives
 * with the screen chunk (`features/cardapio/cardapio-locale.ts`).
 * The new house (Prato) keeps one file per branch in `cardapio-casa/`, each
 * with its own owner: the shell spreads into `cardapio.casa` and each branch
 * lands in `cardapio.casa.<branch>` (no shell key is named like a branch).
 * Only this file and the pt-BR one put them together.
 */
import espelhoEnUS from "./cardapio-casa/espelho.en-US";
import cascaEnUS from "./cardapio-casa/casca.en-US";
import completudeEnUS from "./cardapio-casa/completude.en-US";
import foraEnUS from "./cardapio-casa/fora.en-US";
import comumEnUS from "./cardapio-casa/comum.en-US";
import trilhoEnUS from "./cardapio-casa/trilho.en-US";
import colunaEnUS from "./cardapio-casa/coluna.en-US";
import inicioEnUS from "./cardapio-casa/inicio.en-US";
import buscaEnUS from "./cardapio-casa/busca.en-US";
import produtosEnUS from "./cardapio-casa/produtos.en-US";
import produtoEnUS from "./cardapio-casa/produto.en-US";
import saboresEnUS from "./cardapio-casa/sabores.en-US";
import complementosEnUS from "./cardapio-casa/complementos.en-US";
import categoriasEnUS from "./cardapio-casa/categorias.en-US";
import producaoEnUS from "./cardapio-casa/producao.en-US";
import canaisEnUS from "./cardapio-casa/canais.en-US";
import custoEnUS from "./cardapio-casa/custo.en-US";
import trazerEnUS from "./cardapio-casa/trazer.en-US";

const enUSCardapio = {
  cardapio: {
    pagina: {
      rule: {
        optional_one: "The customer can pick {{max}}, if they want",
        optional_other: "The customer can pick up to {{max}}, if they want",
        exact: "The customer must pick {{min}}",
        range: "The customer must pick {{min}} to {{max}}",
      },
      history: {
        productCreated: "Created the product {{name}}",
        productCopied: "Made a copy of {{name}}",
        productUp: "{{name}} moved up",
        productDown: "{{name}} moved down",
        categoryCreated: "Created the category {{name}}",
        flavorCreated: "Created the flavor {{name}}",
      },
    },
    undoRefused: "Could not undo: {{name}} changed afterwards. Check it and change it again.",
    undoFailed: "Could not undo. Try again.",
    undoPartial: "Undid almost everything. Missing: {{names}}. Try again.",
    undoHalves: "Did not turn half-and-half back on for {{name}}: the halves group is not ready.",
    price: {
      empty: "Type the amount. E.g. 7.50",
      format: "That amount is not clear. Use numbers only, like 7.50",
      negative: "The amount cannot be negative.",
      fraction: "Use only two digits after the decimal point. E.g. 7.50",
      range: "That amount is too high. Check it and type again.",
    },
    errors: {
      generic: "Could not save. Try again.",
      short: {
        storage: "Photos are off in this setup",
        permission: "No permission to change",
        changed: "Changed meanwhile: try again",
        size: "Photo is too large",
        type: "Use JPG, PNG or WebP",
        other: "Not saved. Try again",
      },
    },
    history: {
      paused: "Paused {{name}}",
      resumed: "{{name}} is selling again",
      price: "Price of {{name}}: {{from}} to {{to}}",
      offMenu: "Took {{name}} off the menu",
      backOnMenu: "Put {{name}} back on the menu",
      description: "Description of {{name}}",
      image: "Photo of {{name}}",
      halvesOn: "Turned on half-and-half for {{name}}",
      halvesOff: "Turned off half-and-half for {{name}}",
      optionCreated: "Created option {{name}} in {{group}}",
      bulk: {
        pause_one: "Paused {{count}} product",
        pause_other: "Paused {{count}} products",
        resume_one: "{{count}} product is selling again",
        resume_other: "{{count}} products are selling again",
        deactivate_one: "Took {{count}} product off the menu",
        deactivate_other: "Took {{count}} products off the menu",
        price_one: "Adjusted the price of {{count}} product",
        price_other: "Adjusted the price of {{count}} products",
        category_one: "Moved {{count}} product to {{target}}",
        category_other: "Moved {{count}} products to {{target}}",
        station_one: "Sent {{count}} product to {{target}}",
        station_other: "Sent {{count}} products to {{target}}",
        restore_one: "Put {{count}} product back on the menu",
        restore_other: "Put {{count}} products back on the menu",
        prep_one: "Changed the time of {{count}} product to {{target}} min",
        prep_other: "Changed the time of {{count}} products to {{target}} min",
      },
    },
    reason: {
      categoryOff: "Not selling: category {{name}} is off",
      stationOff: "Not selling: station {{name}} is off",
      noStation: "Not selling: the branch has no station on",
      groupEmpty: "Not selling: {{name}} has no option on",
    },
    bulk: {
      nothing: "Nothing to change: they were all like this already.",
      done: {
        pause_one: "{{count}} paused.",
        pause_other: "{{count}} paused.",
        resume_one: "{{count}} is selling again.",
        resume_other: "{{count}} are selling again.",
        deactivate_one: "{{count}} left the menu.",
        deactivate_other: "{{count}} left the menu.",
        price_one: "{{count}} price adjusted.",
        price_other: "{{count}} prices adjusted.",
        category_one: "{{count}} moved to {{target}}.",
        category_other: "{{count}} moved to {{target}}.",
        station_one: "{{count}} goes to {{target}}.",
        station_other: "{{count}} go to {{target}}.",
        restore_one: "Put {{count}} back, paused. Turn on sales once you have checked it.",
        restore_other: "Put {{count}} back, paused. Turn on sales once you have checked them.",
        prep_one: "{{count}} now takes {{target}} min.",
        prep_other: "{{count}} now take {{target}} min.",
      },
      prepRange: "The time goes from 1 to 240 minutes.",
      skippedResume_one: "{{names}} is off the menu and was left out: use “Put back” on its row.",
      skippedResume_other: "{{names}} are off the menu and were left out: use “Put back” on their rows.",
      skippedOff_one: "{{names}} is already off the menu.",
      skippedOff_other: "{{names}} are already off the menu.",
      failed_one: "Did not save {{names}}: {{reason}}",
      failed_other: "Did not save {{names}}: {{reason}}",
    },
    reajuste: {
      zeroed_one: "This would set {{names}} to zero: make the change smaller.",
      zeroed_other: "This would set {{count}} prices to zero: {{names}}. Make the change smaller.",
    },
    editor: {
      errors: {
        name: "The name needs at least 2 letters.",
        prepTime: "The preparation time is missing, in minutes (1 or more).",
        category: "Inside a brand, pick the category: without it the product does not show in the store.",
        video: "The video link must start with https and end in .mp4 or .webm.",
        gallery: {
          invalid: "One of the photos has a link that does not work (it must start with https).",
          duplicate: "The same photo appears twice.",
          limit: "Up to 8 photos.",
        },
        price: "The price has a value that cannot be read: fix it before saving.",
        cost: "The cost has a value that cannot be read: fix it before saving.",
      },
    },
    espelho: espelhoEnUS,
    casa: {
      ...cascaEnUS,
      completude: completudeEnUS,
      fora: foraEnUS,
      comum: comumEnUS,
      trilho: trilhoEnUS,
      coluna: colunaEnUS,
      inicio: inicioEnUS,
      busca: buscaEnUS,
      produtos: produtosEnUS,
      produto: produtoEnUS,
      sabores: saboresEnUS,
      complementos: complementosEnUS,
      categorias: categoriasEnUS,
      producao: producaoEnUS,
      canais: canaisEnUS,
      custo: custoEnUS,
      trazer: trazerEnUS,
    },
  },
} as const;

export default enUSCardapio;
