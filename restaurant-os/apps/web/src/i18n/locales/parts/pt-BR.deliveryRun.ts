/*
 * Parte "deliveryRun" do catalogo pt-BR: o texto do REPLANEJAMENTO DA CORRIDA
 * na Central de Entregas (Entregas V3, 5.6, 28/09/2026).
 *
 *  - `review.*` e `plan.*`: o chip "Rota a revisar", o "Revisar a corrida" e a
 *    linha "Rota publicada · recebida no celular · ciencia" do cartao de
 *    corrida e do inspetor;
 *  - `panel.*`: o painel da previa e da publicacao (`RunReplanPanel`).
 *
 * Chega com os chunks que a desenham — o cartao de corrida e o inspetor
 * (`withLocalePart` em RoutesDeliveries.tsx) —, nunca na abertura da rota:
 * `/app/delivery` encosta no teto de script da rota
 * (check-web-bundle-budget.mjs).
 *
 * A HONESTIDADE DA COPIA: publicar a rota nao muda preco nem repasse, e nao
 * atualiza o Maps/Waze do motoboy — o painel e o cartao dizem as duas coisas
 * antes e depois do toque. "Recebida no celular" e o carimbo que o portal
 * manda (5.7); sem ele, a tela diz que ainda nao chegou.
 */
const ptBRDeliveryRun = {
  // Loaded together with RunCard; the first route view does not use these labels.
  delivery: {
    run: {
      cardAria_one:
        "Corrida de {{courier}} · {{done}} de {{total}} parada · {{phase}}",
      cardAria_other:
        "Corrida de {{courier}} · {{done}} de {{total}} paradas · {{phase}}",
      code: "Corrida {{code}}",
      legacyCode: "legado",
      legacyTitle:
        "Corrida de antes do registro de corridas: sem código e sem resumo do servidor.",
      stopsProgress_one: "{{done}}/{{total}} parada",
      stopsProgress_other: "{{done}}/{{total}} paradas",
      stopsProgressAria_one: "{{done}} de {{total}} parada concluída",
      stopsProgressAria_other: "{{done}} de {{total}} paradas concluídas",
      phase: {
        onRoute: "Na rua",
        returning: "Voltando",
        atStore: "Na loja",
        pendingSettlement: "Acerto pendente",
        closed: "Fechada",
      },
      pendingSettlement: "Acerto pendente · {{reason}}",
      pendingReason: {
        CASH_REGISTER_CLOSED: "caixa fechado",
      },
      nextStop: "Próxima parada: {{code}} · {{customer}}",
      returnDue: "Retorno estimado {{time}}",
      returnReported: "Motoboy disse que voltou",
      allDelivered: "Todas as paradas entregues pelo motoboy",
      openInspector: "Detalhes da corrida",
      closeInspector: "Fechar detalhes",
      inspectorAria: "Detalhes da corrida de {{courier}}",
      summaryUnavailable:
        "Resumo do recolhimento indisponível nesta versão do servidor.",
      line: {
        aria_one: "Trajeto da corrida: loja e {{count}} parada",
        aria_other: "Trajeto da corrida: loja e {{count}} paradas",
        store: "Loja",
        stop: "Parada {{index}} de {{total}} · {{code}} · {{customer}}",
        stopDone: "entregue",
        stopLead: "próxima parada",
        stopNext: "a seguir",
        returnLeg: "volta para a loja",
      },
      facts: {
        items: "Itens",
        noItems: "Sem itens informados",
        payment: "Pagamento",
        paymentPending: "A receber na entrega",
        paymentPaidAtDoor: "Recebido na porta",
        paymentPrepaid: "Pré-pago",
        declared: "Motoboy declarou: {{method}}",
        declaredTendered:
          "Motoboy declarou: {{method}} · cliente entregou {{amount}}",
        report: "Relato do motoboy",
        code: "Código da porta",
        address: "Endereço",
      },
    },

    collect: {
      cta: "Recolher {{amount}}",
      ctaNoCash: "Recolher · sem dinheiro em espécie",
      ctaResolve: "Resolver pagamento e recolher",
      ctaBlocked: "Recolher",
      ctaSettleNow: "Acertar agora",
      collecting: "Recolhendo…",
      confirming: "Confirmando…",
      confirmingHint:
        "A resposta não chegou. Conferindo com o servidor antes de repetir.",
      confirmAgain: "Conferir de novo",
      expectedCash: "Espécie esperada",
      composition: "{{sales}} em vendas + {{fund}} de fundo de troco",
      electronic: "Eletrônicos",
      declaredTag: "declarado pelo motoboy",
      prepaid: "Pré-pagos",
      alreadySettled: "Já acertado por parada",
      pendingTitle: "Pendências",
      blocker: {
        STOP_PENDING: "{{code}} ainda na rua",
        CODE_PENDING: "{{code}} espera o código da porta",
        ALREADY_COLLECTED: "Corrida já recolhida",
        PAYMENT_UNKNOWN: "{{code}} sem forma de pagamento",
      },
      unknownTitle: "Como o cliente pagou em {{code}}? {{amount}} a receber",
      resolveHint:
        "Escolha a forma de cada parada; o valor entra no resumo antes de recolher.",
      methodCash: "Dinheiro",
      methodCredit: "Crédito",
      methodDebit: "Débito",
      methodPix: "Pix",
      methodVoucher: "Vale",
      tendered: "Dinheiro entregue pelo cliente",
      tenderedAria: "Dinheiro entregue pelo cliente na parada {{code}}",
      differenceToggle: "Registrar diferença",
      differenceReceived: "Valor contado em espécie",
      differenceReason: "Motivo da diferença",
      differenceReasonAria: "Motivo da diferença no recolhimento",
      differenceHint:
        "Registra o que entrou de fato na gaveta. Nunca ajusta a receita.",
      differenceCancel: "Sem diferença",
      summaryChanged: "O resumo mudou: confira o novo valor.",
      versionConflict:
        "A corrida mudou em outro aparelho: confira o novo valor.",
      stopsPending: "Ainda na rua: {{codes}}",
      paymentUnknown: "Falta a forma de pagamento em: {{codes}}",
      alreadyCollected: "Esta corrida já foi recolhida.",
      differenceUnresolved:
        "Registre o valor contado e o motivo antes de recolher.",
      done: "Corrida recolhida",
      pendingSettlement: "Retorno registrado · acerto pendente: {{reason}}",
      pendingReasonUnknown: "{{reason}}",
      apiUnavailable:
        "Sem conexão com o servidor: recolha quando a conexão voltar.",
    },
  },
  deliveryRun: {
    review: {
      chip: "Rota a revisar",
      cta: "Revisar a corrida",
      divergence: {
        STOP_REMOVED: "Uma parada saiu da corrida",
        ORDER_DIFFERS: "A ordem da rua mudou",
        ADDRESS_CHANGED: "Um endereço mudou depois da saída",
        LEG_ORIGIN_UNKNOWN: "Uma perna perdeu a origem",
        RETURN_ORIGIN_CHANGED: "A volta mudou de ponto de partida",
      },
    },
    plan: {
      published: "Rota publicada {{time}}",
      received: "recebida no celular {{time}}",
      notReceived: "ainda não recebida no celular",
      acknowledged: "ciência {{time}}",
      ackPending: "ciência pendente",
      mapsNote: "O Maps/Waze do motoboy não é atualizado automaticamente.",
    },
    panel: {
      title: "Revisar a corrida",
      aria: "Revisão da corrida de {{courier}}",
      loading: "Montando a prévia…",
      error: "Não foi possível montar a prévia.",
      retry: "Tentar de novo",
      reason: {
        STOP_CANCELLED: "Parada cancelada",
        ADDRESS_CORRECTED: "Endereço corrigido",
        FAILED_ATTEMPT: "Tentativa sem entrega",
        GOODS_RETURN: "Mercadoria voltando",
        ORDER_DIFFERS: "Ordem da rua diferente",
        OPERATOR: "Revisão pedida pela loja",
      },
      startStore: "Parte da loja · {{time}}",
      startStop: "Parte de {{code}} · {{time}}",
      startPoint: "Parte do GPS do entregador · {{time}}",
      uncertain: "Posição incerta: a moto não anda no mapa até o próximo fato.",
      sequenceTitle: "Próximas paradas",
      eta: "chega ~{{time}}",
      etaUnknown: "sem previsão",
      late_one: "atrasa {{count}} min",
      late_other: "atrasa {{count}} min",
      removedTitle: "Saem da rota",
      removedCancelled: "{{code}} foi cancelada — não vá até lá.",
      removedUnassigned: "{{code}} saiu desta corrida.",
      returnGoods: "Traga o pedido de volta.",
      noStops: "Nenhuma parada fica: só a volta à loja.",
      returnEta: "Volta à loja ~{{time}}",
      returnUnknown: "Volta à loja sem previsão",
      money: "Preço e repasse não mudam.",
      limitation: {
        ROUTER_UNAVAILABLE:
          "Sem roteador agora: a revisão aplica só a ordem; o mapa não desenha rua; entregas continuam registráveis.",
        STRAIGHT_LINE_ESTIMATE: "Tempos estimados em linha reta.",
        GPS_UNAVAILABLE: "Sem GPS recente: a rota parte do último fato.",
        STORE_LOCATION_MISSING:
          "A loja está sem localização: a volta fica sem previsão.",
      },
      validUntil: "Prévia válida até {{time}}",
      apply: "Publicar a rota",
      applying: "Publicando…",
      cancel: "Cancelar",
      stale: "A corrida mudou desde a prévia:",
      staleAgain: "Montamos uma prévia nova. Confira e publique de novo.",
      conflict:
        "Outro plano foi publicado para esta corrida. Montamos uma prévia a partir dele.",
      expired: "A prévia venceu. Montamos outra.",
      notActive: "Esta corrida não está mais na rua: não há o que revisar.",
      legacy: "Corrida antiga: não dá para revisar por aqui.",
      uncertainApply:
        "Não deu para confirmar se a rota foi publicada. Confirme de novo: ela não é publicada duas vezes.",
      confirmAgain: "Confirmar publicação",
      refused: "Não foi possível publicar a rota.",
      applied: "Rota publicada às {{time}}.",
    },
  },
} as const;

export default ptBRDeliveryRun;
export type PtBRDeliveryRunResource = typeof ptBRDeliveryRun;
