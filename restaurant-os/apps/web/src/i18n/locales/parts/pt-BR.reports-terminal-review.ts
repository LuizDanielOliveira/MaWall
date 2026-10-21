export default {
  open: "Revisar maquininha",
  title: "Conferir o pagamento da maquininha",
  amount: "Valor da cobrança: {{amount}}",
  providerAuthority:
    "Confira o aparelho e o comprovante. O sistema consulta o provedor antes de registrar dinheiro; sua resposta não substitui essa confirmação.",
  changed:
    "O estado da cobrança mudou ou não permite esta ação. Atualize a leitura antes de continuar.",
  failed:
    "Não foi possível concluir a conferência. Atualize a leitura e tente novamente.",
  reviewSaved:
    "Conferência registrada. O painel será atualizado com o resultado confirmado pelo provedor.",
  refundQueued:
    "Devolução solicitada. Aguarde a confirmação do provedor; o dinheiro ainda não foi dado como devolvido.",
  reason: "Motivo da devolução",
  orderReference: "ID da ordem do Mercado Pago",
  orderReferenceHint:
    "A referência da ordem não foi recuperada automaticamente. Informe o ID fornecido pelo Mercado Pago ou pelo suporte da integração. O sistema conferirá a ordem, o aparelho, o pagamento e o valor antes de continuar.",
  confirmAction: "Confirmar conferência",
  actions: {
    approved_on_device: "O aparelho mostrou aprovado",
    not_approved_on_device: "O aparelho não aprovou",
    adopt: "Registrar na conta original",
    refund: "Solicitar devolução",
  },
  confirm: {
    approved_on_device:
      "O provedor será consultado. Se a confirmação ainda não estiver disponível, a cobrança continuará aguardando.",
    not_approved_on_device:
      "Confirme somente após conferir o aparelho. A liberação depende da consulta ao provedor e o sistema continuará observando pagamentos tardios.",
    adopt:
      "O pagamento tardio será conferido e registrado na conta original se ela ainda tiver saldo a pagar. Não haverá nova cobrança ao cliente.",
    refund:
      "Será solicitada a devolução integral pelo provedor. Informe o motivo e confirme sua identidade quando solicitado.",
  },
};
