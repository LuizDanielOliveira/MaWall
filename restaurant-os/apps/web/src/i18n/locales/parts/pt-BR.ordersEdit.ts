/*
 * Parte "ordersEdit" do catalogo pt-BR: o modal de EDITAR o pedido ja feito e
 * a forma de pagamento mostrada no detalhe do pedido (06/11/2026). Fora do nucleo
 * e fora de `LOCALE_PARTS`, como a nota fiscal: o texto chega com o proprio
 * chunk sob demanda (`components/orders/order-edit-locale.ts`). No nucleo fica
 * so o rotulo do botao "Editar pedido".
 */
const ptBROrdersEdit = {
  orders: {
    edit: {
      closeAria: "Fechar a edição do pedido",
      menuSearchAria: "Buscar no cardápio",
      loadingMenu: "Carregando cardápio…",
      removeProduct: "Remover {{name}}",
      addProduct: "Adicionar {{name}}",
      choose: "Escolher",
      dropLine: "Remover a linha de {{name}}",
      kicker: "Pedido já feito",
      title: "Editar {{code}}",
      reviewTitle: "Revisar {{code}}",
      dialogDescription:
        "Mude os itens do pedido. Antes de confirmar você vê o papel que sai em cada praça.",
      cartTitle: "Itens do pedido",
      emptyCart: "Sem itens. Para desistir do pedido, use Cancelar pedido.",
      emptyHint: "Pedido sem itens: use Cancelar pedido no detalhe.",
      menuSearchPlaceholder: "Buscar no cardápio para acrescentar",
      add: "Pôr",
      review: "Revisar alteração",
      backToCart: "Voltar aos itens",
      totalBefore: "Total do pedido",
      papersAria: "Papéis que saem na cozinha e no bar",
      papersTitle: "O que sai na impressora",
      noPapers: "Nenhum papel de cozinha muda",
      counterTitle: "Balcão (sem praça)",
      reason: "Motivo (opcional)",
      reasonPlaceholder: "Ex.: cliente trocou o sabor",
      confirm: "Confirmar alteração",
      confirming: "Alterando…",
      previewError: "Não foi possível revisar a alteração.",
      confirmError: "Não foi possível alterar o pedido.",
      paper: {
        ADDITION: "Acréscimo",
        REPLACEMENT: "Pedido alterado",
        REMOVAL: "Retirar",
        CANCELLATION: "Cancelado",
      },
      paperHint: {
        ADDITION: "Sai só o que entrou. O resto segue na comanda anterior.",
        REPLACEMENT:
          "Nada estava pronto: sai uma comanda nova que substitui a anterior.",
        REMOVAL:
          "Já tem prato pronto: sai um aviso para NÃO fazer estes itens.",
        CANCELLATION:
          "A praça fica sem itens: sai o aviso de comanda cancelada.",
      },
    },
    // Forma de pagamento do pedido feito no painel (07/11/2026): sai na
    // comanda, na via do entregador e no detalhe do pedido.
    payment: {
      title: "Pagamento",
      agreed: "Combinado ao criar",
      receivedLine: "Recebido: {{list}}",
      receivedPart: "{{method}} {{amount}}",
      received: {
        CASH: "Dinheiro",
        CREDIT_MACHINE: "Crédito",
        DEBIT_MACHINE: "Débito",
        PIX_EXTERNAL: "Pix",
        PIX_ONLINE: "Pix online",
        CARD_ONLINE: "Cartão online",
        CARD_TERMINAL_CREDIT: "Crédito",
        CARD_TERMINAL_DEBIT: "Débito",
        CHANNEL_PREPAID: "Pago no canal",
        VOUCHER: "Vale",
        COURTESY: "Cortesia",
        PENDING: "A confirmar",
      },
      method: {
        CASH_ON_DELIVERY: "Dinheiro",
        CARD_ON_DELIVERY: "Cartão",
        PIX_ON_DELIVERY: "Pix",
        VOUCHER_ON_DELIVERY: "Vale",
      },
      summary: "{{method}}",
      summaryChange: "{{method}} · troco para {{tendered}}",
      summaryExact: "{{method}} · sem troco",
    },
  },
} as const;

export default ptBROrdersEdit;
