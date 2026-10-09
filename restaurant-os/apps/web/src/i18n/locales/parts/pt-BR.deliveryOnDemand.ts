/*
 * Parte "deliveryOnDemand" do catalogo pt-BR: o texto dos paineis da
 * Central de Entregas que so existem SOB DEMANDA (Entregas V3, 5.6,
 * 28/09/2026).
 *
 *  - `delivery.simulation.*` (o resto dele): o painel do ensaio de rota,
 *    "daqui ate onde?" (`RouteSimulationPanel`), que so abre depois que o
 *    operador escolhe um endereco na busca da Ilha.
 *  - `delivery.dispatchPresence.*`: a recusa do despacho pela corrida
 *    anterior (`DispatchPresenceConfirm`) — "<Nome> ja voltou para a loja?" e
 *    o "ainda na rua" —, que so existe depois de um 409 do despacho.
 *
 * O cadastro do entregador tambem espera esta parte: messages, privacy e
 * form, exceto os tres rotulos de veiculo usados pelo cartao da corrida.
 * Desde 09/10/2026 tambem o resto do painel da equipe (`CourierOperationsModal`):
 * titulo e abas, `team` (menos `available`, que a doca desenha), `summary` e a
 * regua de `pay` (menos `missing`, `fixAction` e `reasons`, lidos pela doca,
 * pelo cartao do link e pela linha do repasse).
 * Cada superficie tem seu chunk, e o texto chega com ele
 * (`withLocalePart("deliveryOnDemand")` nas fronteiras de
 * RoutesDeliveries.tsx). A rota `/app/delivery` esta a centesimos do teto de
 * 400 KiB de script (check-web-bundle-budget.mjs) e nao paga, na abertura,
 * frase de painel que so abre com um gesto ou uma recusa. Reutilizar esta
 * parte evita um carregador adicional no chunk de entrada; cada painel
 * traz o texto das outras superficies somente quando alguem o abre.
 *
 * FICAM na parte `delivery`:
 *  - de `simulation`, as quatro chaves que a ROTA le: `measuring` e `error`
 *    (a Ilha, enquanto busca) e `courierPay`/`courierPick` (a linha do
 *    repasse, `RouteSimulationPay`, que e estatica);
 *  - as duas frases de `operatorErrors.codes` do despacho (o toast), onde o
 *    5.1 as pos: sao a reserva quando o chunk da recusa nao chega, e a pt-BR e
 *    a MESMA frase do servidor.
 * A fusao deep do i18next junta as metades na mesma arvore, como na parte
 * `ifoodDriver`.
 *
 * A HONESTIDADE DA COPIA da recusa: confirmar registra SO que a pessoa esta
 * na loja. O servidor grava a presenca na corrida anterior e nada de
 * dinheiro; o acerto daquela corrida continua no Recolher, e a tela diz isso
 * antes do toque.
 */
const ptBRDeliveryOnDemand = {
  delivery: {
    // Exclusive registration copy arrives with CourierOperationsModal.
    couriers: {
      ledger: {
        title: "Livro de entregas",
        subtitle: "Rastreabilidade financeira e operacional por pedido",
        records_one: "{{count}} registro",
        records_other: "{{count}} registros",
        deliveriesCount_one: "{{count}} entrega",
        deliveriesCount_other: "{{count}} entregas",
        colOrder: "Pedido",
        colTimeToCustomer: "Tempo até cliente",
        colPayment: "Pagamento",
        colReceivedChange: "Recebido / troco",
        colOutReturn: "Ida / volta",
        colSla: "SLA",
        colReturn: "Retorno",
        linkedCash: "vinculado ao caixa",
        noCash: "sem caixa vinculado",
        changeSuffix: "{{value}} troco",
        totalKm: "{{km}} km total",
        onTime: "No prazo",
        lateFem: "Atrasada",
        returnConfirmed: "Confirmado",
        returnPending: "Pendente",
      },
      pay: {
        legend: "Como este entregador ganha",
        model: "Forma de pagamento",
        models: {
          unset: "Ainda não definido",
          fixed: "Valor fixo por entrega",
          perKm: "Por quilômetro rodado",
          perZone: "Por faixa de distância",
          percent: "Percentual da taxa",
        },
        fixed: "Valor por entrega",
        perKm: "Valor por km rodado, ida e volta",
        percent: "Percentual da taxa cobrada do cliente (%)",
        zone: "Faixa {{numero}}",
        /* Valor que NAO e o total do periodo: parte das entregas ficou sem
           calculo, e o rotulo diz isso ao lado do numero. */
        partial: "Parcial",
        percentEmpty: "Informe o percentual da taxa de entrega.",
        percentFormat: "Use apenas números no percentual (ex.: 12,5).",
        percentRange: "O percentual precisa ficar entre 0 e 100.",
        zonesHint:
          "Um valor por faixa, na mesma ordem das faixas de entrega da filial.",
      },
      messages: {
        updated: "Cadastro atualizado.",
        created: "Entregador cadastrado.",
        /* Cadastrar sem regua e decisao legitima do dono; repetir a mensagem
           de sucesso de um cadastro completo e que escondia a pendencia. */
        savedNoPay:
          "Salvo — mas falta definir como esta pessoa é paga. Sem isso o acerto do período não calcula.",
        saveError: "Não foi possível salvar.",
        updateError: "Não foi possível atualizar.",
        statusError: "Não foi possível alterar o status.",
      },
      form: {
        editTitle: "Editar cadastro",
        newTitle: "Novo entregador",
        subtitle: "Dados operacionais e de identificação.",
        name: "Nome completo",
        phone: "Telefone",
        vehicle: "Veículo",
        plate: "Placa",
        document: "Documento",
        notes: "Observações",
        photo: "Foto (link)",
        photoHint: "https://… link direto da imagem",
        photoBroken:
          "Não consegui carregar essa imagem. Confira se o link abre a foto direto no navegador.",
        cancel: "Cancelar",
        saveChanges: "Salvar alterações",
        register: "Cadastrar",
      },
      privacy: {
        title: "Direitos do titular",
        body: "O entregador não tem login aqui, então o pedido dele é exercido pelo restaurante — e por isso as duas ações pedem o motivo por escrito.",
      },
      // O painel da equipe e o resumo do periodo (09/10/2026): so
      // CourierOperationsModal os le, e o modal chega com esta parte.
      description: "Operação de última milha",
      title: "Entregadores",
      closeAria: "Fechar",
      tabsAria: "Seções de entregadores",
      tabTeam: "Equipe e cadastro",
      tabSummary: "Resumo por período",
      team: {
        title: "Equipe cadastrada",
        people_one: "{{count}} pessoa",
        people_other: "{{count}} pessoas",
        loading: "Carregando equipe...",
        loadError: "Não foi possível carregar a equipe de entregadores.",
        countUnknown: "Equipe não carregada",
        noContact: "Sem placa/telefone",
        activeCount_one: "{{count}} ativa",
        activeCount_other: "{{count}} ativas",
        inactive: "Cadastro inativo",
        onRoute: "Em rota",
        offline: "Offline",
        edit: "Editar",
        goOffline: "Ficar offline",
        goAvailable: "Ficar disponível",
        deactivate: "Inativar",
        activate: "Ativar",
      },
      summary: {
        period: "Período",
        today: "Hoje (00h até agora)",
        closed: "fechado",
        open: "aberto",
        loadingPeriod: "Carregando período...",
        periodUnavailable: "Período indisponível",
        loadError: "Não foi possível carregar o resumo do período.",
        insightKicker: "Sinapse · decisão explicável",
        kpiCouriers: "Motoboys operando",
        kpiDelivered: "Entregas concluídas",
        kpiGross: "Vendas entregues",
        kpiReceived: "Recebido no caixa",
        kpiFees: "Taxas de entrega",
        kpiKmOut: "KM de ida",
        kpiKmReturn: "KM de retorno",
        kpiKmTotal: "KM total",
        kpiAwaitingReturn: "Retornos pendentes",
        kpiReconciliation: "Diferença a conciliar",
        colCourier: "Entregador",
        colDeliveries: "Entregas",
        colSales: "Vendas",
        colReceived: "Recebido",
        colRoundTrip: "Ida + volta",
        colAvgTime: "Tempo médio",
        colOnTime: "No prazo",
        colPay: "A pagar",
        /*
         * O TOTAL SOZINHO PARECERIA FECHADO.
         *
         * `pendentes` conta as entregas que ficaram SEM valor — regua do
         * entregador nao definida, rota ainda nao medida — e os motivos vem do
         * servidor, em portugues, no `title`. Esconder isso faria o dono pagar
         * por um numero incompleto achando que era o total.
         */
        payCounted_one: "{{count}} entrega contada",
        payCounted_other: "{{count}} entregas contadas",
        payPending_one: "{{count}} entrega sem valor",
        payPending_other: "{{count}} entregas sem valor",
        colPending: "Pendências",
        dispatches_one: "{{count}} saída",
        dispatches_other: "{{count}} saídas",
        feesSuffix: "{{value}} taxas",
        differenceSuffix: "{{value}} diferença",
        kmBreakdown: "{{out}} ida · {{ret}} volta",
        lates_one: "{{count}} atraso",
        lates_other: "{{count}} atrasos",
        pendingBreakdown: "{{settlement}} baixa · {{returns}} retorno",
        pendingMoney: "{{amount}} na rua",
      },
    },
    simulation: {
      badge: "Ensaio",
      title: "Daqui até onde?",
      closeAria: "Fechar o ensaio",
      from: "Da loja",
      to: "Até",
      measuredByStreet: "Medido pelas ruas",
      measuredStraight: "Medido em linha reta",
      notMeasured: "Não medido",
      eta: "Tempo de viagem",
      minutes: "{{count}} min",
      fee: "Taxa do cliente",
      radius: "Raio de {{max}} km",
      noEta:
        "Sem tempo honesto para prometer: a rota não foi medida pelas ruas.",
      noTrace: "Sem o traço da rua, o mapa marca só o destino.",
      noFee: "Sem medição não há taxa a cotar.",
      again: "Tentar de novo",
      createsNothing:
        "Isto é só um ensaio: nada foi criado, nada foi cobrado, ninguém foi despachado.",
    },
    dispatchPresence: {
      /** Quando a entrega nao traz o nome: sempre no inicio da frase. */
      someone: "O entregador",
      question: "{{name}} já voltou para a loja?",
      note: "Confirmar registra só que a pessoa está aqui na loja, e nenhum dinheiro é recebido. O acerto da corrida anterior continua no Recolher.",
      confirm: "Confirmar presença e despachar",
      notNow: "Agora não",
      runActive_one:
        "{{name}} ainda está na rua com {{count}} parada aberta. Conclua ou cancele essa parada antes de despachar de novo.",
      runActive_other:
        "{{name}} ainda está na rua com {{count}} paradas abertas. Conclua ou cancele essas paradas antes de despachar de novo.",
      gotIt: "Entendi",
    },
  },
} as const;

export default ptBRDeliveryOnDemand;
export type PtBRDeliveryOnDemandResource = typeof ptBRDeliveryOnDemand;
