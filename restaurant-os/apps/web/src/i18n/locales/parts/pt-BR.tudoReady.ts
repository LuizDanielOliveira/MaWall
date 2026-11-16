/*
 * Parte "tudoReady" do catálogo pt-BR: o pronto pelo tempo na Tela de Tudo,
 * só o que aparece DEPOIS de um toque (15/11/2026). Fora do núcleo, fora de
 * `LOCALE_PARTS` e fora do chunk da seção: chega por `import()` em
 * `features/tudo/tudo-ready-locale.ts`, pré-carregada no ocioso quando a tela
 * monta e aguardada antes de abrir a folha ou mostrar uma recusa. O que o
 * cartão desenha sem toque mora em `tudo.ready` (`pt-BR.tudo.ts`).
 *
 * Aqui: a folha em sequência e o fato "Tempo", o "Ao confirmar:" de cada
 * fluxo, as recusas do servidor (pelo código), o resultado do lote, a seção
 * do Despachar e o cancelamento por parceiro. Texto que muda por parceiro é
 * `{ IFOOD, NINETYNINE_FOOD }`: "a 99Food", "da 99Food", "à 99Food", com o
 * artigo dela (o `channelOriginArticle` do servidor), nunca "o 99Food".
 * Mensagens de até 80 caracteres: no máximo 2 linhas a 360 px.
 */
const ptBRTudoReady = {
  tudoReady: {
    sheet: {
      seqDue: "Deve estar pronto · {{index}} de {{total}}",
      seqOverdue: "Passou do prazo · {{index}} de {{total}}",
      prev: "Pedido anterior",
      next: "Próximo pedido",
      stateReady: "pronto",
      time: "Tempo",
      timeFact: "Entrou na cozinha {{start}} · deve estar pronto {{due}} · prazo da loja {{deadline}}",
      byTime: "Confirmado por {{name}} às {{time}}, pelo tempo",
      byTimeNoName: "Confirmado às {{time}}, pelo tempo",
      byKitchen: "Marcado pela cozinha às {{time}}",
      early: "Marcado por {{name}} às {{time}}, antes do tempo",
      earlyNoName: "Marcado às {{time}}, antes do tempo",
      markAll: "Marcar tudo pronto",
      markAllAria: "Marcar tudo pronto: {{name}}",
      stationOnly: "Só esta comanda",
      stationAdded: "{{station}} (acréscimo)",
      stationLine: "{{station}} · {{state}}",
      stationDue: "deve estar pronta",
      stationOverdue: "passou do prazo",
      stationIn: "pronta em {{minutes}} min",
      stationBarTime: "pronta no tempo do produto",
    },
    after: {
      ifoodTakeaway: "Ao confirmar: o iFood chama o cliente para buscar. Esse aviso não tem volta.",
      ninetyNineTakeaway: "Ao confirmar: a 99Food chama o cliente para buscar. Esse aviso não tem volta.",
      linkTakeaway: "Ao confirmar: o cliente vê 'Pronto para retirar'. Esse aviso não tem volta.",
      houseTakeaway: "Ao confirmar: vai para Prontos. Ninguém é avisado sozinho.",
      counter: "Ao confirmar: vai para Prontos. Ninguém é avisado sozinho.",
      ifoodCourier: "Ao confirmar: o iFood chama o entregador. Esse aviso não tem volta.",
      ninetyNineCourier: "Ao confirmar: vai para Prontos. Depois você avisa a 99Food.",
      linkDelivery: "Ao confirmar: o cliente vê 'Pronto' no link e o pedido entra em Despachar.",
      houseDelivery: "Ao confirmar: entra em Despachar. Ninguém sai antes de você escolher quem leva.",
      ifoodOwn: "Ao confirmar: entra em Despachar. Ninguém sai antes de você escolher quem leva.",
      ninetyNineOwn: "Ao confirmar: entra em Despachar. Ninguém sai antes de você escolher quem leva.",
    },
    list: {
      due: "Deve estar pronto ({{count}})",
      overdue: "Passou do prazo ({{count}})",
      fire: "No fogo ({{count}})",
    },
    outcome: {
      ALREADY_READY: "Já estava pronto: nada mudou.",
      ALREADY_SNOOZED: "Já adiado em outro aparelho: volta a pedir às {{time}}.",
    },
    refuse: {
      ORDER_NOT_FOUND: "Pedido não encontrado.",
      ORDER_READY_CANCELLED: "Este pedido foi cancelado. Nada foi confirmado.",
      ORDER_READY_ALREADY_READY: "Já estava pronto: nada mudou.",
      ORDER_READY_TICKETS_CHANGED: "Este pedido mudou em outro aparelho. Confira de novo.",
      ORDER_READY_CONCURRENT: "Este pedido mudou em outro aparelho. Confira de novo.",
      ORDER_READY_OFF_CLOCK: "Este pedido não usa o tempo de preparo. Marque pronto por praça.",
      ORDER_READY_STATION_FORBIDDEN: {
        kitchen: "Quem cuida da cozinha confirma.",
        bar: "Quem cuida do bar confirma a bebida.",
      },
      ORDER_READY_SNOOZE_UNDO_STALE: "Este pedido mudou em outro aparelho. Confira de novo.",
      ORDER_READY_SNOOZE_UNDO_EXPIRED: "Passou o tempo de desfazer.",
      CHANNEL_READY_CANCEL_PENDING: "Há pedido de cancelamento: responda antes de avisar.",
      CHANNEL_CANCELLATION_CODE_REQUIRED: {
        IFOOD: "Escolha um motivo do iFood para continuar.",
        NINETYNINE_FOOD: "Escolha um motivo da 99Food para continuar.",
      },
    },
    batch: {
      confirmed_one: "{{count}} confirmado",
      confirmed_other: "{{count}} confirmados",
      failed_one: "{{count}} não foi",
      failed_other: "{{count}} não foram",
      mixed: "{{confirmed}}, {{failed}}",
    },
    dispatch: {
      waiting: "Falta confirmar o pronto ({{count}})",
      row: "{{name}} · {{origin}} · {{state}}",
      rowHint: "Confirme em Preparando: daqui ele não sai.",
      nothing_one: "Nenhuma entrega pronta. {{count}} espera confirmar o pronto.",
      nothing_other: "Nenhuma entrega pronta. {{count}} esperam confirmar o pronto.",
    },
    cancel: {
      reasons: { IFOOD: "Motivo do iFood", NINETYNINE_FOOD: "Motivo da 99Food" },
      loading: {
        IFOOD: "Buscando os motivos do iFood…",
        NINETYNINE_FOOD: "Buscando os motivos da 99Food…",
      },
      failed: {
        IFOOD: "Não deu para buscar os motivos do iFood.",
        NINETYNINE_FOOD: "Não deu para buscar os motivos da 99Food.",
      },
      what: {
        partnerReject: {
          IFOOD: "O iFood avisa o cliente e não cobra nada.",
          NINETYNINE_FOOD: "A 99Food avisa o cliente. O pedido não entra na cozinha.",
        },
        partnerCancel: {
          IFOOD: "Sai da cozinha agora; o iFood confirma o cancelamento depois.",
          NINETYNINE_FOOD: "Sai da cozinha agora; a 99Food confirma o cancelamento depois.",
        },
        requested: {
          IFOOD: "O cancelamento já foi pedido ao iFood. Espere a resposta.",
          NINETYNINE_FOOD: "O cancelamento já foi pedido à 99Food. Espere a resposta.",
        },
      },
    },
  },
} as const;

export default ptBRTudoReady;
