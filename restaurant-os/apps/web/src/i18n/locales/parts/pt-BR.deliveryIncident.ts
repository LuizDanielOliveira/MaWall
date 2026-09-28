/*
 * Parte "deliveryIncident" do catalogo pt-BR: as OCORRENCIAS DA ENTREGA na
 * Central (Entregas V3 4.8, 28/09/2026).
 *
 *  - `kind`, `reason`, `requested`, `status`, `resolution`, `custody`: o
 *    vocabulario do servidor (`delivery-incident.ts`), um texto por codigo;
 *  - `chip.*`: os chips do cartao de corrida;
 *  - `collect.*`, `pendingReason.*`: as linhas do Recolher (custodia, parte,
 *    sem pagamento, mercadoria a receber) e o "Mercadoria voltou";
 *  - `facts.*`: o que o inspetor mostra em cada parada;
 *  - `panel.*`: o painel da ocorrencia (lista, detalhe, instrucao, resolver).
 *
 * Chega com os chunks que a desenham — o cartao de corrida, o inspetor e o
 * painel (`withLocalePart`) —, nunca na abertura de `/app/delivery`: a rota
 * encosta no teto de script (check-web-bundle-budget.mjs). A pilula da doca,
 * que e da rota, mora na parte `delivery`.
 *
 * A HONESTIDADE DA COPIA: "aviso emitido" nao e "vista"; "vista" e alguem da
 * loja com o painel aberto numa aba visivel (D5); "recebida no celular" e o
 * carimbo do portal, "vista pelo entregador" e o "Entendi" dele (INC04).
 * Encaminhar nao estorna nem baixa estoque: o dono faz, na tela dele.
 */
const ptBRDeliveryIncident = {
  deliveryIncident: {
    kind: {
      CUSTOMER_ABSENT: "Cliente não atende",
      WRONG_ADDRESS: "Endereço errado",
      ACCESS_BLOCKED: "Acesso bloqueado",
      ORDER_PROBLEM: "Problema no pedido",
      PAYMENT_PROBLEM: "Problema no pagamento",
      COURIER_UNABLE: "Entregador não consegue seguir",
      PAYMENT_NOT_RECEIVED: "Entregue sem pagamento",
      PAYMENT_PARTIAL: "Pagamento em parte",
      PAYMENT_CONFLICT: "Pago duas vezes",
      STORE_CANCELLED_IN_ROUTE: "Cancelada na rua pela loja",
    },
    reason: {
      ITEM_MISSING: "faltou item",
      WRONG_ITEM: "item errado",
      DAMAGED: "avariado",
      CUSTOMER_REFUSED: "cliente recusou",
      CARD_DECLINED: "cartão recusado",
      CUSTOMER_CLAIMS_PAID_ONLINE: "cliente diz que já pagou",
      PAY_LATER: "cliente paga depois",
      NO_CHANGE: "sem troco",
      OTHER: "outro motivo",
    },
    requested: {
      REFUND: "O entregador pediu estorno",
      REDELIVER: "O entregador pediu nova entrega",
      DISCARD: "O entregador pediu descarte",
    },
    status: {
      OPEN: "Aberta",
      IN_REVIEW: "Em análise",
      ROUTED: "Encaminhada",
      RESOLVED: "Resolvida",
      VOID: "Anulada",
    },
    resolution: {
      RETRY_NOW: "nova tentativa",
      RETURN_TO_STORE: "volta com a mercadoria",
      NO_ACTION: "sem ação",
      CLOSE_WITH_EVIDENCE: "fechada com comprovante",
      ADDRESS_CORRECTED: "endereço corrigido",
      CANCELLED: "entrega cancelada",
      DELIVERED: "entregue",
      PAYMENT_SETTLED: "conta quitada",
    },
    custody: {
      WITH_COURIER: "Mercadoria com o entregador",
      RETURNED_TO_STORE: "Mercadoria devolvida à loja",
    },
    route: {
      BILLS: "Caixa",
      INVENTORY: "Estoque",
      ORDERS: "Pedidos",
      CHANNEL: "Canal",
    },
    chip: {
      age: "{{kind}} · {{minutes}} min",
      ageNow: "{{kind}} · agora",
      amount: "{{kind}} · {{amount}}",
      unseen: "não vista",
      goodsReturning: "{{code}} · mercadoria voltando",
      aria: "{{kind}} na parada {{code}}: abrir a ocorrência",
      ariaRun: "{{kind}} na corrida: abrir a ocorrência",
    },
    pendingReason: {
      CASH_REGISTER_CLOSED: "caixa fechado",
      STOP_NOT_RECEIVED: "parada sem pagamento",
      STOP_PARTIALLY_RECEIVED: "parada recebida em parte",
      STOP_PAYMENT_CONFLICT_OPEN: "conflito de pagamento em aberto",
    },
    collect: {
      composition:
        "{{sales}} em vendas + {{fund}} de fundo + {{custody}} de custódia",
      custody: "Custódia (não é venda)",
      partial: "Recebido em parte",
      partialLine: "recebeu {{received}}, faltam {{open}}",
      notReceived: "Sem pagamento",
      notReceivedLine: "{{amount}} em aberto",
      goods: "Mercadoria a receber",
      goodsLine: "volta para a fila",
      goodsQuestion: "{{code}} está presa por ocorrência ({{kind}}). A mercadoria voltou?",
      goodsQuestionUnknown: "{{code}} está presa por ocorrência. A mercadoria voltou?",
      goodsReturned: "Mercadoria voltou",
      goodsHint:
        "Marque só com a comida na loja: a parada volta para a fila e o dinheiro dela sai do esperado.",
      goodsLeaves: "Dinheiro desta parada: {{amount}}.",
      ctaGoods: "Confirmar a mercadoria e recolher",
    },
    facts: {
      incident: "Ocorrência",
      open: "Abrir",
      attemptEnded: "Tentativa encerrada · mercadoria voltando",
      declaration: "Declarado na porta",
      outcome: {
        RECEIVED: "recebido",
        PARTIAL: "recebido em parte",
        NOT_RECEIVED: "não recebido",
        METHOD_UNKNOWN: "forma não informada",
      },
      part: "{{method}} {{amount}}",
      partTendered: "{{method}} {{amount}} (nota {{tendered}})",
    },
    panel: {
      title: "Ocorrências",
      aria: "Ocorrências da entrega",
      loading: "Carregando as ocorrências…",
      loadingOne: "Carregando a ocorrência…",
      error: "Não foi possível carregar as ocorrências.",
      retry: "Tentar de novo",
      tabActive: "Ativas",
      tabRecent: "Últimas 12 horas",
      tabsAria: "Quais ocorrências mostrar",
      empty: "Nenhuma ocorrência ativa.",
      emptyRecent: "Nenhuma ocorrência nas últimas 12 horas.",
      back: "Todas as ocorrências",
      openRun: "Abrir a corrida",
      stop: "Parada {{code}}",
      runLevel: "A corrida inteira",
      noCourier: "Sem entregador",
      reportedAt: "Relatada {{time}}",
      unseenTag: "não vista",
      facts: {
        notified: "Aviso emitido {{time}}",
        notNotified: "Aviso ainda não emitido",
        seen: "Vista pela loja {{time}}",
        unseen: "Ninguém da loja abriu ainda",
        routed: "Encaminhada: {{target}}",
        resolved: "Resolvida {{time}} · {{resolution}}",
      },
      note: "Nota do entregador",
      noNote: "Sem nota.",
      instruction: {
        title: "Instrução ao entregador",
        current: "Instrução enviada",
        label: "Nova instrução",
        placeholder: "Ex.: espere 5 minutos e ligue de novo para o cliente",
        hint: "De 3 a 280 caracteres. O entregador vê no portal.",
        send: "Enviar instrução",
        sending: "Enviando…",
        sent: "Instrução enviada.",
        stage: {
          SENT: "Enviada {{time}}",
          FETCHED: "Recebida no celular {{time}}",
          ACKED: "Vista pelo entregador {{time}}",
        },
        notFetched: "ainda não chegou ao celular",
        notAcked: "o entregador ainda não confirmou",
      },
      resolve: {
        title: "Resolver",
        RETRY_NOW: "Tentar de novo agora",
        RETURN_TO_STORE: "Voltar com a mercadoria",
        NO_ACTION: "Encerrar sem ação",
        ROUTE: "Encaminhar",
        routeTo: "Encaminhar para",
        CLOSE_WITH_EVIDENCE: "Fechar com comprovante",
        evidenceType: "Tipo do comprovante",
        evidenceId: "Id do comprovante",
        evidence: {
          refundIntent: "Estorno",
          paymentReversal: "Reversão de pagamento",
          stockMovement: "Movimento de estoque",
          cashMovement: "Movimento de caixa",
          payment: "Pagamento",
        },
        note: "Observação (opcional)",
        sending: "Enviando…",
        done: "Ocorrência atualizada.",
        routeHint:
          "Encaminhar não estorna nem baixa estoque: o responsável faz isso na tela dele e fecha com o comprovante.",
        moneyHint:
          "Pendência de pagamento só fecha com a conta quitada ou com o comprovante do caixa.",
      },
      thread: {
        title: "Linha do tempo",
        type: {
          REPORTED: "Relatada",
          REPEATED: "Relatada de novo",
          NOTIFIED: "Aviso emitido",
          SEEN: "Vista pela loja",
          INSTRUCTION: "Instrução",
          INSTRUCTION_FETCHED: "Recebida no celular",
          COURIER_ACK: "Entregador confirmou",
          ROUTED: "Encaminhada",
          ADDRESS_CORRECTED: "Endereço corrigido",
          RESOLVED: "Resolvida",
          AUTO_RESOLVED: "Resolvida sozinha",
        },
      },
      conflict: "Esta ocorrência mudou. Confira e tente de novo.",
      failed: "Não foi possível atualizar a ocorrência.",
      noPermission: "Só quem despacha pode instruir ou resolver.",
    },
    // A correcao do destino (Entregas V3 4.6, V3-INC02).
    destination: {
      open: "Corrigir o endereço",
      title: "Endereço novo da parada",
      loading: "Abrindo a correção…",
      current: "Hoje: {{address}} ({{latitude}}, {{longitude}})",
      search: "Buscar o endereço",
      searchPlaceholder: "Rua e número",
      searching: "Buscando…",
      noResults: "Nenhum endereço encontrado. Escreva o endereço e o ponto abaixo.",
      address: "Endereço",
      neighborhood: "Bairro",
      point: "Ponto (latitude, longitude)",
      pointHint: "Arraste o pino no mapa, escolha um endereço da busca ou cole o ponto que o cliente mandou.",
      pointInvalid: "Ponto inválido. Use “latitude, longitude”, como -23.55, -46.63.",
      moved: "O ponto mudou mais de 50 m: a corrida vai mostrar “Rota a revisar” para redesenhar o caminho.",
      money: "O frete e o repasse não mudam.",
      portal: "O entregador vê o endereço novo no portal, e o histórico guarda o antigo.",
      confirm: "Confirmar o endereço novo",
      sending: "Corrigindo…",
      cancel: "Cancelar",
      done: "Endereço corrigido. O entregador já vê o destino novo; revise a corrida para redesenhar a rota.",
      stale: "A entrega mudou. Confira o endereço e tente de novo.",
      failed: "Não foi possível corrigir o endereço.",
    },
  },
} as const;

export default ptBRDeliveryIncident;
export type PtBRDeliveryIncidentResource = typeof ptBRDeliveryIncident;
