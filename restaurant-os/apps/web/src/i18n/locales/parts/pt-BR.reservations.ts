// Carregado com a tela de Reservas; não pesa na entrada do painel.
const reservations = {
  reservations: {
    errors: {
      unexpected: "Erro inesperado.",
    },
    /* Texto que vivia em props (`label=`, `hint=`), invisivel as duas
       heuristicas do portao de i18n — e por isso a terceira nasceu. */
    stats: {
      reservationsToday: "Reservas no dia",
      activeCount_one: "{{count}} ativa",
      activeCount_other: "{{count}} ativas",
      arrivingNow: "Chegando agora",
      operationalWindow: "Janela operacional",
      activeQueue: "Fila ativa",
      longestWait: "Maior espera {{minutes}} min",
      noWait: "Sem espera",
      freeTables: "Mesas livres",
      registeredTables_one: "{{count}} mesa cadastrada",
      registeredTables_other: "{{count}} mesas cadastradas",
      noTableAccess: "Sem acesso ao mapa de mesas",
      forecast: "Previsão",
    },
    seatDialog: {
      subtitle_one: "Mesas compatíveis para {{count}} pessoa",
      subtitle_other: "Mesas compatíveis para {{count}} pessoas",
      authorityRequired: "Confirme as mesas disponíveis antes de continuar.",
      pickTable: "Escolha a mesa para sentar o cliente.",
      pickTableHint: "Escolha uma mesa para liberar o botão.",
      pickTableBlocked:
        "Sem mesa não dá para sentar: o pedido seria recusado pelo servidor.",
      noCompatibleTable: "Nenhuma mesa livre compatível agora.",
      noTablesRegistered:
        "Nenhuma mesa cadastrada nesta filial. Crie as mesas no mapa do salão antes de sentar.",
      freeTablesFor_one: "Mesas livres e sem conflito para {{count}} pessoa.",
      freeTablesFor_other:
        "Mesas livres e sem conflito para {{count}} pessoas.",
      searching: "Buscando mesas...",
    },
    actions: {
      overdueTitle_one: "{{count}} reserva atrasada",
      overdueTitle_other: "{{count}} reservas atrasadas",
      overdueDescription: "Confirme chegada, sente a mesa ou marque no-show.",
      waitlistFreeTitle_one: "{{count}} grupo na fila com mesa livre",
      waitlistFreeTitle_other: "{{count}} grupos na fila com mesa livre",
      waitlistFreeDescription: "Use Sentar para abrir a mesa e limpar a fila.",
      arrivingTitle_one: "{{count}} chegada no radar",
      arrivingTitle_other: "{{count}} chegadas no radar",
      arrivingDescription: "Prepare a recepção e confira a mesa sugerida.",
      waitingTooLongTitle_one: "{{count}} espera acima do previsto",
      waitingTooLongTitle_other: "{{count}} esperas acima do previsto",
      waitingTooLongDescription:
        "Chame, atualize a previsão ou marque no-show.",
      pendingTitle_one: "{{count}} reserva pendente",
      pendingTitle_other: "{{count}} reservas pendentes",
      pendingDescription: "Confirme para estabilizar a agenda do salão.",
      allClearTitle: "Operação sob controle",
      allClearDescription:
        "Sem atrasos, fila crítica ou conflito aparente agora.",
    },
    form: {
      subtitle: "Horário, tamanho do grupo e mesa sugerida",
      invalidTime:
        "Escolha uma data e hora válidas no fuso da filial. Horários inexistentes ou ambíguos não são aceitos.",
    },
    waitlistForm: {
      subtitle: "Contato, tamanho do grupo e previsão de espera",
    },
    center: {
      kicker: "Pessoas",
      title: "Reservas e fila",
      subtitle:
        "Agenda, espera, chegada e mesa conectadas ao salão em tempo real.",
      newReservation: "Nova reserva",
      waitlistTab: "Fila de espera",
      filters: {
        reservationsAria: "Filtrar reservas por status",
        waitlistAria: "Filtrar fila por status",
        all: "Todos os status",
        pending: "Pendentes",
        confirmed: "Confirmadas",
        seated: "Sentadas",
        cancelled: "Canceladas",
        noShow: "No-show",
        active: "Ativos",
        waiting: "Aguardando",
        called: "Chamados",
        seatedWaitlist: "Sentados",
        cancelledWaitlist: "Cancelados",
      },
      nowKicker: "Agora",
      livePriorities: "Prioridades reais",
      live: "ao vivo",
      salonKicker: "Salão",
      capacityNow: "Capacidade agora",
      tablePossible: "Mesa possível",
      pickSomeone: "Selecione uma pessoa",
      pickSomeoneHint:
        "Ao clicar em uma reserva ou fila, as ações reais aparecem aqui.",
      reservationSelected: "Reserva selecionada",
      seatAndOpen: "Sentar e abrir mesa",
      reactivateConfirmed: "Reativar como confirmada",
      waitlistSelected: "Fila selecionada",
      freeTables: "Mesas livres",
      callCustomer: "Chamar cliente",
      tableToDefine: "A definir no atendimento",
      updatingSuggestions: "Atualizando mesas sugeridas…",
      waitForecast: "Previsão de espera (min)",
    },
  },
} as const;
export default reservations;
