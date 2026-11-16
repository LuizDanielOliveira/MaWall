/*
 * Parte "sell" do catalogo pt-BR: o texto da tela Vender (venda rapida, sem
 * mesa) e do fechamento da venda.
 *
 * Fora do nucleo e fora de `LOCALE_PARTS` (16/11/2026): so
 * `components/sell/` le estas chaves, e a tela so existe atras da fronteira
 * lazy da secao `sell`. O texto viaja DENTRO do chunk da secao
 * (`components/sell/sell-locale.ts`, import estatico dos dois idiomas), como o
 * da Tela de Tudo: quando a secao chega, o texto ja chegou com ela.
 *
 * POR QUE SAIU DO NUCLEO: o nucleo desce em TODA rota do painel, e Entregas e
 * Configuracoes estavam a menos de 50 B do teto de 400 KiB de script por rota
 * (`scripts/check-web-bundle-budget.mjs`).
 */
const ptBRSell = {
  sell: {
    searchPlaceholder: "Buscar produto",
    loading: "Carregando produtos…",
    noProducts: "Nenhum produto disponível no cardápio.",
    cartAria: "Itens da venda",
    customerOptional: "Cliente (opcional)",
    customerPlaceholder: "Nome de quem está comprando",
    itemCount_one: "{{count}} item",
    itemCount_other: "{{count}} itens",
    register: "Registrar venda",
    registering: "Registrando…",
    registered: "Venda {{code}} registrada",
    failed: "Não foi possível registrar a venda.",
    increase: "Adicionar mais um de {{name}}",
    decrease: "Remover um de {{name}}",
    remove: "Remover {{name}}",
    unavailableCart:
      "{{name}} está indisponível. Remova o item ou escolha outro produto.",
    needsChoice: "Escolher",
    cart: "Sacola",
    cartEmpty: "Toque num produto para começar a venda.",
    allCategories: "Todos",
    uncategorized: "Sem categoria",
    categoriesAria: "Categorias",
    clearCart: "Limpar sacola",
    noProductsInCategory: "Nenhum produto nesta categoria.",
    total: "Total",
    each: "{{price}} cada",
    finish: {
      loadingFiscal: "Preparando os documentos da venda…",
      closedHint:
        "Conta fechada. Entregue os comprovantes ao cliente antes da próxima venda.",
      beforeNextSale:
        "Finalize a venda anterior acima para registrar esta nova sacola.",
    },
    receive: {
      aria: "Receber a venda",
      title: "Venda {{code}}",
      remaining: "Falta receber {{amount}}",
      settled: "Recebida",
      doneHint: "Pagamento registrado. Confira o CPF na nota e finalize a venda abaixo.",
      noPermission:
        "A venda foi registrada e a conta está aberta. Receber exige a permissão de registrar pagamento — o dinheiro pode ser recebido na Conta ou no Caixa.",
      owedChip: "Venda {{code}} · falta {{amount}}",
      noBill: "Esta venda não trouxe a conta; receba pela Conta ou pelo Caixa.",
      failed: "Não foi possível registrar o recebimento.",
      wallet: {
        title: "Não há caixa aberto",
        body: "Diga por que está recebendo assim mesmo: o valor fica na carteira da filial até a gerência conciliar.",
        reasonLabel: "Motivo",
        reasonPlaceholder: "Ex.: caixa ainda não aberto no turno",
        cancel: "Cancelar",
        confirm: "Guardar na carteira",
      },
    },
  },
};

export default ptBRSell;
export type SellResource = typeof ptBRSell;
