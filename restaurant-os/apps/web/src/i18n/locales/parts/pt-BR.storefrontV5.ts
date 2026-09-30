// Parte lazy de A1. A2/A3 acrescentam seus ramos de editores neste namespace.
export default {
  storefrontV5: {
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
      customerLoginEnabled: "Permitir conta sincronizada por SMS",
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
      title: "Checklist da loja",
      progress: "{{ready}} de {{total}} configurados",
      hint: "Progresso do cadastro. Funções disponíveis e fornecedores precisam ser conferidos separadamente. Toque num item para conferir sua seção.",
      jump: "{{item}}: {{state}}. Conferir seção.",
      unknown: "não consultado",
      configured: "configurado",
      pending: "pendente",
      items: {
        logo: "Logo",
        cover: "Capa",
        hours: "Horário",
        payment: "Pagamento",
        delivery: "Entrega",
        table: "QR das mesas",
        welcome: "Boas-vindas",
        reviews: "Avaliações",
        loyalty: "Clube",
        login: "Conta por SMS",
      },
    },
    readiness: {
      title: "Disponibilidade na loja pública",
      hint: "A configuração salva prepara a função. A consulta pública mostra o que o serviço oferece agora. Essa leitura não testa SMS, imagens ou mapas.",
      feature: "Função",
      configured: "Configuração",
      observed: "Consulta pública",
      login: "Conta por SMS",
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
        "Nesta etapa, informar o telefone cria apenas um perfil neste aparelho. Conta sincronizada, endereços, histórico e saldo privados exigem verificação por SMS.",
      tablePolicy:
        "Se a política de pagamento exigir pagamento antecipado, o pedido na mesa pode ficar indisponível. Não altere as regras de cobrança para contornar essa condição.",
      tracking:
        "Mapas e posição do entregador dependem de disponibilidade do serviço e consentimento válido. Cadastro não substitui essa conferência.",
    },
    media: {
      choose: "Escolher ou arrastar imagem",
      limits:
        "JPEG, PNG, WebP ou AVIF; origem até 20 MB. Preparada em WebP com até {{pixels}} px e {{megabytes}} MB.",
      unavailable:
        "A hospedagem de imagens não está configurada. Você pode remover a imagem atual; enviar ou trocar exige a hospedagem.",
      configured:
        "A hospedagem tem configuração cadastrada. A disponibilidade do envio será confirmada ao enviar uma imagem.",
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
  },
} as const;
