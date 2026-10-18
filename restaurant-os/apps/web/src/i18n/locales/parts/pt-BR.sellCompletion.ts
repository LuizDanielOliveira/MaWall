export default {
  sell: {
    finish: {
      saveRecipient:
        "Salve o CPF/CNPJ acima ou limpe o campo antes de finalizar.",
      loadingPrintSettings: "Conferindo a configuração de impressão da filial…",
      printSettingsUnavailable:
        "Não foi possível confirmar a configuração de impressão. Confira em Configurações → Impressão; os documentos continuam disponíveis em Contas.",
      aria: "Finalizar venda e entregar comprovantes",
      loadingFiscal: "Preparando os documentos da venda…",
      pending: "Pagamento recebido · falta finalizar",
      closed: "Venda finalizada",
      hint: "Quando o atendimento estiver concluído, confira o CPF na nota e finalize. Isso fecha a conta e solicita a NFC-e, se o fiscal estiver ativado. Não cobra o cliente novamente.",
      closedHint:
        "Conta fechada. Entregue os comprovantes ao cliente antes da próxima venda.",
      action: "Finalizar venda",
      finishing: "Conferindo a conclusão…",
      retry: "Tentar finalizar novamente",
      checkStatus: "Consultar situação da conta",
      failed:
        "O pagamento está registrado, mas não foi possível finalizar. Tente concluir novamente, sem registrar outro pagamento.",
      unknown:
        "Não foi possível confirmar o fechamento. Consulte a situação da conta antes de continuar; não registre o pagamento de novo.",
      noPermission:
        "O pagamento está registrado. Peça a alguém com permissão de fechar contas para finalizar em Contas.",
      print: "Imprimir comprovante detalhado",
      reprint: "Reimprimir comprovante detalhado",
      receiptHint:
        "Itens, valores e pagamentos da venda. Não é documento fiscal. A NFC-e aparece no quadro acima quando autorizada. Para uma via do restaurante, imprima novamente.",
      paperPending:
        "A saída do papel não foi confirmada. Use Imprimir comprovante detalhado para tentar novamente.",
      printDisabled:
        "O comprovante comum está desativado em Configurações → Impressão → Conta do cliente. A NFC-e continua disponível no quadro fiscal.",
      printPermission:
        "A conta está fechada. Peça a alguém com permissão de imprimir contas para entregar os comprovantes.",
      paymentReceipts: "Recibos de cada pagamento",
      paymentHint:
        "Registros internos de recebimento. Não substituem o comprovante da maquininha nem a nota fiscal.",
      paymentReceipt: "Recibo de {{amount}}",
      beforeNextSale:
        "Finalize a venda anterior acima para registrar esta nova sacola.",
    },
  },
};
