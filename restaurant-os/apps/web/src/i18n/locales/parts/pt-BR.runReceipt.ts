/*
 * Parte "runReceipt" do catalogo pt-BR: o RECIBO CANONICO DA CORRIDA
 * (Entregas V3 6.3/6.4) e o historico de corridas.
 *
 * Mora numa parte propria, e nao em `delivery`, por dois motivos medidos:
 * - A ROTA DO CAIXA desenha o mesmo recibo e nao carrega a parte `delivery`.
 *   Estados, motivos e formas de pagamento precisam ter rotulo AQUI, senao o
 *   caixa pintaria chave crua.
 * - A ROTA DE ENTREGAS encosta no orcamento de script por rota
 *   (check-web-bundle-budget.mjs). O recibo, o historico e este texto chegam
 *   com o chunk do inspetor (`withLocalePart("runReceipt")`), depois de um
 *   toque — nunca na abertura da Central.
 *
 * REGRAS DE TEXTO (projeto do incremento 6, secao 7):
 * - FIN04: nenhum rotulo aqui forma "Contado R$ 0,00"; sem especie a frase e
 *   "nada em especie para contar".
 * - FIN05: estado pendente nunca diz acertada, fechada ou paga.
 * - FIN07: a remuneracao e "calculada · nao descontada do dinheiro da loja", e
 *   nenhum rotulo dela diz que o entregador foi pago — nao existe livro de
 *   repasse.
 */
const ptBRRunReceipt = {
  runReceipt: {
    title: "Recibo da corrida",
    short: "Recibo {{code}}",
    loading: "Carregando recibo…",
    error: "Não foi possível carregar o recibo.",
    retry: "Tentar de novo",
    runCode: "Corrida {{code}}",
    revisionOf: "Revisão {{index}} de {{total}}",
    legacy: "recibo anterior ao histórico",
    state: {
      NOT_COLLECTED: "Ainda não recolhida",
      PENDING_REGISTER_CLOSED: "Recolhida · acerto pendente (caixa fechado)",
      PENDING_NOT_RECEIVED:
        "Recolhida · acerto pendente (parada não recebida)",
      PENDING_OTHER: "Recolhida · acerto pendente",
      SETTLED: "Dinheiro acertado",
      SETTLED_NOTHING_TO_RECEIVE: "Nada a receber na porta",
      CLOSED_BY_STOP_SETTLEMENT:
        "Fechada por baixas individuais · sem contagem da corrida",
    },
    reason: {
      CASH_REGISTER_CLOSED: "caixa fechado no recolhimento",
      STOP_NOT_RECEIVED: "parada declarada não recebida",
      other: "motivo {{code}}",
    },
    method: {
      CASH: "Dinheiro",
      CREDIT_MACHINE: "Crédito (maquininha)",
      DEBIT_MACHINE: "Débito (maquininha)",
      PIX_EXTERNAL: "Pix",
      PIX_ONLINE: "Pix online",
      CARD_ONLINE: "Cartão no link",
      CARD_TERMINAL_CREDIT: "Crédito no terminal integrado",
      CARD_TERMINAL_DEBIT: "Débito no terminal integrado",
      CHANNEL_PREPAID: "Pré-pago no canal",
      VOUCHER: "Vale",
      COURTESY: "Cortesia",
      other: "{{method}}",
    },
    actor: {
      by: "por {{name}}",
      byUnnamed: "por operador sem nome registrado",
      byCourier: "pelo entregador",
      bySystem: "pelo sistema",
      collectedBy: "Recebido por {{name}}",
      collectedByUnnamed: "Recebido por operador sem nome registrado",
      collectedByCourier: "Registrado pelo entregador",
      collectedBySystem: "Registrado pelo sistema",
    },
    times: {
      title: "Horários",
      presence: "Volta à loja",
      gesture: "Recebido no balcão",
      settlement: "Acerto do dinheiro",
      closure: "Fechamento da corrida",
      notYet: "ainda não",
      noGesture: "sem recolhimento da corrida",
      settlementPending: "pendente",
      open: "em aberto",
      courierReported: "o entregador avisou a volta às {{time}}",
    },
    custody: {
      title: "Espécie",
      expected: "Esperado",
      expectedUnknown: "sem valor esperado registrado",
      composition: "{{sales}} em vendas + {{fund}} de fundo de troco",
      compositionSalesOnly: "{{sales}} em vendas",
      fund: "Fundo de troco",
      outsideRegister: "custódia, fora do caixa",
      count: "Contagem",
      nothingInCash: "nada em espécie para contar",
      noRunCount: "sem contagem da corrida",
      counted: "Contado",
      countedNone: "nenhum dinheiro em espécie",
      difference: "Diferença",
      noDifference: "sem diferença",
      reason: "Motivo",
      fundReturned: "Fundo de troco devolvido",
    },
    countKind: {
      CONFIRMED_EXPECTED: "confirmado como esperado",
      COUNTED: "contado no balcão",
      NOT_APPLICABLE: "nada em espécie",
      CARRIED: "mantido da contagem R{{seq}}",
      CARRIED_LEGACY: "mantido da contagem anterior",
      CORRECTED: "corrigido",
      NONE: "sem contagem",
    },
    electronic: {
      title: "Eletrônicos",
      line: "Parada {{code}}",
      note: "{{method}} · {{source}}",
      source: {
        COURIER_DECLARED: "declarado pelo entregador",
        OPERATOR_RESOLVED: "resolvido pelo operador",
        ORDER_INTENT: "forma escolhida no pedido",
        ORDER_METHOD: "forma registrada no pedido",
      },
    },
    prepaid: {
      title: "Pré-pagos",
      unknownAmount: "valor não registrado",
      proof: {
        BILL_ZERO_BALANCE: "conta quitada antes da saída",
        PARTNER_APP: "no aplicativo do parceiro",
        PAYMENT_STATUS: "marcado como pré-pago no pedido",
      },
    },
    pending: {
      title: "Pendências",
      settlement: "Acerto do dinheiro",
      waiting: "aguardando o caixa",
      notReceived: "Parada {{code}} não recebida",
      unknown: "Parada {{code}} sem forma de pagamento",
    },
    stops: {
      title: "Paradas",
      code: "Parada {{code}}",
      kind: {
        SETTLED: "já acertada antes",
        CANCELLED: "cancelada",
        PREPAID: "pré-paga",
        CASH: "dinheiro",
        ELECTRONIC: "eletrônico",
        UNKNOWN: "sem forma de pagamento",
        NOT_RECEIVED: "não recebida",
      },
      settled: "acertada",
      open: "em aberto",
      openAmount: "em aberto · {{amount}}",
    },
    ledger: {
      title: "Lançamentos",
      payment: "Pagamento",
      register: "Caixa",
      payments: "Pagamentos",
      none: "nenhum pagamento lançado",
      nothingToReceive: "nada a receber na porta",
    },
    revisions: {
      title: "Revisões",
      badge: "R{{seq}}",
      legacyBadge: "Recibo anterior",
      current: "atual",
      kind: {
        COLLECT: "Recolhimento",
        SETTLEMENT: "Acerto do pendente",
        STOP_SETTLEMENT: "Acerto por parada",
        STOP_CLOSURE: "Fechamento por baixas",
        COUNT_CORRECTION: "Correção da contagem",
      },
      stopsChanged: "Paradas acertadas",
      composition: "Composição",
      partial: "parcial — o recibo antigo só guardou o cabeçalho",
      pending: "acerto pendente",
      pendingBecause: "acerto pendente · {{reason}}",
      settled: "dinheiro acertado",
    },
    remuneration: {
      title: "Remuneração do entregador",
      tag: "calculada · não descontada do dinheiro da loja",
      stateLabel: "Situação",
      state: {
        ESTIMATED: "estimada — a volta ainda não foi registrada",
        CALCULATED: "calculada",
        PARTIAL: "parcial — falta valor em parte das paradas",
        UNAVAILABLE: "indisponível",
        NOT_APPLICABLE: "sem entregas nesta corrida",
      },
      total: "Total",
      partialLabel: "Calculado até aqui",
      partialNote: "só das paradas com valor; não é o total",
      noValue: "sem valor",
      reasonCode: {
        PAY_MODEL_UNSET: "regra de pagamento não configurada",
        MISSING_FIXED_AMOUNT: "falta o valor fixo",
        MISSING_PER_KM_AMOUNT: "falta o valor por km",
        MISSING_ZONE_AMOUNTS: "faltam os valores por faixa",
        MISSING_PERCENT: "falta o percentual",
        DISTANCE_NOT_MEASURED: "distância não medida",
        BRANCH_ZONES_MISSING: "a loja não tem faixas de entrega",
        ZONE_WITHOUT_AMOUNT: "faixa sem valor",
        DELIVERY_WITHOUT_FEE: "entrega sem taxa",
        NOT_DELIVERED: "não entregue",
        other: "sem valor ({{code}})",
      },
      transferLabel: "Repasse",
      notTracked: "não registrado no sistema",
    },
    history: {
      title: "Histórico de corridas",
      filterAria: "Filtrar corridas pelo acerto",
      filter: {
        PENDING: "Pendentes",
        CLOSED: "Encerradas",
        ALL: "Todas",
      },
      courier: "Entregador",
      allCouriers: "Todos os entregadores",
      search: "Buscar corrida",
      searchPlaceholder: "Código da corrida, do recibo ou da parada",
      period: "Período",
      periodToday: "Hoje",
      periodWeek: "7 dias",
      periodAll: "Tudo",
      loading: "Carregando corridas…",
      error: "Não foi possível carregar o histórico.",
      empty: "Nenhuma corrida neste filtro.",
      more: "Carregar mais",
      loadingMore: "Carregando mais…",
      stopsLabel: "Paradas",
      stops_one: "{{count}} parada",
      stops_other: "{{count}} paradas",
      revised: "{{count}} revisões",
      back: "Voltar ao histórico",
      listAria: "Corridas recolhidas ou fechadas",
      dispatched: "Saiu {{time}}",
    },
    /*
     * "Corrigir contagem" (Entregas V3 6.5, FIN03): a correcao e uma revisao
     * nova, nunca uma reescrita; nao move dinheiro; a diferenca e do servidor.
     */
    correction: {
      title: "Corrigir contagem",
      open: "Corrigir contagem",
      intro:
        "A contagem registrada fica na linha do tempo como foi gravada; a correção entra como uma revisão nova. Nenhum dinheiro é movido: o ajuste da gaveta continua no caixa.",
      current: "Contado agora",
      counted: "Valor contado corrigido",
      reason: "Motivo da correção",
      reasonPlaceholder: "Ex.: nota de R$ 10 achada na mochila",
      reasonHint: "Obrigatório, com pelo menos 3 caracteres.",
      serverDifference:
        "A diferença é calculada pelo sistema contra o esperado desta revisão.",
      submit: "Registrar correção",
      sending: "Registrando…",
      cancel: "Cancelar",
      check: "Conferir envio",
      done: "Correção registrada como R{{seq}}.",
      uncertain:
        "Sem confirmação do envio: a correção pode ter sido gravada. O recibo foi relido; confira e toque em “Conferir envio” para repetir o mesmo pedido.",
      failure: {
        stale:
          "O recibo mudou desde que foi aberto. Confira os valores atualizados e corrija de novo.",
        noChange: "O valor informado é o mesmo da contagem atual.",
        notCollected: "Esta corrida não tem contagem registrada para corrigir.",
        forbidden:
          "Sem permissão para corrigir a contagem (é preciso ajustar caixa e baixar entregas).",
        invalid: "Confira o valor e o motivo (pelo menos 3 caracteres).",
        refused: "A correção não foi registrada.",
      },
    },
    cashPanel: {
      title: "Corridas com acerto pendente",
      desc: "O entregador já foi recebido na loja; o dinheiro da corrida espera o caixa.",
      view: "Ver recibo",
      settleLink: "Acertar na Central de Entregas (aba Recolher)",
      registerTitle: "Recolhimentos neste caixa",
      registerEmpty: "Nenhuma corrida teve dinheiro lançado neste caixa.",
      close: "Fechar recibo",
      more: "Carregar mais",
    },
  },
} as const;

export default ptBRRunReceipt;
export type PtBRRunReceiptResource = typeof ptBRRunReceipt;
