export const terminalManual = {
  title: "Cobrar na Smart ou Pro",
  loading: "Conferindo cobranças desta conta…",
  loadingDevices: "Consultando maquininhas…",
  availableFailed:
    "Não foi possível consultar as maquininhas. Troque o método de pagamento e volte para tentar novamente.",
  recoveryFailed:
    "Não foi possível confirmar a cobrança. Atualize antes de receber novamente.",
  device: "Maquininha",
  choose: "Escolha a maquininha",
  installments: "Parcelas no crédito",
  installmentCount_one: "À vista",
  installmentCount_other: "{{count}} parcelas",
  notReleased: "Cobrança integrada ainda não liberada nesta filial.",
  send: {
    debit: "Enviar {{amount}} no débito",
    credit: "Enviar {{amount}} no crédito",
  },
  sendHint:
    "O valor será enviado ao aparelho. A conta só recebe o pagamento após a confirmação do provedor.",
  keepOpenHint: "Sair desta tela não cancela a cobrança.",
  failed:
    "Não foi possível enviar a cobrança. Confira o aparelho e tente novamente.",
  unknown:
    "A resposta não chegou. Não cobre de novo. Consulte a cobrança ou repita a mesma tentativa.",
  unknownCancel:
    "O cancelamento não foi confirmado. Não cobre novamente até atualizar o resultado.",
  unknownState: "Conferindo o resultado da cobrança. Não receba de novo.",
  stale:
    "Conexão lenta. A cobrança continua em acompanhamento; não receba de novo.",
  recovery: "Conferir esta cobrança no financeiro",
  refresh: "Atualizar cobrança",
  retrySame: "Retomar a mesma tentativa",
  cancel: "Cancelar cobrança",
  cancelConfirm:
    "Solicitar o cancelamento? Se o cliente já pagou, o resultado será conferido antes de liberar a conta.",
  confirmCancel: "Solicitar cancelamento",
  cancelOnDevice: "Cancele no aparelho e depois atualize a cobrança aqui.",
  back: "Voltar",
  cancelVerdict: {
    CANCELED: "Cancelamento confirmado.",
    CANCEL_REQUESTED: "Cancelamento solicitado. Aguarde a confirmação.",
    CANCEL_ON_DEVICE: "O cancelamento precisa ser feito no aparelho.",
    ALREADY_PAID:
      "O provedor informou pagamento. Conferindo o lançamento na conta.",
    UNKNOWN:
      "Resultado do cancelamento ainda não confirmado. Não receba de novo.",
  },
  readiness: {
    BUSY: "Ocupada",
    NEEDS_RESTART: "Precisa reiniciar",
    NOT_PDV: "Fora de serviço",
  },
  phase: {
    RESERVED: "Preparando a cobrança.",
    DISPATCHING: "Enviando ao aparelho.",
    QUEUED: "Aguardando o aparelho receber.",
    ON_DEVICE: "Aguardando o cliente pagar na maquininha.",
    CANCEL_REQUESTED: "Aguardando confirmação do cancelamento.",
    REVIEW:
      "Confira o resultado do aparelho no financeiro antes de receber novamente.",
    REVIEW_SEARCHING: "Procurando a confirmação do pagamento.",
    PROVIDER_SILENT:
      "O provedor ainda não confirmou o resultado. Não receba de novo.",
    AMOUNT_HELD: "O valor exige conferência no financeiro.",
    PAID: "Pagamento aprovado. Aguardando o lançamento na conta.",
    POST_BLOCKED:
      "Pagamento recebido com lançamento pendente. Confira no financeiro.",
    SETTLED: "Pagamento confirmado e registrado na conta.",
    DECLINED: "Pagamento recusado. Você pode escolher outra forma de receber.",
    CANCELLED: "Cobrança cancelada.",
    NOT_SENT: "A cobrança não foi enviada ao aparelho.",
    EXPIRED: "O provedor confirmou o vencimento da cobrança.",
    RELEASED: "Cobrança liberada após conferência.",
    LATE_PAYMENT:
      "Um pagamento chegou depois da liberação. Confira no financeiro antes de receber novamente.",
    REFUNDED: "Pagamento devolvido pelo provedor.",
    DISPUTED: "Pagamento em disputa. Confira no financeiro.",
    CHARGED_BACK: "Pagamento contestado e revertido. Confira no financeiro.",
  },
};
export default { terminalManual };
