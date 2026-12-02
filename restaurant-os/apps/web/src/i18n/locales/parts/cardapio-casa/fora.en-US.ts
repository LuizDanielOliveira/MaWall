// Ramo FORA do Cardapio "Prato": o rotulo e o caminho escrito de cada atalho
// para outra tela (`features/cardapio/casa/casa-fora.ts`; conceito 4.10 e as
// linhas de onda "fora" da conceito 8). O caminho diz onde a coisa mora,
// porque o atalho so chega a secao. Espalhado em `cardapio.casa.fora` por
// `../en-US.cardapio.ts`.
export default {
  horario: {
    rotulo: "Hours, store pause, minimum order and delivery fee",
    caminho: "Settings › Public store › Orders and delivery",
  },
  destaques: {
    rotulo: "Banners, stories, add-on suggestions, “New” badge and featured category",
    caminho: "Public store › Menu in the store",
  },
  jeitoDeMostrar: {
    rotulo: "How the product opens in the store (page or panel)",
    caminho: "Public store › Menu in the store › Display style",
  },
  cupons: {
    rotulo: "Coupons",
    caminho: "Public store › Customers and promotions › Coupons",
  },
  clube: {
    rotulo: "Loyalty club reward",
    caminho: "Public store › Customers and promotions › Loyalty club",
  },
  separarMarca: {
    rotulo: "Give a brand its own menu",
    caminho: "Public store › Appearance › Brands",
  },
  estoque: {
    rotulo: "Supplies and inventory",
    caminho: "Inventory",
  },
  cardapioEstoque: {
    rotulo: "Menu × stock (no backing, at risk, no recipe)",
    caminho: "Inventory › Menu × stock",
  },
  esgotarPorInsumo: {
    rotulo: "Sell out on its own when a supply runs out",
    caminho: "Settings › Inventory",
  },
  notaFiscal: {
    rotulo: "Tax codes by category and the accountant's file",
    caminho: "Settings › Tax receipt",
  },
  vinculoIfood: {
    rotulo: "iFood link and POS code",
    caminho: "Integrations › iFood",
  },
  itensRetidos: {
    rotulo: "Items held by iFood",
    caminho: "Integrations › iFood",
  },
  divergencias: {
    rotulo: "Differences with iFood",
    caminho: "Integrations › iFood › Activity",
  },
  divulgar: {
    rotulo: "Promote a product",
    caminho: "Marketing",
  },
  destaqueDaCategoria: {
    rotulo: "Change it in the Public store ↗",
    caminho: "Settings › Public store › Menu in the store › Highlights",
  },
  pecaTambem: {
    rotulo: "Add-on suggestions and the “New” badge live in the Public store ↗",
    caminho: "Settings › Public store › Menu in the store › Highlights",
  },
  verNaLoja: {
    rotulo: "See it in the Public store ↗",
    caminho: "Settings › Public store › Menu in the store",
  },
  verSeChegou: {
    rotulo: "See if it arrived ↗",
    caminho: "Integrations › iFood › Activity",
  },
  fiscalDaCategoria: {
    rotulo: "Tax codes for this category ↗",
    caminho: "Settings › Tax receipt",
  },
  conectarCanal: {
    rotulo: "Connect in Integrations ↗",
    caminho: "Integrations",
  },
} as const;
