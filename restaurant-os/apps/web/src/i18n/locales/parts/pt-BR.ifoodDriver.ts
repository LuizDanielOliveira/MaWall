/*
 * Parte "ifoodDriver" do catalogo pt-BR: o texto do painel "Entregador iFood".
 *
 * So `IfoodDriverModal` le estes ramos, e o modal ja e um chunk proprio atras
 * de um toque na linha do pedido. Ate 27/09/2026 o texto dele viajava na parte
 * `delivery`, isto e, junto com a rota `/app/delivery` inteira — ~2,5 KiB
 * comprimidos que toda abertura da Central pagava para um painel que a maioria
 * das filiais (sem logistica do iFood) nunca abre, e que empurravam a rota
 * 0,86 KiB alem do orcamento de script por rota (check-web-bundle-budget.mjs).
 * Agora chega com o chunk do modal (`withLocalePart("ifoodDriver")` em
 * RoutesDeliveries.tsx), e o React so monta o modal quando os dois chegaram.
 *
 * `delivery.ifoodDriver.pill` e `.rowCta` FICAM na parte `delivery`: a pilula e
 * o botao da linha aparecem na propria fila da Central, antes de qualquer
 * toque. A fusao deep do i18next junta as duas metades na mesma arvore.
 */
const ptBRIfoodDriver = {
  delivery: {
    ifoodDriver: {
      kicker: "Sob Demanda",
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
    },
  },
} as const;

export default ptBRIfoodDriver;
export type PtBRIfoodDriverResource = typeof ptBRIfoodDriver;
