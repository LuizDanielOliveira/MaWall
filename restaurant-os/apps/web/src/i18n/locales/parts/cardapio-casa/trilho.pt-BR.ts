// Ramo do TRILHO do Cardapio "Prato" (plano 2.7; conceito 3.3): "Mudancas
// desta visita" (o botao, o painel preso a ele, cada linha e o pe) e a tecla
// do botao "Buscar no cardapio". O resto do resumo (o selo, "Cardapio de
// antes", "Buscar no cardapio") mora no ramo da casca. Espalhado em
// `cardapio.casa.trilho` por `../pt-BR.cardapio.ts`. Dono: P1. As mesmas
// chaves moram em `trilho.en-US.ts`.
export default {
  mudancas_one: "Mudanças desta visita ({{count}})",
  mudancas_other: "Mudanças desta visita ({{count}})",
  painel: "Mudanças desta visita",
  linha: "{{frase}} · {{hora}}",
  valeEnquanto: "Vale enquanto esta tela estiver aberta.",
  mostrandoUltimas_one: "Mostrando a última.",
  mostrandoUltimas_other: "Mostrando as {{count}} últimas.",
  atalhoDaBusca: "/",
} as const;
