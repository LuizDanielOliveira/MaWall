/*
 * Parte "delivery" do catalogo pt-BR.
 *
 * Vive fora do nucleo porque so aparece atras de uma unica fronteira lazy, a
 * Central de Rotas (`/app/delivery`): estes ramos so sao lidos pelos arquivos
 * de `components/delivery/` que aquela rota monta. Quem carrega a rota carrega
 * a parte junto (`withLocalePart("delivery")`), entao nenhum componente chega
 * a renderizar com chave crua.
 *
 * O NAMESPACE FICA DIVIDIDO. `delivery.address`, `delivery.location` e
 * `delivery.new` continuam no nucleo porque Configuracoes
 * (DeliveryLocationCard) e Pedidos (NewDeliveryModal, AddressPicker) os leem
 * fora desta fronteira; `delivery.status` e pequeno e generico. A fusao
 * deep do i18next junta as duas metades na mesma arvore.
 *
 * POR QUE SAIU DO NUCLEO em 27/09/2026. O nucleo e baixado por TODA rota do
 * painel, e Entregas V2 levou a ele centenas de chaves que so a Central le. O
 * gate de script por rota (teto de 400 KiB, que nao sobe) marcava settings
 * 399,32, delivery 398,54 e orders 375,51 KiB: a proxima chave de qualquer
 * tela reprovaria Configuracoes.
 */
const ptBRDelivery = {
  delivery: {
    ifoodDriver: {
      kicker: "Sob Demanda",
      rowCta: "Entregador iFood",
      closeAria: "Fechar o painel do entregador do iFood",
      loading: "Consultando o estado do entregador…",
      loadError: "Não foi possível ler o estado do entregador agora.",
      retry: "Tentar novamente",
      quoteIntro:
        "Consulte preço e prazo antes de chamar. A cotação vale por poucos minutos e nada é solicitado até você confirmar.",
      quoteCta: "Consultar preço e prazo",
      quoting: "Consultando…",
      quoteError: "Não foi possível cotar agora.",
      quoteAgain: "Cotar de novo",
      quoteFee: "Taxa da entrega",
      quoteEta: "Prazo estimado",
      quoteValidFor: "Cotação válida por {{seconds}} s.",
      quoteNoExpiry: "O parceiro não informou validade para esta cotação.",
      quoteExpired: "Cotação vencida. Cote de novo antes de confirmar.",
      confirmCta: "Chamar entregador iFood",
      requesting: "Solicitando…",
      requestError: "Não foi possível solicitar o entregador.",
      requestQuoteMismatch:
        "A cotação mudou desde que apareceu na tela. Cote de novo antes de chamar.",
      requestQuoteRequired:
        "Cote o frete do iFood antes de chamar o entregador.",
      requestNoConnection:
        "A conexão usada na cotação não está mais ativa nesta filial.",
      requestNotQuotable:
        "Só entrega pendente ou atribuída pode receber entregador do iFood.",
      requestExternalDeliveryMissing:
        "Esta versão da integração não registra pedido externo no iFood, então uma entrega criada aqui ainda não vira Sob Demanda.",
      requestRefused:
        "O iFood recusou o pedido de entregador. Ninguém foi acionado — dá para tentar de novo ou usar a sua equipe.",
      requestUnconfirmed:
        "Não deu para confirmar com o iFood se o entregador foi acionado. PODE haver um a caminho: aguarde este painel atualizar antes de despachar a sua equipe.",
      requestAlreadyLive:
        "Esta entrega já tem um pedido de entregador do iFood em andamento.",
      requestOwnCourier:
        "Esta entrega já está com um entregador da casa. Tire a atribuição antes de chamar o iFood.",
      unconfirmedTitle: "Sem confirmação do iFood",
      searchingTitle: "Procurando entregador",
      searchingBody:
        "O iFood aceitou o pedido e está procurando alguém. Isso ainda não garante entregador — este painel muda sozinho quando alguém aceitar.",
      assignedTitle: "Entregador a caminho",
      assignedBody: "Um entregador do iFood assumiu esta entrega.",
      failedTitle: "Nenhum entregador assumiu",
      failedNoReason: "O iFood não informou o motivo.",
      cancelledTitle: "Entregador cancelado",
      cancelledBody:
        "O pedido do cliente continua de pé; só o entregador do iFood foi dispensado.",
      feeLabel: "Taxa",
      feeUnknown: "Não informada",
      etaLabel: "Prazo",
      etaValue: "{{minutes}} min",
      etaUnknown: "Não informado",
      safeLabel: "Safe Delivery",
      safeUnknown: "Sem leitura",
      trackingLabel: "Link de rastreio do cliente",
      trackingCopy: "Copiar link",
      trackingCopied: "Copiado",
      trackingHint: "Mande este link ao cliente para ele acompanhar a entrega.",
      cancelCta: "Cancelar entregador",
      cancelConfirmBody:
        "Cancelar dispensa apenas o entregador do iFood. O pedido do cliente continua de pé e você pode chamar de novo ou usar a sua equipe.",
      cancelConfirmCta: "Sim, cancelar entregador",
      cancelBack: "Voltar",
      cancelling: "Cancelando…",
      cancelError: "Não foi possível cancelar o entregador.",
      registerAndConfirmCta: "Registrar no iFood e chamar entregador",
      registeredTitle: "Pedido registrado no iFood",
      registeredBody:
        "O pedido já existe no iFood, mas NÃO há entregador nesta entrega. Para tentar de novo, chame o entregador por aqui — registrar outra vez faria o cliente virar dois pedidos lá dentro.",
      unconfirmedRegisterTitle: "Registro sem confirmação do iFood",
      externalTitle: "Pedido no iFood",
      externalIntro:
        "Esta entrega nasceu aqui e ainda não existe no iFood. Para chamar o entregador é preciso registrar o pedido lá, e o iFood exige o endereço em campos separados.",
      externalReference: "Endereço da entrega: {{address}}",
      externalNeedQuote:
        "Consulte preço e prazo primeiro: é a cotação que abre o registro deste pedido.",
      externalBlocked:
        "Complete os dados do pedido acima para liberar a chamada do entregador.",
      externalSave: "Salvar dados do pedido",
      externalSaving: "Salvando…",
      externalSaveError: "Não foi possível salvar os dados do pedido.",
      externalInvalid:
        "Alguns campos não estão em formato utilizável e nada foi salvo:",
      externalReady: "Vai para o iFood como: {{address}} · {{phone}}",
      externalEdit: "Editar",
      errorReason: "Motivo do iFood: {{reason}}",
      externalIncomplete:
        "Faltam dados obrigatórios da entrega para registrar o pedido no iFood. Complete os campos marcados acima.",
      externalRefused:
        "O iFood recusou o registro do pedido. Nenhum pedido foi criado lá: corrija o dado apontado e tente de novo.",
      externalUnconfirmed:
        "Não deu para confirmar se o pedido foi registrado no iFood. PODE existir um pedido lá: confira no Portal do iFood antes de tentar de novo, senão o mesmo cliente vira dois pedidos.",
      externalAlreadyDone:
        "Este pedido já foi registrado no iFood; os dados enviados não mudam mais.",
      field: {
        street: "Rua",
        number: "Número",
        complement: "Complemento",
        district: "Bairro",
        city: "Cidade",
        state: "UF",
        postalCode: "CEP",
        phone: "Telefone do cliente",
      },
      gap: {
        CUSTOMER_NAME: "A entrega está sem o nome do cliente.",
        PHONE: "Telefone do cliente inválido: o iFood exige DDD e número.",
        STREET: "Falta o nome da rua.",
        NUMBER: "Falta o número do endereço (use S/N quando não houver).",
        DISTRICT:
          "Falta o bairro. O iFood exige bairro; sem ele o entregador vai para a rua certa do bairro errado.",
        CITY: "Falta a cidade.",
        STATE: "Falta a UF, com duas letras.",
        POSTAL_CODE: "Falta o CEP, com oito dígitos.",
        COORDINATES:
          "A entrega está sem coordenadas. Corrija o endereço na Central de Rotas antes de chamar o iFood.",
        ITEMS: "A entrega está sem itens.",
        ITEM_PRICE:
          "Os itens desta entrega estão sem preço. O iFood cobra o valor de cada item, e ele só existe quando a entrega está ligada a um pedido.",
        MERCHANT_FEE:
          "Esta entrega está sem taxa de entrega registrada. Configure o endereço da loja e as zonas de entrega para a taxa ser calculada.",
      },
      unavailable: {
        NO_COVERAGE: "Endereço fora da área atendida pelo iFood.",
        ORDER_STATUS_INVALID:
          "Este pedido não está em um estado que aceite entregador do iFood agora.",
        ADAPTER_WITHOUT_SHIPPING:
          "Esta versão da integração não fala Sob Demanda com o iFood.",
        CHANNEL_SHIPPING_PROVIDER_ERROR: "O iFood não conseguiu cotar agora.",
        QUOTE_MALFORMED:
          "O iFood respondeu a cotação em um formato que não dá para ler.",
        QUOTE_WITHOUT_ID:
          "O iFood cotou sem devolver o código da cotação — sem ele não dá para chamar o entregador.",
        IFOOD_SHIPPING_FORBIDDEN:
          "O módulo Sob Demanda não está habilitado neste aplicativo do Portal.",
        IFOOD_QUOTE_INVALID:
          "A cotação foi pedida sem o identificador do pedido no iFood.",
        IFOOD_QUOTE_COORDINATES_INVALID:
          "Esta entrega está sem coordenadas válidas. Corrija o endereço antes de cotar.",
        IFOOD_QUOTE_FAILED: "O iFood recusou a cotação desta entrega.",
        IFOOD_QUOTE_MALFORMED:
          "O iFood respondeu a cotação em um formato que não dá para ler.",
        IFOOD_QUOTE_WITHOUT_ID:
          "O iFood cotou sem devolver o código da cotação — sem ele não dá para chamar o entregador.",
        IFOOD_CREDENTIALS_DISABLED:
          "As credenciais do iFood não estão configuradas nesta conexão.",
        IFOOD_AUTH_FAILED: "O iFood não autenticou esta conexão agora.",
        IFOOD_AUTH_INVALID: "O iFood recusou as credenciais desta conexão.",
        IFOOD_SECRET_INVALID:
          "O segredo desta conexão com o iFood está inválido.",
      },
      unavailableOther: "O iFood não cotou esta entrega: {{reason}}",
      pill: {
        QUOTED: "Cotado",
        REQUESTED: "Procurando",
        ASSIGNED: "Entregador iFood",
        FAILED: "Sem entregador",
        CANCELLED: "Cancelado",
      },
    },
    payment: {
      cash: "Dinheiro",
      credit: "Crédito",
      debit: "Débito",
      pix: "Pix",
      voucher: "Voucher",
      prepaid: "Pré-pago",
    },
    map: {
      lightPinsList: "Paradas fora do foco do mapa",
      styleStreets: "Ruas",
      styleNight: "Noite",
      styleSatellite: "Satélite",
      styleLight: "Claro",
      styleDark: "Escuro",
      zoneTooltip: "Até {{km}} km · {{fee}}",
      courierFallback: "Entregador",
      tagDelivery: "entrega",
      tagReturn: "retorno",
      /*
       * A MOTO PARADA POR RELATO DO MOTOBOY, e o motivo de ela estar parada.
       *
       * Estas três não descrevem o que a simulação acha: descrevem o carimbo
       * que o servidor gravou quando o motoboy tocou no link dele. Por isso
       * duas delas terminam em "confirmar" — a moto parou porque ele disse
       * que terminou, e quem fecha continua sendo o operador. Sem elas o
       * crachá mostraria a própria chave na tela.
       */
      tagArrived: "chegou",
      /*
       * O relato do motoboy e a entrega; o que falta e RECOLHER a corrida,
       * nao "confirmar" a parada (decisao de produto de 26/09/2026).
       */
      tagReportedDelivered: "entregue pelo motoboy",
      tagReportedReturn: "voltou · recolher",
      vehicleEnRouteAria: "{{courier}}, em rota para {{customer}}",
      vehicleReturningAria: "{{courier}}, retornando ao restaurante",
      /*
       * A POSIÇÃO REAL, quando ela chega fresca do servidor. O marcador não
       * tem seta: posição é um ponto, não um rumo — e o veículo simulado
       * daquele entregador sai do mapa enquanto ela vale.
       */
      tagLive: "ao vivo",
      courierLiveAria: "{{courier}}, posição ao vivo",
      mapboxLoading: "Carregando o mapa…",
      mapboxError:
        "Não foi possível carregar o mapa. Verifique o token público configurado.",
      kindAria: "Tipo de mapa",
      accessError:
        "Não foi possível carregar as ruas do mapa. Verifique o acesso do Mapbox.",
      kind: {
        operational: "Operação",
        operationalTitle: "Mapa completo do despacho",
        focus: "Foco",
        focusTitle: "Basemap recuado — só a operação salta aos olhos",
        satellite: "Satélite",
        satelliteTitle:
          "Imagem real para conferir telhado e acesso do endereço",
      },
    },
    routes: {
      dockTitle: "Entregas",
      dockSubtitle: "Da saída à chegada",
      sortLabel: "Ordenar",
      sortBackend: "Ordem da operação",
      sortUrgencyOption: "Maior urgência",
      mapOptions: "Opções do mapa",
      closeMapOptions: "Fechar opções do mapa",
      mapLayers: "Mostrar no mapa",
      mapAppearance: "Aparência",
      mapPerspective: "Perspectiva do mapa",
      mapPerspectiveFlat: "2D · Visão geral",
      mapPerspectiveTilted: "3D · Profundidade",
      mapPerspectiveHint:
        "Explore em 3D ou volte à visão geral. O tema acompanha o sistema.",
      mapMotion: "Visualização do trajeto",
      mapLegend: "Legenda",
      mapRefresh: "Atualizar entregas",
      mapMotionHint:
        "A velocidade altera apenas a animação, não a posição real nem o prazo.",
      clearCourierFilter: "Limpar filtro de entregador",
      noOrigin:
        "Esta filial ainda não tem coordenadas de origem. Rode o seed de entregas.",
      mapLayersAria: "Camadas do mapa",
      toggleDeliveredTitle: "Mostrar ou ocultar entregas concluídas",
      deliveredToggle: "Entregues",
      toggleZonesTitle: "Mostrar ou ocultar zonas de entrega",
      zonesToggle: "Zonas",
      recenterTitle: "Reenquadrar operação",
      recenter: "Centralizar",
      liveRoute: "rota ao vivo",
      liveTraffic: "trânsito ao vivo",
      etaEstimated: "ETA estimado",
      refresh: "Atualizar",
      simulation: "Simulação do trajeto",
      statPending: "pendentes",
      statDispatched: "em rota",
      statDeliveredToday: "entregues hoje",
      /*
       * O ROTULO SEGUE O NUMERO (17/09/2026).
       *
       * Este valor e `pendingValueCents`, e o servidor o soma SO sobre entregas
       * PENDING — sem entregador. O rotulo dizia "a caminho", que e o conjunto
       * oposto: o dono lia como dinheiro na rua e era dinheiro parado na
       * bancada. Depois dizia "aguardando saida", que tambem e mais do que o
       * dado: o contador "pendentes" ao lado conta PENDING + ASSIGNED (o que
       * ainda nao saiu), e a atribuida NAO entra nesta soma. O rotulo diz o
       * que o servidor soma: aguardando atribuicao.
       */
      statOnTheWay: "aguardando atribuição",
      intelTitle: "A Sinapse recomenda",
      lateEntry: "Entrega",
      lateOverdue: "atrasou",
      latePrioritize: "— priorize.",
      batchTitle_one: "Agrupar {{count}} entrega",
      batchTitle_other: "Agrupar {{count}} entregas",
      suggested: "Sugerido: {{name}}",
      assignBatch: "Atribuir lote",
      couriersTitle: "Entregadores",
      summary: "Resumo",
      register: "Cadastrar",
      activeCount_one: "{{count}} ativa",
      activeCount_other: "{{count}} ativas",
      optimizeTitle: "Otimizar a rota deste entregador",
      optimize: "Otimizar",
      /*
       * AS TRÊS VISTAS DE TRABALHO (26/09/2026): "Saídas" (o que ainda não
       * saiu), "Na rua" (corridas em andamento) e "Recolher" (corridas que
       * voltaram ou estão para voltar). "Entregues" é histórico do dia. São
       * agrupamentos sobre os eixos do domínio, não estados novos.
       */
      pendingSection: "Saídas",
      emptyPending: "Fila limpa — nada esperando saída",
      /*
       * O MAPA E A TELA (17/09/2026): os textos do vidro que flutua sobre o
       * mapa — contadores, dock, abas, fichas dos entregadores. Os tempos
       * relativos vem da diferenca entre o relogio da tela e o carimbo do
       * servidor (`placedAt`, `dispatchedAt`), como sempre.
       */
      countersAria: "Resumo do dia",
      dockAria: "Despacho",
      dockExpand: "Abrir a fila",
      dockCollapse: "Recolher a fila",
      tabsAria: "Vistas de trabalho da doca",
      tabDispatched: "Na rua",
      tabCollect: "Recolher",
      tabDelivered: "Entregues",
      couriersOnStreet_one: "{{count}} na rua",
      couriersOnStreet_other: "{{count}} na rua",
      couriersAvailable_one: "{{count}} disponível",
      couriersAvailable_other: "{{count}} disponíveis",
      courierFilterTitle: "Mostrar só as entregas de {{name}}",
      courierFilterOptimizeTitle:
        "Mostrar só as entregas de {{name}} e otimizar a rota",
      waitedFor_one: "há {{count}} min",
      waitedFor_other: "há {{count}} min",
      justNow: "agora",
      dispatchedAgo_one: "saiu há {{count}} min",
      dispatchedAgo_other: "saiu há {{count}} min",
      dispatchCta: "Saiu",
      emptyActive: "Nenhuma corrida na rua agora.",
      emptyCollect: "Nenhuma corrida para recolher agora.",
      emptyDelivered: "Nenhuma entrega concluída hoje ainda.",
      selectDeliveryAria: "Selecionar entrega {{code}} de {{customer}}",
      /*
       * A PARADA DENTRO DA CORRIDA (26/09/2026). Estas quatro chaves já eram
       * lidas pela linha ativa desde o incremento anterior e não existiam em
       * catálogo nenhum: o leitor de tela ouvia a chave crua.
       */
      selectRunStopAria:
        "Selecionar entrega {{code}} de {{customer}} — parada {{index}} de {{total}} de {{courier}}",
      runStepTitle: "Parada {{index}} de {{total}} da corrida de {{courier}}",
      runStepAria: "parada {{index}} de {{total}}",
      runStepLeadAria: "parada {{index}} de {{total}} — a moto está aqui",
      courierPlaceholder: "Entregador…",
      assign: "Atribuir",
      moreActions: "Mais ações",
      assignAria: "Escolher entregador para a entrega {{code}}",
      noCourier: "sem entregador",
      searchPlaceholder: "Buscar pedido, cliente ou bairro",
      searchAria: "Buscar entrega",
      sortUrgency: "Mais atrasadas",
      sortUrgencyTitle: "Ordenar pelo maior atraso em relação ao prazo",
      emptyFiltered:
        "Nenhuma entrega com esse filtro. Limpe a busca para ver a fila inteira.",
      groupAvailable: "Disponíveis",
      groupOnRoute: "Já em rota",
      reassign: "Trocar",
      reassignTitle: "Trocar o entregador desta entrega",
      reassignAria: "Novo entregador para a entrega {{code}}",
      reassignConfirm: "Confirmar troca",
      reassignReason: "Motivo da troca",
      reassignReasonAria: "Motivo da troca de entregador na entrega {{code}}",
      unassign: "Tirar",
      unassignTitle: "Tirar o entregador e devolver à fila de pendentes",
      cancel: "Desistir",
      cancelTitle:
        "Desistir desta entrega — ela sai da fila e o motivo fica registrado",
      cancelReason: "Por que esta entrega não vai?",
      cancelReasonAria: "Motivo para desistir da entrega {{code}}",
      cancelConfirm: "Desistir da entrega",
      cancelBack: "Voltar",
      cancelError: "Não foi possível desistir desta entrega.",
      /*
       * O CÓDIGO DA PORTA VISTO DA DOCA (19/09/2026).
       *
       * A exigência nasce no despacho (o servidor sorteia seis dígitos quando
       * o motoboy vai receber acima do limite na porta, ou quando o sistema
       * não sabe quanto ele vai receber), o cliente lê o número no rastreio
       * público e o entregador o digita no Portal. Até aqui a Central não dizia
       * nada — e o operador atendia o telefone de um motoboy travado na porta
       * sem entender por que o "Entreguei" dele não passava.
       *
       * NENHUMA DESTAS FRASES CARREGA O CÓDIGO, e nenhuma delas pode carregar:
       * ele é o segredo que a porta prova, e quem o lê é o cliente.
       *
       * `codeWaiting` é o que o selo diz quando o servidor NÃO manda motivo.
       * Ela existe para que a tela possa admitir que não sabe, em vez de
       * escolher um dos dois motivos no chute.
       */
      codeWaiting: "Espera o código do cliente na porta",
      codeReasonHighValue: "Espera o código · valor alto na porta",
      codeReasonUnknownValue: "Espera o código · valor desconhecido",
      codeAttempts_one: "resta {{count}} tentativa",
      codeAttempts_other: "restam {{count}} tentativas",
      /*
       * NÃO diz "tente de novo" — seria mentira, e o motoboy ficaria tentando
       * na calçada. A saída é a loja, e a frase é só isso.
       */
      codeLocked:
        "As tentativas acabaram: o entregador não consegue mais tentar. Só a loja libera esta entrega.",
      codeWaive: "Liberar sem código",
      codeWaiveTitle:
        "Seguir sem a conferência do código da porta — o motivo fica registrado com seu nome",
      codeWaiveReason: "Por que esta entrega segue sem o código?",
      codeWaiveReasonAria:
        "Motivo para liberar a entrega {{code}} sem o código da porta",
      codeWaiveConfirm: "Liberar a entrega",
      codeWaiveError: "Não foi possível liberar esta entrega sem o código.",
      /*
       * AS RECUSAS PASSAM A APARECER (17/09/2026).
       *
       * As cinco mutações desta tela nasceram sem `onError`: o operador tocava,
       * o botão voltava ao normal e nada era dito. Estes textos são a ÚLTIMA
       * linha — `operatorErrorMessage` prefere o código do servidor e depois a
       * frase dele; só cai aqui quando o erro não trouxe nem um nem outro.
       */
      assignError: "Não foi possível atribuir o entregador.",
      reassignError: "Não foi possível trocar o entregador.",
      unassignError: "Não foi possível tirar o entregador.",
      dispatchError: "Não foi possível despachar a entrega.",
      returnError: "Não foi possível confirmar o retorno.",
      optimizeError: "Não foi possível otimizar a rota.",
      reassignCancel: "Manter",
      focus: "Ver no mapa",
      focusTitle: "Focar a entrega {{code}} no mapa e na lista",
      batchAllOk_one: "{{count}} entrega atribuída.",
      batchAllOk_other: "{{count}} entregas atribuídas.",
      batchPartial:
        "{{assigned}} de {{total}} atribuídas — {{failed}} falharam: {{reasons}}",
      notice: "Avisar cliente",
      noticeTitle:
        "Abre o WhatsApp deste aparelho com a mensagem pronta. Nada é enviado sozinho.",
      noticeHello: "Olá, {{name}}!",
      noticePreparing: "Seu pedido {{code}} está em preparo.",
      noticeDispatched: "Seu pedido {{code}} saiu para entrega.",
      noticeEta_one: "Chega em cerca de {{count}} minuto.",
      noticeEta_other: "Chega em cerca de {{count}} minutos.",
      mapDegraded: "Mapa simplificado: o serviço de mapas não respondeu.",
      mapRetry: "Tentar mapa completo",
      reachToggle: "Alcance real",
      reachToggleTitle:
        "Área alcançável em 10, 20 e 30 minutos dirigindo pelas ruas, com trânsito",
      reachLegend: "alcance 10/20/30 min",
      reachLoading: "Calculando o alcance real…",
      reachError: "Não foi possível calcular o alcance real agora.",
      reachUnavailable:
        "Alcance real indisponível: o servidor está sem chave de roteirização.",
      reachNoEngine: "Alcance real só aparece no mapa completo.",
      timerArrived: "chegou",
      timerEta_one: "em {{count}} min",
      timerEta_other: "em {{count}} min",
      /*
       * O ETA VENCIDO NÃO É UMA CHEGADA.
       *
       * "chegou ao destino" acima nasce de `arrivedAt`, o carimbo que o
       * servidor grava (com lat/lng) quando o motoboy toca "Cheguei". Quando
       * o tempo prometido acaba e carimbo nenhum chegou, o cronômetro só pode
       * dizer que passou da hora prevista: a simulação tinge o tom, nunca
       * afirma que alguém chegou.
       */
      timerEtaSpent: "passou da hora",
      /*
       * A VOLTA VENCIDA NAO E UMA VOLTA. Este rótulo era "voltou": o relógio
       * da tela afirmava presença na loja quando só o tempo medido tinha
       * acabado. Presença é `returnedAt` (o recolhimento) ou o relato do
       * motoboy; o cronômetro só sabe que a previsão passou.
       */
      timerReturnSpent: "volta prevista passou",
      timerReturnEta_one: "volta em {{count}} min",
      timerReturnEta_other: "volta em {{count}} min",
      /*
       * A ESPERA DA PENDENTE E MEDIDA DE `placedAt` — dado real do servidor.
       * O relogio simulado do ETA nunca produz atraso (o entregador simulado
       * chega sempre na hora), entao este e o unico tempo honesto que uma
       * entrega parada tem para mostrar.
       */
      pendingFor_one: "pendente há {{count}} min",
      pendingFor_other: "pendente há {{count}} min",
      legendLongWait: "esperando há muito",
      bandCountFiltered: "{{shown}} de {{total}}",
      statFilterTitle: "Filtrar a lista por este estado",
      chooseRoute: "Escolher rota",
      /*
       * A BAIXA E O RETORNO POR PARADA VIRARAM EXCEÇÃO (26/09/2026). No
       * caminho normal o operador recolhe a CORRIDA inteira, num clique; estes
       * dois botões vivem só no inspetor, atrás de "Mais", para o caso raro
       * em que uma parada precisa acertar ou registrar retorno sozinha.
       */
      deliver: "Acertar só esta parada",
      confirmReturn: "Registrar retorno desta parada",
      /*
       * O RELATO DO MOTOBOY (18/09/2026) — todo rótulo abaixo nasce de um
       * campo do servidor, nunca de simulação e nunca do relógio do tablet.
       *
       * "Entregue pelo motoboy" é `courierReportedDeliveredAt`: ele disse que
       * entregou, e desde 26/09/2026 a ação que fecha o dinheiro é RECOLHER A
       * CORRIDA, não confirmar a parada — por isso a frase perdeu o
       * "· confirmar". "Chegou ao cliente" é `arrivedAt`, o carimbo do
       * "Cheguei" no portal — ele não pede nada do operador, só conta onde a
       * moto está, e por isso perde para "entregue pelo motoboy" no mesmo
       * cartão. "Previsto" é `returnDueAt`. "Atrasado" só existe com
       * `returnLate`, que o servidor decide no relógio dele — a tela não
       * subtrai datas para inventá-lo.
       */
      courierReportedDelivered: "Entregue pelo motoboy",
      courierReportedArrived:
        "Chegou ao cliente {{time}} · relatado pelo motoboy",
      courierReportedReturn: "Motoboy disse que voltou",
      returnLate: "Retorno atrasado",
      returningDue: "Retorno estimado {{time}}",
      bandReturnLate_one: "{{count}} atrasado",
      bandReturnLate_other: "{{count}} atrasados",
      courierLive: "ao vivo",
      courierLiveTitle: "{{name}} está compartilhando a posição pelo portal",
      /*
       * A IDADE DA POSIÇÃO TROCA DE UNIDADE — 20/09/2026, foto do dono.
       *
       * A ficha dizia "última posição há 244 min" e "há 387 min". Passados
       * uns sessenta minutos o número para de informar e vira conta de
       * cabeça: ninguém lê 387 e pensa "seis horas e meia". O fato é o
       * mesmo; o que muda é a unidade em que uma pessoa o diz.
       *
       * Acima de um dia a ficha para de contar horas: "há 2 d" é tudo o que
       * ainda significa alguma coisa sobre onde alguém esteve.
       */
      courierLastPosition_one: "última posição há {{count}} min",
      courierLastPosition_other: "última posição há {{count}} min",
      courierLastPositionHours_one: "última posição há {{count}} h",
      courierLastPositionHours_other: "última posição há {{count}} h",
      courierLastPositionDays_one: "última posição há {{count}} d",
      courierLastPositionDays_other: "última posição há {{count}} d",
      /*
       * QUALIDADE DO MAPA POR APARELHO (26/09/2026): preferência local, não
       * regra de negócio. "Automático" deixa o motor decidir pelo aparelho;
       * "Leve" reduz efeitos para manter a fluidez num tablet fraco.
       */
      mapQuality: "Desempenho do mapa",
      mapQualityAuto: "Automático",
      mapQualityFull: "Completo",
      mapQualityLite: "Leve",
      mapQualityHint:
        "Automático escolhe pelo aparelho; Leve reduz efeitos e mantém o mapa fluido.",
      mapQualityLiteActive: "Modo leve ativo neste aparelho.",
    },
    /*
     * A SINAPSE NA DOCA (26/09/2026): a sugestão de saída calculada no
     * servidor. Nenhuma frase aqui afirma o que a conta não trouxe: a fonte
     * da matriz e o que faltou aparecem sempre; qualidade desconhecida é
     * "sem dado", nunca "ok"; "Preparar despacho" não despacha.
     */
    sinapse: {
      aria: "Sugestão de saída da Sinapse",
      eyebrow: "A Sinapse sugere",
      departNow_one: "Sair agora com {{courier}} · {{count}} pedido",
      departNow_other: "Sair agora com {{courier}} · {{count}} pedidos",
      departAt_one: "Sair às {{time}} com {{courier}} · {{count}} pedido",
      departAt_other: "Sair às {{time}} com {{courier}} · {{count}} pedidos",
      departWhenReady_one:
        "Sair com {{courier}} quando ficar pronto · {{count}} pedido",
      departWhenReady_other:
        "Sair com {{courier}} quando ficar pronto · {{count}} pedidos",
      noCourier: "Sem entregador disponível",
      courierFallback: "entregador",
      stopFallback: "pedido fora do instantâneo",
      customerFallback: "cliente não informado",
      waitingTitle: "aguardando:",
      waitingItem: "{{code}} · pronto ~{{time}}",
      waitingItemNoTime: "{{code}} · sem previsão de prontidão",
      matrix: {
        provider: "matriz: roteirizador",
        estimate: "matriz: estimada",
        mixed: "matriz: mista",
      },
      withoutReadyAt_one: "{{count}} parada sem prontidão",
      withoutReadyAt_other: "{{count}} paradas sem prontidão",
      withoutPromise_one: "{{count}} parada sem promessa",
      withoutPromise_other: "{{count}} paradas sem promessa",
      missingArcs_one: "{{count}} trecho sem medida",
      missingArcs_other: "{{count}} trechos sem medida",
      noPlanData: "sem plano do servidor",
      planStatus: {
        FEASIBLE: "plano viável",
        PARTIAL: "plano parcial",
        INFEASIBLE: "plano inviável",
      },
      missing: "Sem dado: {{list}}",
      viewPlan: "Ver plano",
      planStop: "{{index}}. {{code}} · {{customer}}",
      planArrive: "chegada ~{{time}}",
      planArriveUnknown: "chegada sem previsão",
      planLate: "atraso previsto {{minutes}} min",
      planLateUnknown: "atraso sem previsão",
      planOnTime: "sem atraso previsto",
      quality: {
        low: "baixa",
        attention: "atenção",
        high: "alta",
        unknown: "sem dado",
      },
      qualityLabel: "confiança da previsão: {{quality}}",
      prepare: "Preparar despacho",
      notNow: "Agora não",
      reasonTitle: "Por que não agora?",
      reason: {
        KITCHEN_LATE: "cozinha atrasada",
        COURIER_BUSY: "entregador ocupado",
        CUSTOMER_TIME: "cliente pediu horário",
        OTHER: "outro",
      },
      closeReasons: "Fechar sem motivo",
      expired: "plano expirado, atualizando",
      alreadyAccepted: "Estas paradas já foram aceitas em outra sugestão",
      loadError: "Não foi possível carregar a sugestão de saída.",
      retry: "tentar de novo",
      actionError: "Não foi possível registrar a decisão.",
      // R2-B6: os motivos como codigo, traduzidos aqui; a hora vem formatada
      // no fuso da filial e os ids viram codigo do pedido/nome do motoboy.
      reasonCode: {
        WAIT_READY: "aguardando {{code}} (pronto ~{{time}})",
        WAIT_COURIER: "{{courier}} livre às {{time}}",
        COURIER_RETURN_OVERDUE:
          "{{courier}} devia voltar às {{time}} e segue em rota",
        COURIER_AVAILABILITY_UNKNOWN: "{{courier}} sem hora para ficar livre",
        READY_UNKNOWN: "{{code}} sem previsão de prontidão",
        ARC_ESTIMATED_one: "{{count}} trecho estimado",
        ARC_ESTIMATED_other: "{{count}} trechos estimados",
        ARC_MISSING:
          "sem tempo de viagem {{from}} → {{code}}: horários dali em diante não são estimativa",
        store: "loja",
        PREFIX_LOCKED_one: "{{count}} parada já feita mantida",
        PREFIX_LOCKED_other: "{{count}} paradas já feitas mantidas",
        TIME_BUDGET: "cálculo parou no limite de tempo",
        NO_COURIER: "nenhum entregador disponível",
        DEPART_NOW_one: "{{count}} pedido pronto e {{courier}} na loja",
        DEPART_NOW_other: "{{count}} pedidos prontos e {{courier}} na loja",
        STOP_UNPLACED: {
          CAPACITY: "{{code}} fora do plano: não cabe na carga",
          MAX_STOPS: "{{code}} fora do plano: limite de paradas por corrida",
          NOT_READY: "{{code}} fora do plano: não fica pronto a tempo",
          MISSING_ARC: "{{code}} fora do plano: sem tempo de viagem",
        },
      },
      missingStops: {
        truncated_one: "{{count}} parada acima do teto do cálculo",
        truncated_other: "{{count}} paradas acima do teto do cálculo",
        scheduled_one: "{{count}} agendada antes do preparo",
        scheduled_other: "{{count}} agendadas antes do preparo",
        partnerLogistics_one: "{{count}} com entregador do parceiro",
        partnerLogistics_other: "{{count}} com entregador do parceiro",
      },
    },
    /*
     * A DOCA DIZ O QUE SABE, COM A UNIDADE (26/09/2026). Contadores lêem a
     * mesma projeção que a lista ("3 corridas · 7 paradas", nunca "3 na rua"
     * solto); carregamento, vazio confirmado, dado velho e servidor fora do
     * ar são estados distintos, cada um com a própria frase — nunca um zero
     * no lugar de "ainda não sei".
     */
    dock: {
      countDepartures_one: "{{count}} saída",
      countDepartures_other: "{{count}} saídas",
      runsCount_one: "{{count}} corrida",
      runsCount_other: "{{count}} corridas",
      stopsCount_one: "{{count}} parada",
      stopsCount_other: "{{count}} paradas",
      countDelivered_one: "{{count}} entregue hoje",
      countDelivered_other: "{{count}} entregues hoje",
      loading: "Carregando operação",
      loadingHint: "Buscando o instantâneo das entregas…",
      loadError: "Não foi possível carregar a operação.",
      retry: "Tentar de novo",
      staleSince: "Dados de {{time}}",
      staleAge_one: "sem atualizar há {{count}} min",
      staleAge_other: "sem atualizar há {{count}} min",
      offline: "Sem conexão em tempo real",
      reconnect: "Reconectar",
      refresh: "Atualizar agora",
      commandsBlocked:
        "Servidor indisponível: os comandos voltam quando a conexão voltar.",
      newEntries_one: "{{count}} nova",
      newEntries_other: "{{count}} novas",
      newEntriesAction: "Reordenar",
      newEntriesTitle:
        "A ordem foi mantida enquanto você trabalha; toque para reordenar.",
    },
    /*
     * O MOTIVO DA FILA DE SAIDAS (27/09/2026, U04): cozinha e reserva, so
     * com fato do servidor. Nunca "pronto" por ausencia, nunca presenca do
     * motoboy.
     */
    queue: {
      kitchen: {
        ready: "Pronto para sair",
        readyAt: "Pronto para sair · pronto às {{time}}",
        inKitchen: "Na cozinha",
      },
      scheduled: "Agendado {{time}}",
    },
    /*
     * O CARTÃO DE CORRIDA (26/09/2026): uma moto, uma saída, N paradas, um
     * retorno, um recolhimento. Nenhuma frase aqui afirma presença, dinheiro
     * ou comprovante que o servidor não gravou.
     */
    run: {
      /* O plural é do catálogo (`count` = total de paradas), nunca um "s" colado. */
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
      more: "Mais",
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
        exceptions: "Exceções desta parada",
      },
      receipt: {
        title: "Recibo do recolhimento",
        short: "Recibo {{code}}",
        collectedBy: "Recebido por {{name}}",
        collectedAt: "em {{time}}",
        loading: "Carregando recibo…",
        error: "Não foi possível carregar o recibo.",
        view: "Ver recibo",
        recentTitle: "Recolhidas nesta sessão",
      },
    },
    /*
     * RECOLHER EM UMA AÇÃO (26/09/2026). O botão diz o compromisso e o valor
     * final; zero é "sem dinheiro em espécie"; sem forma de pagamento não há
     * número, há uma pergunta. Diferença registra o que entrou — nunca ajusta
     * receita. Caixa fechado não é erro: o retorno fica registrado e o acerto
     * espera. Conflito volta ao MESMO cartão, com o valor novo.
     */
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
      error: "Não foi possível recolher a corrida.",
      done: "Corrida recolhida",
      doneToast: "Corrida de {{courier}} recolhida · recibo {{code}}",
      pendingSettlement: "Retorno registrado · acerto pendente: {{reason}}",
      pendingReasonUnknown: "{{reason}}",
      apiUnavailable:
        "Sem conexão com o servidor: recolha quando a conexão voltar.",
    },
    /*
     * O PORTAL DO ENTREGADOR POR LINK (18/09/2026).
     *
     * O sistema não envia nada: monta o texto que o servidor preparou e abre o
     * WhatsApp DO OPERADOR. O link é a credencial do entregador — por isso
     * revogar pede confirmação, e por isso "Copiar link" só existe depois de
     * mandar (o token cru só sai na resposta de mandar).
     */
    courierLink: {
      title: "Portal do entregador",
      send: "Mandar pelo WhatsApp",
      sendTitle:
        "Abre o WhatsApp deste aparelho com o link do portal e a mensagem pronta. Nada é enviado sozinho.",
      sending: "Gerando o link…",
      sendAgain: "Mandar de novo pelo WhatsApp",
      dispatchedTo: "{{name}} saiu com esta entrega.",
      noPhone: "Sem telefone — cadastrar",
      noPhoneTitle:
        "{{name}} não tem telefone no cadastro. Abra a ficha para cadastrar e mandar o link.",
      blocked: "O navegador bloqueou a janela do WhatsApp.",
      openWhatsApp: "Abrir o WhatsApp",
      issueError: "Não foi possível gerar o link deste entregador.",
      active: "Link ativo até {{date}}",
      inactive: "Sem link ativo",
      lastSeen: "Último acesso {{when}}",
      neverSeen: "Ainda não abriu o portal",
      sentCount_one: "enviado {{count}} vez",
      sentCount_other: "enviado {{count}} vezes",
      neverSent: "nunca enviado",
      copy: "Copiar link",
      copied: "Link copiado.",
      copyError: "Não foi possível copiar. Mande de novo pelo WhatsApp.",
      revoke: "Revogar e gerar outro",
      revokeAsk:
        "Revogar invalida o link que está no celular de {{name}}. Ele só volta a relatar depois de receber outro.",
      revokeConfirm: "Revogar mesmo assim",
      revokeCancel: "Manter o link",
      revoked: "Link revogado. Mande outro pelo WhatsApp.",
      revokeError: "Não foi possível revogar o link.",
      statusLoading: "Lendo o estado do link…",
      statusError: "Não foi possível ler o estado do link.",
    },
    planner: {
      aria: "Escolher rota da entrega",
      kicker: "Planejamento de saída",
      deliveryFallback: "Entrega",
      customerFallback: "cliente",
      closeAria: "Fechar rotas",
      calculating: "Calculando ruas, distância e trânsito…",
      error: "Não foi possível calcular as rotas agora.",
      optionsAria: "Rotas disponíveis",
      congestionLow: "Trânsito leve",
      congestionModerate: "Trânsito moderado",
      congestionHeavy: "Trânsito intenso",
      congestionUnknown: "Sem leitura de trânsito",
      eta: "Chegada estimada",
      distance: "Distância",
      liveTrafficNote: "ETA considera trânsito ao vivo.",
      osrmNote: "Rota viária sem trânsito ao vivo.",
      fallbackNote: "Estimativa em linha ajustada; confirme o trajeto.",
      cancel: "Cancelar",
      dispatching: "Despachando…",
      confirm: "Confirmar saída nesta rota",
    },
    /*
     * O ENSAIO DE ROTA — a lupa que o dono pediu.
     *
     * "quero saber como ficaria rotas, para meu restaurante ate algum lugar eu
     * faco essa pesquisa" (18/09/2026, palavras do dono). Não é filtro da lista
     * e não é a rota de um pedido existente: é uma pergunta hipotética que não
     * cria nada.
     *
     * NADA AQUI DUPLICA CHAVE QUE JA EXISTE. Distancia, taxa estimada, "fora do
     * raio", "sem origem" e "nada encontrado" sao as MESMAS frases de
     * `delivery.address.*` que o modal de criar pedido usa, e os motivos de
     * pagamento sao os de `delivery.couriers.pay.reasons.*`. Duas frases para a
     * mesma verdade divergem no dia em que alguem corrige so uma.
     */
    simulation: {
      badge: "Ensaio",
      cta: "Simular rota até aqui",
      ctaAria: "Simular a rota da loja até o endereço digitado",
      title: "Daqui até onde?",
      closeAria: "Fechar o ensaio",
      from: "Da loja",
      to: "Até",
      searching: "Procurando endereços em {{city}}…",
      chooseHint:
        "Escolha o endereço exato — endereços parecidos cobram taxas diferentes.",
      measuring: "Medindo a rota pelas ruas…",
      measuredByStreet: "Medido pelas ruas",
      measuredStraight: "Medido em linha reta",
      notMeasured: "Não medido",
      eta: "Tempo de viagem",
      minutes: "{{count}} min",
      fee: "Taxa do cliente",
      zone: "Faixa {{zone}} de {{total}}",
      zoneOut: "Além da última faixa",
      radius: "Raio de {{max}} km",
      courierPay: "O entregador receberia",
      courierPick: "Escolha um entregador para ver o repasse.",
      noEta:
        "Sem tempo honesto para prometer: a rota não foi medida pelas ruas.",
      noTrace: "Sem o traço da rua, o mapa marca só o destino.",
      noFee: "Sem medição não há taxa a cotar.",
      error: "Não foi possível ensaiar esta rota agora.",
      again: "Tentar de novo",
      createsNothing:
        "Isto é só um ensaio: nada foi criado, nada foi cobrado, ninguém foi despachado.",
    },
    settlement: {
      error: "Não foi possível dar baixa na entrega.",
      kicker: "Chegada confirmada · baixa financeira",
      closeAria: "Fechar",
      /*
       * "A COBRAR", NAO "TOTAL A BAIXAR" (17/09/2026).
       *
       * O rotulo antigo acompanhava o total BRUTO do pedido, e era o numero que
       * o operador mandava o motoboy pedir na porta — mesmo quando parte da
       * conta ja tinha sido paga. `total` fica no catalogo porque a frase de
       * "ja pago" cita o total da CONTA, que e outro numero.
       */
      due: "A cobrar na entrega",
      alreadyPaid: "Conta de {{total}} · {{paid}} já pago",
      total: "Total a baixar",
      includesFee: "Inclui {{fee}} de taxa de entrega",
      howPaid: "Como o cliente pagou?",
      methodCash: "Dinheiro",
      methodPix: "Pix confirmado",
      methodCredit: "Crédito na máquina",
      methodDebit: "Débito na máquina",
      methodVoucher: "Voucher",
      methodPrepaid: "Já estava pago",
      tendered: "Dinheiro entregue pelo cliente",
      change: "Troco",
      proofNote: "Comprovante ou observação",
      proofPlaceholder:
        "Ex.: Pix conferido, recebido por Maria, sem intercorrências",
      ruleTitle: "A Sinapse vai interligar esta baixa.",
      ruleText:
        "O recebimento entra no caixa aberto, o pedido é encerrado e o motoboy inicia o retorno. A distância final só fecha quando ele voltar à loja.",
      cancel: "Cancelar",
      settling: "Baixando...",
      confirm: "Receber e baixar pedido",
    },
    couriers: {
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
        percentEmpty: "Informe o percentual da taxa de entrega.",
        percentFormat: "Use apenas números no percentual (ex.: 12,5).",
        percentRange: "O percentual precisa ficar entre 0 e 100.",
        zonesHint:
          "Um valor por faixa, na mesma ordem das faixas de entrega da filial.",
        zone: "Faixa {{numero}}",
        /*
         * A PENDENCIA, NO SINGULAR, REUSADA EM QUATRO LUGARES: o cartao da
         * equipe, o seletor de despacho, o cartao do link e a mensagem de
         * sucesso. Quatro frases diferentes para o mesmo fato fariam o dono
         * achar que sao quatro problemas.
         */
        missing: "Sem regra de pagamento",
        fixAction: "Definir pagamento",
        /* Valor que NAO e o total do periodo: parte das entregas ficou sem
           calculo, e o rotulo diz isso ao lado do numero. */
        partial: "Parcial",
        /*
         * OS MOTIVOS, POR CODIGO. O servidor manda a frase pt-BR pronta para
         * quem nao tem catalogo (o portal do entregador); o painel tem
         * catalogo, entao monta a frase daqui e traduz. `faixa` viaja separado
         * do texto justamente por isso.
         */
        reasons: {
          PAY_MODEL_UNSET: "Forma de pagamento não definida",
          MISSING_FIXED_AMOUNT: "Falta o valor fixo por entrega",
          MISSING_PER_KM_AMOUNT: "Falta o valor por quilômetro",
          MISSING_ZONE_AMOUNTS: "Falta o valor de cada faixa",
          MISSING_PERCENT: "Falta o percentual da taxa",
          DISTANCE_NOT_MEASURED: "Rota ainda não medida",
          BRANCH_ZONES_MISSING: "Faixas da filial não configuradas",
          ZONE_WITHOUT_AMOUNT: "Faixa {{faixa}} sem valor",
          DELIVERY_WITHOUT_FEE: "Entrega sem taxa registrada",
        },
      },
      description: "Operação de última milha",
      title: "Entregadores",
      closeAria: "Fechar",
      tabsAria: "Seções de entregadores",
      tabTeam: "Equipe e cadastro",
      tabSummary: "Resumo por período",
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
        vehicleMoto: "Moto",
        vehicleBike: "Bicicleta",
        vehicleCar: "Carro",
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
        available: "Disponível",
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
    },
  },
} as const;

export default ptBRDelivery;
export type PtBRDeliveryResource = typeof ptBRDelivery;
