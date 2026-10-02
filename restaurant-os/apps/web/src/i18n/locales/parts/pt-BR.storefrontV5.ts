// Parte lazy de A1. A2/A3 acrescentam seus ramos de editores neste namespace.
export default {
  storefrontV5: {
    builderGuideTitle: "Pizza, travessa e montagem meio a meio",
    builderGuide: "No Cardápio, crie os grupos de opções: Tamanho, Metades e acompanhamentos. Em cada tamanho, informe o acréscimo ao preço-base e o multiplicador dos sabores. Depois, no produto, escolha Montar meio a meio e vincule os grupos. Os nomes, fotos e valores são os do seu cardápio.",
    builderGuideLink: "Configurar produtos e opções no Cardápio",
    setup: {
      subtitle:
        "Prepare sua loja em cinco passos. Comece pelo básico e abra os detalhes quando precisar.",
      steps: {
        store: "Sua loja",
        display: "Vitrine",
        service: "Atendimento",
        customers: "Promoções e clientes",
        share: "Conferir e compartilhar",
      },
      stepHints: {
        store:
          "Apresente sua marca com fotos, uma frase e os contatos da loja.",
        display:
          "Escolha a entrada do cardápio e crie banners e stories para seus produtos.",
        service:
          "Defina como, quando e onde o cliente recebe o pedido e como pode pagar.",
        customers:
          "Organize cupons, avaliações e contas. Ative o Clube quando sua loja estiver pronta.",
        share:
          "Confira o cadastro, abra a loja e teste o pedido antes de divulgar seu link.",
      },
      tasksLabel: "O que configurar neste passo",
      tasks: {
        aparencia: "Fotos e marca",
        visao: "Endereço do link",
        vitrine: "Cardápio",
        banners: "Banners",
        stories: "Stories",
        atendimento: "Pedidos e horários",
        pagamento: "Pagamento",
        mesas: "Mesas e QR",
        acompanhamento: "Acompanhamento",
        cupons: "Cupons",
        avaliacoes: "Avaliações",
        clube: "Clube de pontos",
        "clube-banner": "Banner do Clube",
        contas: "Contas e privacidade",
        publicacao: "Link e conferência",
        capacidade: "Diagnóstico e proteção",
      },
      status: {
        session: "Atualizando seu acesso…",
        error: "Há uma alteração que não foi salva",
        saving: "Salvando configuração…",
        draft: "Há alterações em edição",
        saved: "Última alteração de configuração salva",
        loaded: "Configuração carregada",
      },
      saveHint:
        "Os campos simples salvam ao sair deles. Em imagens, horários e campanhas, confirme pelo botão do próprio formulário. Trocar de passo preserva o que você está editando.",
      stepActions: "Navegar entre os passos",
      previousStep: "Voltar: {{name}}",
      nextStep: "Continuar: {{name}}",
      headline: "{{name}} · Ajuste uma coisa por vez",
      topicLabel: "Assunto",
      taskLabel: "O que você quer ajustar?",
      previewOption: "Prévia da sua loja",
      previewShow: "Ver prévia",
      previewHide: "Voltar aos ajustes",
      optional: "opcional",
      optionalTools: "Recursos opcionais",
      optionalHint:
        "Escolha o que faz sentido para sua loja. Esses recursos não diminuem o progresso do cadastro básico.",
      identityDetails: "Nomes, tema e contato pelo WhatsApp",
      displayDetails: "Mais opções do cardápio",
      displayDetailsHint:
        "Personalize a abertura dos produtos, as etapas do pedido e os detalhes exibidos ao cliente.",
      publicationTitle: "Publicar sua loja",
      publicationOff: "Publique a loja para conferir o link público.",
      publicationFailed:
        "Não conseguimos abrir os dados da loja agora. Tente novamente antes de divulgar o link.",
      publicationChecking: "Conferindo o link público…",
      publicationRead:
        "Os dados da loja responderam à consulta. Abra o link e confira um pedido completo antes de divulgar.",
      publicationUnknown:
        "A consulta ao link público ainda não foi confirmada.",
      receivingTitle: "Como receber os pedidos",
      receivingHint:
        "Escolha retirada, entrega e a forma de aceitar os pedidos recebidos.",
      accountsTitle: "Conta do cliente",
      accountsHint:
        "O cliente cria a conta com telefone e senha. Nome e e-mail opcional podem ser adicionados depois. A conta mantém seus dados em outros aparelhos.",
      accountsAvailable:
        "A entrada na conta está disponível na consulta pública. Confira o cadastro, o acesso e a recuperação no link da loja.",
      accountsUnavailable:
        "A conta ainda não está disponível no link público. Prepare a configuração e conclua a ativação do serviço de acesso. A loja pode continuar recebendo pedidos de visitantes.",
      accountsRequiredUnavailable:
        "Você exigiu conta para finalizar, mas a entrada ainda está indisponível no link público. Novos pedidos ficam bloqueados até o acesso funcionar ou você desativar essa exigência.",
      accountRequiredBeforeDisable:
        "Primeiro desative a opção de exigir conta antes do pagamento. Assim, você evita bloquear novos pedidos ao desligar a entrada na conta.",
      accountsUnknown:
        "Ainda não foi possível conferir a entrada na conta no link público. Digitar apenas o telefone não dá acesso aos dados de outra pessoa.",
      accountLimits: "SMS opcional: limite para ativação futura",
      scheduleDetails: "Agendamento e frete grátis",
    },
    admin: {
      destinationSearch: "Buscar destino",
      savedDestination: "Destino salvo indisponível na lista",
      savedProduct: "Produto salvo indisponível na lista",
      gradientfry: "Fritura dourada",
      gradientember: "Brasa",
      gradientshrimp: "Camarão",
      gradientbeer: "Cerveja",
      gradientsoda: "Refrigerante",
      gradientbroth: "Caldo",
      gradientflan: "Pudim",
      gradientmand: "Mandioca",
      gradientsea: "Mar",
      authTransition: "Confirmando a sessão e a filial antes de continuar…",
      failed:
        "Não foi possível confirmar a alteração. Confira o estado salvo antes de tentar novamente.",
      loadFailed: "Não foi possível carregar os dados.",
      retry: "Tentar novamente",
      loading: "Carregando…",
      save: "Salvar",
      cancel: "Cancelar",
      add: "Adicionar",
      edit: "Editar",
      remove: "Remover",
      confirm: "Confirmar",
      confirmRemove:
        "Remover este item? Esta ação não altera pedidos existentes.",
      moveUp: "Mover para cima",
      moveDown: "Mover para baixo",
      active: "Ativo",
      paused: "Pausado",
      enabled: "Habilitar Clube",
      name: "Nome",
      title: "Título",
      label: "Rótulo",
      eyebrow: "Chamada curta",
      subtitle: "Subtítulo",
      image: "Imagem",
      gradient: "Arte de fundo",
      emoji: "Emoji",
      focalX: "Enquadramento horizontal da imagem",
      focalY: "Enquadramento vertical da imagem",
      destination: "Ao tocar, abrir",
      destinationItem: "Buscar destino pelo nome e selecionar a referência",
      targetPRODUCT: "Produto",
      targetCATEGORY: "Categoria",
      targetCOUPON: "Cupom",
      targetBUILDER: "Montar meio a meio",
      targetSCREEN: "Tela da loja",
      targetNONE: "Sem ação",
      startsAt: "Início (horário local)",
      endsAt: "Fim (horário local)",
      dateOrder: "O fim precisa ocorrer depois do início.",
      artRequired: "Escolha uma imagem ou uma arte de fundo com emoji.",
      draftPreview: "Prévia do rascunho — salve para publicar.",
      campaignHint:
        "Até {{max}} itens por filial. Arraste para ordenar ou use as setas. Imagem e arte de fundo são alternativas.",
      banners: "Banners",
      stories: "Stories",
      coupons: "Cupons",
      orders: "Pedidos",
      loyalty: "Clube de pontos",
      reviews: "Avaliações",
      tables: "Mesas e QR",
      accounts: "Contas e privacidade",
      networkOnly:
        "O Clube pertence à rede. Somente quem administra a rede pode consultar e alterar este programa.",
      loyaltyHint:
        "Os pontos nascem em pedidos entregues, sobre produtos menos descontos, sem frete. Pedidos pagos na entrega amadurecem após 24 horas; cancelamentos e estornos revertem os pontos.",
      pointsRate: "{{points}} pontos por R$ 1",
      verifiedPrerequisite:
        "Ativar o Clube exige a conta com telefone e senha disponível no servidor. Digitar apenas um telefone não dá acesso aos pontos nem aos dados de outra conta.",
      pointsPerReal: "Pontos por R$ 1",
      ratingBonusPoints: "Bônus por avaliação",
      maxPointsPerDay: "Máximo de pontos por cliente por dia",
      pointsExpireMonths: "Meses sem ganho de pontos para expirar (0 = nunca)",
      expiryHint:
        "A expiração considera inatividade desde o último ganho de pontos. Zero mantém os pontos sem expiração.",
      levels: "Níveis (até 5)",
      levelName: "Nome do nível",
      minPoints: "Pontos mínimos",
      levelOrder:
        "Preencha os nomes e informe limites de pontos inteiros, positivos ou zero, em ordem crescente.",
      removeLevel: "Remover nível {{name}}",
      addLevel: "Adicionar nível",
      rewards: "Recompensas",
      addReward: "Adicionar recompensa",
      rewardCost: "{{points}} pontos",
      costPoints: "Custo em pontos",
      product: "Produto da recompensa",
      choose: "Selecione",
      sortOrder: "Posição na lista",
      reviewPrivacy:
        "A lista usa códigos públicos, sem nome ou telefone. Os comentários permanecem como enviados; esta tela não permite editar avaliações.",
      reviewSummary:
        "Nota {{average}} · {{count}} avaliações · janela de {{days}} dias",
      noAverage: "ainda indisponível",
      reviewRating: "{{rating}} de 5 estrelas",
      reviewTagSABOR: "Sabor",
      reviewTagTEMPERATURA: "Temperatura",
      reviewTagEMBALAGEM: "Embalagem",
      reviewTagRAPIDEZ: "Rapidez",
      reviewTagPORCAO: "Porção",
      reviewTagDEMOROU: "Demorou",
      reviewTagFRIO: "Frio",
      reviewTagFALTOU_ITEM: "Faltou item",
      previous: "Anterior",
      next: "Próxima",
      isPublic: "Mostrar na vitrine de cupons",
      isWelcome: "Cupom de boas-vindas da filial",
      firstOrderOnly: "Somente primeiro pedido",
      headline: "Chamada pública",
      description: "Descrição pública",
      publicCouponRules:
        "Cupom público exige chamada, data final, teto global maior que zero e ao menos 1 uso permitido por telefone. Boas-vindas exige cupom público e primeiro pedido; há apenas um ativo por filial.",
      firstOrderWarning:
        "Sem login verificado, primeiro pedido é conferido pelo telefone digitado e pode ser contornado. Um perfil local não transforma esse telefone em uma conta autenticada.",
      tablePermissions:
        "Consultar mesas exige acesso às mesas e à configuração da filial. Emitir QR exige também permissão para administrar mesas.",
      qrHint:
        "Emitir outro QR invalida a folha anterior. O segredo aparece uma única vez e não pode ser recuperado na lista. O link da mesa usa fragmento. Para aceitar pedidos, habilite Na mesa em Atendimento e confira a disponibilidade em Capacidade e segurança. Pré-pagamento obrigatório pode impedir esse serviço.",
      qrNeedsSlug:
        "Reserve o endereço público da loja antes de emitir uma folha.",
      refresh: "Atualizar estado",
      qrUnknown:
        "A resposta da emissão não foi confirmada. O QR anterior pode já ter sido invalidado. Atualize a lista; se precisar de outra folha, confirme explicitamente uma nova emissão.",
      qrActive: "QR ativo",
      qrMissing: "Sem QR ativo",
      rotateQr: "Substituir QR",
      issueQr: "Emitir QR",
      rotateConfirm:
        "Substituir o QR desta mesa? Todas as folhas anteriores deixarão de funcionar.",
      issueConfirm: "Emitir a primeira folha desta mesa?",
      noTables: "Nenhuma mesa cadastrada nesta filial.",
      secretLifetime:
        "O segredo fica nesta tela por até 5 minutos, até imprimir ou fechar. Esse prazo limpa a tela; o QR impresso continua válido até ser substituído.",
      tableQrAlt: "QR para pedir na {{table}}",
      qrInstructions:
        "Leia o QR com a câmera, escolha seus itens e faça o pedido nesta mesa.",
      print: "Imprimir folha A4",
      forgetSecret: "Fechar e esquecer segredo",
      qrFailed:
        "Não foi possível preparar o QR. Feche esta folha e confirme outra emissão se precisar.",
      customerPermission:
        "Ações de privacidade exigem permissão para administrar clientes.",
      accountScope:
        "Busca exata por telefone, nas contas verificadas da rede. Os resultados ficam apenas nesta tela. Exportações e exclusões são registradas pelo servidor.",
      localProfileBoundary:
        "Dados guardados apenas no aparelho do cliente não aparecem aqui como conta. Uma conta possui acesso protegido por senha; digitar apenas um telefone não recupera os dados de outra pessoa.",
      exactPhone: "Telefone exato do titular",
      search: "Buscar conta",
      noAccounts: "Nenhuma conta verificada encontrada para esse telefone.",
      export: "Exportar dados pessoais",
      exportReady:
        "Arquivo de dados preparado para download. Guarde-o somente para atender ao titular.",
      revokeSessions: "Revogar sessões",
      erase: "Apagar dados pessoais",
      confirmationPhone:
        "Confirme o telefone completo ou seus últimos 4 dígitos",
      reason: "Motivo (3 a 280 caracteres)",
      erasureWarning:
        "Confirme a identidade do titular antes de apagar. Endereços, sessões e dados pessoais serão apagados ou anonimizados. Registros necessários por obrigação legal podem permanecer. O servidor pode impedir a exclusão durante pedidos em andamento.",
      revokeWarning:
        "Revogar todas as sessões desta conta? O titular precisará verificar seu telefone novamente.",
      erasureReady:
        "Exclusão confirmada pelo servidor. Retenções legais podem permanecer conforme a política de privacidade.",
      sessionsRevoked: "Sessões revogadas pelo servidor.",
    },
    saving: "Salvando…",
    dirty: "Não salvo",
    saved: "Salvo",
    error: "Não foi salvo. Tente novamente.",
    range: "Informe um inteiro entre {{min}} e {{max}}.",
    none: "Nenhuma",
    unlimited: "sem limite por horário",
    productSearch: "Buscar produtos",
    catalogPermission:
      "Para escolher categorias e produtos, seu acesso precisa permitir consultar o cardápio.",
    catalogFailed:
      "Não foi possível consultar o cardápio. Suas escolhas salvas continuam preservadas.",
    networkPermission:
      "Somente quem administra a rede pode alterar este nome, compartilhado entre as filiais.",
    accentHint: "A cor da loja acompanha a cor da filial.",
    accentLink: "Abrir Personalização",
    slotPreview:
      "Agenda: a partir de {{lead}} min, até {{days}} dias, intervalos de {{minutes}} min; {{capacity}}. A loja precisa ter horários de funcionamento cadastrados.",
    disableFreeDelivery: "Desativar frete grátis automático",
    freeDeliveryFailed:
      "Não foi possível salvar o frete grátis. O valor anterior continua valendo.",
    trackingReadiness:
      "Mostrar o mapa depende do serviço de mapas, do limite mensal e da disponibilidade do acompanhamento. A posição do entregador exige consentimento válido.",
    sections: {
      identity: "Identidade e marca",
      vitrine: "Vitrine",
      schedule: "Agenda e modalidades",
      tracking: "Acompanhamento",
    },
    sectionHints: {
      identity: "Assim o cliente identifica {{name}} e encontra seu contato.",
      vitrine:
        "Escolha a apresentação da loja, dos produtos e da finalização do pedido.",
      schedule:
        "Defina as modalidades e os horários que o cliente pode escolher.",
      tracking: "Escolha o que o cliente vê depois de enviar o pedido.",
    },
    fields: {
      networkName: "Nome da rede",
      branchLabel: "Nome curto da filial",
      tagline: "Frase da marca",
      logoUrl: "Logo",
      coverUrl: "Capa da loja",
      description: "Sobre a loja",
      contactPhone: "Telefone de contato",
      contactWhatsApp: "Contato da loja pelo WhatsApp",
      theme: "Tema da loja",
      notice: "Aviso da loja",
      homeVariant: "Entrada da loja",
      productVariant: "Detalhe do produto",
      checkoutVariant: "Finalização do pedido",
      featuredCategoryId: "Categoria em destaque",
      showRating: "Mostrar nota da loja",
      ratingMinReviews: "Quantidade mínima de avaliações para mostrar a nota",
      showDistance: "Mostrar distância da filial",
      showBranchSwitcher: "Permitir trocar de filial",
      newBadgeDays: "Dias para marcar produto como novidade",
      upsellProductIds: "Sugestões para completar o pedido",
      acceptsTable: "Aceitar pedidos na mesa",
      deliveryExtraMinutes: "Minutos adicionais estimados para entrega",
      scheduleEnabled: "Permitir agendar o pedido",
      scheduleMinLeadMinutes: "Antecedência mínima, em minutos",
      scheduleMaxDays: "Dias disponíveis para agendar",
      scheduleSlotMinutes: "Intervalo entre horários, em minutos",
      scheduleSlotCapacity: "Máximo de pedidos por horário",
      freeDeliveryAboveCents: "Frete grátis a partir de",
      trackingShowsItems: "Mostrar itens no acompanhamento",
      trackingShowsCourier: "Mostrar nome do entregador",
      trackingShowsMap: "Mostrar mapa do entregador",
      trackingMapMonthlyCap: "Limite mensal de consultas ao mapa",
      acceptsDebitOnDelivery: "Aceitar débito na entrega",
      reviewsEnabled: "Receber avaliações",
      reviewWindowDays: "Dias para avaliar",
      customerLoginEnabled: "Permitir conta do cliente",
      requireCustomerAccountBeforePayment: "Exigir conta antes do pagamento",
      customerSavedCardsEnabled: "Permitir cartões salvos nesta filial",
      otpHourlyCap: "Limite de códigos por hora",
    },
    hints: {
      networkName: "Até 48 caracteres. Aparece nas filiais da mesma rede.",
      branchLabel: "Até 24 caracteres. Identifica esta filial no seletor.",
      tagline: "Até 48 caracteres. Aparece acima do nome na capa.",
      description: "Até 280 caracteres para contar sobre a loja.",
      contactPhone:
        "Contato comercial da loja. Este campo não configura login nem verifica a identidade do cliente.",
      contactWhatsApp:
        "Abre uma conversa no contato comercial; não é o canal de login dos clientes.",
      theme: "Escolha claro, escuro ou seguir o aparelho do cliente.",
      notice: "Até 200 caracteres. É um aviso visível na entrada da loja.",
      productVariant: "Página dedicada ou painel sobre o cardápio.",
      checkoutVariant:
        "Todos os campos juntos ou etapas curtas. O pagamento mantém suas regras.",
      featuredCategoryId:
        "A categoria escolhida aparece antes das outras no cardápio.",
      showRating:
        "A nota só aparece ao atingir a quantidade mínima de avaliações.",
      ratingMinReviews: "De 1 a 1.000 avaliações.",
      showDistance:
        "A filial precisa ter latitude e longitude válidas. Se faltarem, o servidor não permite ligar esta opção.",
      showBranchSwitcher:
        "Só aparece quando há pelo menos duas filiais publicadas.",
      newBadgeDays: "De 0 a 90 dias. Zero desativa a marca de novidade.",
      upsellProductIds:
        "Selecione até 6 produtos ativos. Selecionados: {{count}}.",
      acceptsTable:
        "Há {{count}} QR ativo(s). Para ligar, é preciso um QR ativo; a disponibilidade da função também depende da liberação do serviço. Pedidos na mesa não permitem agendamento, cupom ou pagamento online.",
      deliveryExtraMinutes: "De 0 a 120 minutos, além do tempo de preparo.",
      scheduleEnabled:
        "A agenda segue o horário de funcionamento e as exceções. Pedidos na mesa ficam fora da agenda.",
      scheduleMinLeadMinutes: "De 10 a 240 minutos antes do horário escolhido.",
      scheduleMaxDays: "De 1 a 14 dias.",
      scheduleSlotMinutes: "Escolha intervalos de 15, 30 ou 60 minutos.",
      scheduleSlotCapacity:
        "De 0 a 500. Zero não limita a quantidade por horário.",
      freeDeliveryAboveCents:
        "Vazio mantém o frete grátis desativado. Ao informar zero, toda entrega qualificada recebe frete grátis. O botão desativa a promoção automática.",
      trackingShowsItems: "Mostra os produtos do pedido junto do andamento.",
      trackingShowsCourier:
        "Mostra o nome quando houver um entregador atribuído.",
      trackingShowsMap:
        "O mapa pode ficar indisponível quando faltar consentimento, posição ou acesso ao serviço.",
      trackingMapMonthlyCap:
        "De 0 a 100.000 consultas. Zero desativa as consultas ao mapa.",
      acceptsDebitOnDelivery:
        "Informa ao cliente que a maquininha aceita débito. Não muda cobrança, reserva ou regras de pagamento online.",
      reviewsEnabled:
        "Convide o cliente a avaliar depois que o pedido for entregue.",
      reviewWindowDays:
        "De 1 a 30 dias após a entrega para enviar a avaliação.",
      customerLoginEnabled:
        "Permite conta com telefone e senha quando o serviço estiver disponível para esta loja. O e-mail de recuperação é opcional. Não ativa envio de SMS.",
      requireCustomerAccountBeforePayment:
        "Peça ao cliente entrar ou criar uma conta para concluir o pedido. O cardápio continua aberto. Ative Permitir conta do cliente primeiro.",
      customerSavedCardsEnabled:
        "Permite salvar e usar cartões na conta quando o serviço e o processador estiverem disponíveis. O cliente precisa confirmar um e-mail opcional para salvar cartões. Desativar impede novos salvamentos e usos; cartões existentes continuam podendo ser removidos.",
      otpHourlyCap:
        "De 1 a 500 envios por hora na filial. Os limites de segurança do serviço também continuam valendo.",
    },
    options: {
      "15": "15 minutos",
      "30": "30 minutos",
      "60": "60 minutos",
      CAPA: "Capa",
      PROMO: "Promoções",
      PAGE: "Página",
      SHEET: "Painel",
      SINGLE: "Uma página",
      STEPS: "Por etapas",
      light: "Claro",
      dark: "Escuro",
      auto: "Automático",
    },
    variantHints: {
      CAPA: "Marca em destaque com a capa da filial.",
      PROMO: "Campanhas em destaque com cabeçalho compacto.",
    },
    preview: {
      title: "Prévia da loja",
      draft: "Rascunho",
      saved: "Configuração salva",
      hint: "Simulação visual da entrada. Não é um pedido real nem prova de disponibilidade. Campanhas e produtos vêm dos dados consultados.",
      follow: "Seguir configuração",
      phone: "Simulação da entrada da loja no celular",
      status: "Prévia",
      minutes: "min",
      pickup: "Retirada",
      delivery: "Entrega",
      table: "Na mesa",
      freeDelivery: "Frete grátis a partir de {{amount}}",
      noBanner: "Nenhuma campanha publicada",
      menu: "Cardápio",
      noProducts:
        "O cardápio aparece aqui quando houver produtos disponíveis para consulta.",
      imageFallback:
        "Uma imagem não carregou. A loja usa a arte ou as iniciais como alternativa.",
      qr: "QR do endereço público da loja",
      publicHint: "Este QR abre o link público da loja. Não é um QR de mesa.",
      open: "Abrir loja",
      noSlug: "Crie o endereço público para abrir a loja e gerar este QR.",
      show: "Mostrar prévia",
      hide: "Recolher prévia",
    },
    checklist: {
      title: "Confira o básico",
      progress: "{{ready}} de {{total}} itens básicos configurados",
      hint: "Toque num item para conferir. O cadastro completo não substitui um teste de pedido no link público.",
      jump: "{{item}}: {{state}}. Conferir seção.",
      unknown: "não consultado",
      configured: "configurado",
      pending: "pendente",
      items: {
        address: "Endereço do link",
        service: "Como receber",
        catalog: "Produtos no cardápio",
        logo: "Logo",
        cover: "Capa",
        hours: "Horário",
        payment: "Pagamento",
        delivery: "Entrega",
        table: "QR das mesas",
        welcome: "Boas-vindas",
        reviews: "Avaliações",
        loyalty: "Clube",
        login: "Conta do cliente",
      },
    },
    readiness: {
      title: "Disponibilidade na loja pública",
      hint: "A configuração salva prepara a função. A consulta pública mostra o que o serviço oferece agora. Essa leitura não testa SMS, imagens ou mapas.",
      feature: "Função",
      configured: "Configuração",
      observed: "Consulta pública",
      login: "Conta do cliente",
      reviews: "Avaliações",
      table: "Pedido na mesa",
      coupons: "Cupons",
      release: "Liberação do serviço",
      on: "Ligada",
      off: "Desligada",
      unknown: "Não consultada",
      available: "Disponível",
      unavailable: "Indisponível",
      failed:
        "A consulta pública falhou. Não é possível afirmar a disponibilidade; a configuração salva permanece visível.",
      unpublished:
        "A loja precisa estar publicada e ter endereço para conferir a disponibilidade pública.",
      loading: "Consultando disponibilidade…",
      deviceProfile:
        "Contas, endereços, histórico e saldo privados exigem autenticação. Digitar um telefone, sozinho, não permite acessar a conta.",
      tablePolicy:
        "Se a política de pagamento exigir pagamento antecipado, o pedido na mesa pode ficar indisponível. Não altere as regras de cobrança para contornar essa condição.",
      tracking:
        "Mapas e posição do entregador dependem de disponibilidade do serviço e consentimento válido. Cadastro não substitui essa conferência.",
    },
    media: {
      wait: "Aguarde a confirmação da imagem ou cancele o envio antes de salvar.",
      draftReady:
        "Imagem anexada ao rascunho. Salve o formulário para publicar.",
      removeDraftQuestion:
        "Remover a imagem do rascunho? Salve o formulário para publicar a alteração.",
      removeDraftConfirm: "Sim, remover do rascunho",
      savingDraft: "Atualizando imagem no rascunho…",
      choose: "Escolher ou arrastar imagem",
      limits:
        "JPEG, PNG, WebP ou AVIF; origem até 20 MB. Preparada em WebP com até {{pixels}} px e {{megabytes}} MB.",
      unavailable:
        "A hospedagem de imagens não está configurada. Você pode remover a imagem atual; enviar ou trocar exige a hospedagem.",
      configured: "Escolha uma imagem para enviar à biblioteca da loja.",
      cropX: "Recorte horizontal",
      cropY: "Recorte vertical",
      cropHint:
        "A posição escolhida recorta os pixels do arquivo enviado. Não muda a imagem original.",
      send: "Preparar e enviar",
      saveFailed:
        "A imagem foi enviada, mas não foi possível salvá-la na loja. Tente novamente.",
      broken: "Não foi possível carregar essa imagem.",
      libraryUrl: "URL HTTPS da biblioteca de imagens",
      remove: "Remover imagem",
      removeQuestion:
        "Remover a imagem da loja? O arquivo original não será apagado.",
      removeConfirm: "Sim, remover da loja",
      stages: {
        preparing: "Preparando imagem…",
        uploading: "Enviando imagem…",
        confirming: "Confirmando envio…",
        saving: "Salvando na loja…",
      },
      errors: {
        type: "Escolha JPEG, PNG, WebP ou AVIF.",
        timeout: "O envio demorou mais que o permitido. Tente novamente.",
        origin: "Use uma URL da biblioteca de imagens desta instalação.",
        size: "A imagem excede o limite. Escolha um arquivo menor.",
        image: "Não foi possível preparar a imagem. Escolha outro arquivo.",
        configuration:
          "A hospedagem não está pronta para receber imagens. Confira sua configuração.",
        permission: "Seu acesso não permite enviar esta imagem.",
        rate: "Há muitos envios. Aguarde e tente novamente.",
        upload: "O envio não foi concluído. Tente novamente.",
        aborted: "Envio cancelado.",
      },
    },
    // O paginador da aba (StorefrontWorkspace). Sai junto com ele no redesenho.
    workspace: {
      previous: "Anterior",
      next: "Próximo",
      goToPage: "Ir para a página",
      pageOf: "Página {{page}} de {{total}}",
      pageStatus: "Página {{page}} de {{total}}. {{label}}",
      checkField: "Confira este campo antes de salvar.",
    },
    club: {
      heading: "Banner do Clube",
      intro:
        "Convide seus clientes a ganhar recompensas no meio do cardápio. O saldo e a regra de pontos vêm do Clube.",
      previewLabel: "Prévia do banner do Clube",
      show: "Mostrar o banner no cardápio",
      messageGroup: "Mensagem",
      artGroup: "Arte e cores",
      actionsGroup: "O que o cliente pode fazer",
      fields: {
        eyebrow: "Chamada curta",
        title: "Título",
        description: "Descrição opcional",
        buttonLabel: "Texto do botão",
      },
      artLabel: "Arte do banner",
      artHint:
        "Sem imagem personalizada, usamos a arte 3D do Clube. Escolha uma imagem quadrada, de preferência com fundo transparente.",
      colors: {
        backgroundFrom: "Fundo inicial",
        backgroundTo: "Fundo final",
        textColor: "Texto",
        accentColor: "Botão",
      },
      contrastHint: "O sistema verifica o contraste do texto antes de salvar.",
      destination: "Ao tocar, abrir",
      destinationACCOUNT: "Conta e Clube",
      destinationCOUPONS: "Cupons desta filial",
      showRate: "Mostrar quantos pontos cada R$ 1 rende",
      showPoints: "Mostrar o saldo do cliente conectado",
      save: "Salvar banner",
      reset: "Usar visual padrão",
      // Conteudo da LOJA, nao do painel: o mesmo DEFAULT_LOYALTY_TEASER de
      // services/api/src/public-store/storefront-loyalty-teaser.ts. "Usar
      // visual padrao" restaura exatamente o banner que o cliente veria.
      defaults: {
        eyebrow: "CLUBE DA CASA",
        title: "Seu pedido vale recompensas",
        description: "Peça o que você gosta e troque seus pontos por recompensas.",
        buttonLabel: "Conhecer o Clube",
      },
    },
  },
} as const;
