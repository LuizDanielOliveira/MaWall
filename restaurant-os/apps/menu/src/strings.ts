/**
 * Dicionário congelado, sem i18next.
 *
 * A página pública é pt-BR e ponto. Carregar o motor de i18n e um catálogo de
 * milhares de chaves para exibir umas quarenta frases seria pagar o custo do
 * sistema inteiro na tela de quem só quer pedir comida.
 *
 * TOM: o mesmo do produto — operacional, direto, sem jargão e sem
 * entusiasmo decorativo. Regras que valem para tudo aqui:
 *   - verbo no imperativo quando é ação;
 *   - erro nunca culpa o cliente e sempre diz COMO resolver;
 *   - número sempre com unidade;
 *   - nada de "Ops!" nem exclamação enfeitando.
 */
export const t = {
  store: {
    openNow: "Aberto agora",
    closedNow: "Fechado",
    statusChecking: "Conferindo se está aberto",
    statusStale: "Status temporariamente indisponível",
    closedBySchedule: "Fora do horário de atendimento",
    closedByPause: "Pedidos pausados pelo restaurante",
    noShift: "Atendimento ainda não iniciado",
    aboutTitle: "Sobre o restaurante",
    platformCredit: "Pedidos online por MaWall",
    // A porta para o que saiu do topo. "Informações" e não "Sobre": o que a
    // pessoa procura aqui é endereço e telefone, e a história do restaurante
    // vem junto — o contrário quase nunca é verdade.
    infoAction: "Informações",
    infoTitle: "Informações da loja",
    addressTitle: "Onde retirar",
    directions: "Como chegar",
    phoneTitle: "Telefone",
  },

  menu: {
    searchPlaceholder: "Buscar no cardápio",
    searchEmptyHint: "Tente outra palavra ou veja as categorias.",
    searchClear: "Limpar busca",
    searchCount: (n: number) =>
      n === 1 ? "1 item encontrado" : `${n} itens encontrados`,
    searchNone: (term: string) => `Nenhum item encontrado para “${term}”.`,
    soldOut: "Esgotado",
    // Prefixo do preco quando o item tem grupo obrigatorio PAGO. Minusculo e
    // curto: ele acompanha o numero, nao compete com ele.
    priceFrom: "a partir de",
    // O selo da secao que a LOJA escolheu destacar. Uma palavra: e etiqueta,
    // nao frase — a caixa alta vem do CSS, nunca do texto.
    featuredBadge: "Destaque",
    // O small da secao de mais pedidos (Tela 01, msec-head).
    popularHint: "os mais pedidos da casa",
    soldOutLong: "Este item acabou por hoje e não pode ser adicionado.",
    empty: "O cardápio ainda não foi publicado.",
    emptyHint: "Fale com o restaurante para saber o que tem hoje.",
    // O AVISO DE FECHADA CABE EM DUAS LINHAS (pedido do dono, 03/10/2026, com
    // a captura a 390 px): manchete curta numa linha, a saída na outra. Eram
    // três e quatro linhas — "A loja está fechada agora." + "Abre hoje às
    // 06:00" + uma frase que repetia o que o bloqueio já dizia. A manchete leva
    // a hora quando a loja publica a próxima abertura (`closedOpens`); cada
    // frase de baixo fica em ~36 caracteres para caber inteira a 360 px.
    // MASCULINO como o selo "Fechado" ao lado e como a lei ("Fechado agora ·
    // abre hoje às 18h", L:1229-1230) — revisao de UX da R3, m3: o aviso dizia
    // "Fechada" a 40 px do selo "Fechado".
    closedBanner: "Fechado agora",
    // O "QUANDO" da manchete mora no dicionario, e nao no componente (revisao
    // de engenharia da R3, E14): "hoje", "amanhã", "às" e o dia sem "-feira"
    // ("sexta", e nao "sexta-feira": a manchete cabe numa linha a 360 px). O
    // "-feira" e do Intl em pt-BR, e a regra e desta lingua — por isso aqui.
    closedOpens: (kind: "today" | "tomorrow" | "other", weekday: string, time: string) =>
      `Fechado · abre ${kind === "today" ? "hoje" : kind === "tomorrow" ? "amanhã" : weekday.replace(/-feira$/, "")} às ${time}`,
    closedBannerHint: "Veja o cardápio e peça quando abrir.",
    // Pausa da loja SEM hora de volta: "quando abrir" prometeria um horário
    // que ninguém publicou.
    pausedBanner: "Pedidos pausados agora",
    pausedHint: "Veja o cardápio e tente mais tarde.",
    statusUnknownBanner: "Conferindo o horário da loja",
    statusUnknownHint: "Veja o cardápio enquanto isso.",
    orderingUnavailableBanner: "Sem pedidos pelo site agora",
    orderingUnavailableHint: "Veja o cardápio ou fale com a loja.",
    // O aviso do topo rola embora. Quem chega pelo Instagram e toca num prato
    // precisa da mesma frase NO PONTO DO TOQUE, senão conclui que o site
    // quebrou — o card ficava com aparência normal e o toque não fazia nada.
    // "Dá para escolher agora e enviar quando ela reabrir" saiu (03/10): com a
    // loja fechada o cartão não abre o produto (`canOrder`) e o agendamento
    // saiu da loja (D-R3-2) — a frase prometia o que a tela não deixa fazer.
    closedItem: "Loja fechada agora.",
    closedItemHint: "Os pedidos voltam quando ela abrir.",
  },

  item: {
    addNamed: (name: string) => `Adicionar ${name} ao pedido`,
    addToOrder: "Adicionar ao pedido",
    update: "Atualizar item",
    unitPrice: "por unidade",
    inOrder: (n: number) => `${n} na sacola`,
    decreaseNamed: (name: string) => `Diminuir quantidade de ${name}`,
    increaseNamed: (name: string) => `Aumentar quantidade de ${name}`,
    noteLabel: "Alguma observação?",
    notePlaceholder: "Ex.: sem cebola, molho à parte",
    // Diz o que a observação NÃO resolve. Sem isso o cliente pede troca de item
    // ali e descobre na entrega que não valeu.
    noteHint: "A cozinha lê antes de preparar. Trocas de item não entram aqui.",
    close: "Fechar",
    added: (name: string, total: string) =>
      `${name} adicionado ao pedido. Total ${total}.`,

    // Complementos. A regra do grupo ("Escolha 1") vem do servidor, escrita
    // pelo mesmo código que a valida — aqui ficam só as frases da tela.
    requiredProgress: (done: number, total: number) =>
      done === total
        ? "Escolhas obrigatórias concluídas."
        : `${done} de ${total} escolhas obrigatórias concluídas.`,
    groupMissing: (faltam: number) =>
      faltam === 1
        ? "Falta escolher 1 opção."
        : `Faltam escolher ${faltam} opções.`,
    // O anuncio do leitor de tela quando o CTA foi tocado com grupo pendente.
    // Diz QUAL grupo, porque a tela ja rolou ate ele e a frase precisa casar
    // com o que apareceu sob o dedo.
    groupBlockedAnnounce: (grupo: string, faltam: number) =>
      faltam === 1
        ? `Falta escolher 1 opção em "${grupo}" para adicionar.`
        : `Faltam escolher ${faltam} opções em "${grupo}" para adicionar.`,
    noAdditional: "Sem adicional",
    optionOut: "Indisponível",
  },

  cart: {
    title: "Seu pedido",
    empty: "Seu pedido está vazio.",
    emptyHint: "Escolha um item do cardápio para começar.",
    emptyAction: "Ver o cardápio",
    edit: "Editar",
    // O rótulo visível é curto e o acessível diz DE QUEM: numa lista de seis
    // linhas, seis botões "Remover" iguais não dizem qual sai.
    editNamed: (name: string) => `Editar ${name}`,
    removeNamed: (name: string) => `Remover ${name} do pedido`,
    openWithCount: (n: number) =>
      `Ver sacola, ${n} ${n === 1 ? "item" : "itens"}`,
    removed: (name: string) => `${name} removido do pedido.`,
    missing: (falta: string) => `Faltam ${falta}`,
    minMissing: (falta: string) => `Faltam ${falta} para o pedido mínimo`,
    minReached: "Pedido mínimo atingido.",
    // O COMO, e nao so o quanto. "Faltam R$ 12,00" e diagnostico; sem uma saida
    // o cliente volta ao cardapio e caca sozinho um item que caiba.
    completeWith: "Complete com:",
    completeWithNamed: (nome: string, valor: string) =>
      `Adicionar ${nome} por ${valor} e atingir o pedido mínimo`,
    // Teto do link. O botão É a frase, como no pedido mínimo, e diz QUANTO
    // passou — "tire R$ 42,00" é acionável; "pedido muito grande" não é.
    overTotal: (excesso: string) => `Tire ${excesso} para enviar`,
    overTotalHint: (teto: string, excesso: string) =>
      `O limite é ${teto} por pedido. Tire ${excesso} ou fale com a loja.`,
    overItems: (excesso: number) =>
      excesso === 1
        ? "Tire 1 item para enviar"
        : `Tire ${excesso} itens para enviar`,
    overItemsHint: (teto: number) =>
      `O limite é ${teto} itens por pedido. Para mais, fale com a loja.`,
    // O cardápio muda durante o serviço; o cliente precisa saber ANTES de pagar.
    changedTitle: "Seu pedido precisa de uma atualização",
    changedRemoved: (name: string) =>
      `${name} ficou indisponível e saiu do pedido.`,
    changedInvalid: (name: string) =>
      `${name} precisa ser configurado novamente e saiu do pedido.`,
    changedRepriced: (name: string, from: string, to: string) =>
      `${name} passou de ${from} para ${to}.`,
    changedAck: "Entendi",
    remove: "Remover",
    subtotal: "Subtotal",
    // O desconto tem linha PRÓPRIA, e não some dentro do total: um total menor
    // sem uma linha explicando de onde veio a diferença faz o cliente conferir
    // a conta três vezes e ligar para a loja.
    discount: "Desconto",
    pickupNoFee: "Sem taxa na retirada",
    // As duas palavras da linha de taxa do rail (Tela 04, .rail-total).
    pickupFee: "Taxa de retirada",
    free: "Grátis",
    deliveryFee: "Taxa de entrega",
    // A taxa só existe depois da cotação. Enquanto não existe, a linha diz
    // isso — em vez de mostrar R$ 0,00 e virar cobrança surpresa no fim.
    deliveryFeePending: "Informe o endereço",
    total: "Total",
    checkout: "Continuar",
    // O botão É a frase quando falta valor. Botão cinza sem explicação faz o
    // cliente achar que o site quebrou.
  },

  // A faixa global de conexão. Diz o que CONTINUA funcionando e o que espera:
  // sem isso, a página parada parece quebrada — e quebrada é culpa do site.
  offline: {
    banner:
      "Sem conexão. O cardápio fica visível; o envio volta com a internet.",
  },

  checkout: {
    // Os chips de etapa do desktop (mockup Tela 05): a sacola já foi, o
    // pagamento é agora. Uma palavra cada — são marcos, não frases.
    stepBag: "Sacola",
    stepPayment: "Pagamento",
    confirmContact: "Confirmar meus dados",
    noteOptional: "Adicionar observação · opcional",
    payTitle: "Pagamento",
    // O bloco do endereço no fechamento. O título diz O QUE o bloco guarda e o
    // link "Alterar" diz o único gesto possível — o par padrão de todo bloco
    // escaneável desta tela.
    addressTitle: "Endereço da entrega",
    alter: "Alterar",
    // Diz o que a observação geral NÃO faz. Sem isso o cliente pede "tirar a
    // cebola do segundo lanche" aqui e a cozinha não tem como saber qual é.
    noteHint: "Recado para a loja. Trocas de item são feitas em cada produto.",
    slow: "Estamos confirmando seu pedido. Não feche esta página.",
    phoneLabel: "Telefone com DDD",
    phoneHint: "É por ele que a loja fala com você se precisar.",
    nameLabel: "Nome",
    namePlaceholder: "Como te chamar",
    noteLabel: "Observação do pedido",
    notePlaceholder: "Ex.: chego às 20h",
    submitting: "Enviando…",
    // O slot do CTA vira a frase que falta cumprir, como no pedido mínimo. É
    // um BOTÃO e leva ao passo que falta: com cara de botão e sem resposta ao
    // toque, o único caminho era um controle no meio da página até onde o
    // cliente não rolou.
    needAddress: "Informe o endereço para enviar.",
    needAddressAction: "Informe o endereço para enviar. Toque para preencher.",
    back: "Voltar",
    // O resumo do checkout deixou de ser leitura: corrigir uma quantidade não
    // pode custar dois passos para trás.
    editableSummary: "Ajuste o pedido aqui mesmo, se precisar.",
    forgetData: "Esquecer meus dados neste aparelho",
    forgetDataDone: "Pronto. Este aparelho não guarda mais seus dados.",
    forgetDataHint:
      "Apaga nome, telefone, endereço e links de pedidos guardados.",
    rememberData: "Lembrar meus dados neste aparelho",
    // UMA linha (veredito 28/08): a prosa completa mora no disclosure de
    // privacidade logo abaixo — dizer tudo duas vezes era o card gigante.
    rememberDataHint: "Opcional — sem marcar, nada fica guardado.",
    // O MESMO TITULO das outras seis folhas do aviso (conta, entrada, mesa):
    // o rascunho aprovado de 02/10/2026 chama o aviso de "Seus dados e
    // privacidade", e o cliente que o abriu no cadastro reconhece a mesma
    // folha no fechamento. O TEXTO do aviso saiu deste dicionario e mora em
    // `privacy-notice-text.ts` (versao 2026-10-02), fora do pacote da Home.
    privacyLink: "Seus dados e privacidade",
    recoverOrder: "Verificar o pedido sem duplicar",
    recoveringOrder: "Verificando pedido…",
    pixTiming: "Você paga pelo Pix na próxima etapa.",
    cardTiming: "Pagamento sujeito à confirmação do seu banco.",
    // Curta e numa linha (09/11/2026): "Este envio nao faz uma cobranca
    // online" quebrava em tres linhas no celular e soava como aviso de erro.
    pickupPaymentTiming: "Nada é cobrado agora: você paga ao retirar.",
    deliveryPaymentTiming: "Nada é cobrado agora: você paga na entrega.",
    // O convite de voltar ao cardapio de dentro do resumo (mockup .ck-add).
    // O "+" e parte do rotulo do mockup, nao um icone.
    addMore: "+ Adicionar mais itens",
  },

  coupon: {
    title: "Cupom de desconto",
    // O campo nasce COLAPSADO atrás desta frase: quem tem cupom é minoria, e
    // um campo aberto no meio do fechamento é uma pergunta a mais para todo
    // mundo — inclusive um convite a sair da página para caçar um código.
    have: "Tenho um cupom",
    minimum: (value: string) => `Válido a partir de ${value} em produtos.`,
    missing: (value: string) => `Acrescente ${value} em produtos para este desconto voltar a valer.`,
    automatic: "Frete grátis aplicado automaticamente",
    refresh: "Atualizar desconto",
    refreshHint: "Sua sacola mudou. Atualize o desconto antes de enviar.",
    placeholder: "Digite o código",
    apply: "Aplicar",
    checking: "Conferindo…",
    remove: "Remover cupom",
    // UMA frase para toda recusa — código que não existe, vencido, esgotado,
    // fora da modalidade ou sacola abaixo do mínimo. Não é preguiça de
    // escrever cinco: uma frase por motivo diria ao robô quais códigos EXISTEM,
    // e existir é a metade cara de descobrir uma promoção. O custo aceito é
    // real: quem está a R$ 12 do mínimo não é avisado disso.
    refused: "Cupom não aplicado.",
    refusedHint:
      "Confira o código com a loja; pode não valer aqui.",
    // Frete grátis é promoção da casa e ninguém digitou nada para ganhá-la: a
    // linha de desconto precisa dizer isso, senão o cliente procura o cupom que
    // ele não usou.
    freeShipping: "Frete grátis desta loja",
  },

  orders: {
    // "Pedir de novo" sem conta: a lista mora NESTE aparelho. Não há busca por
    // telefone e não vai haver — telefone é enumerável, e um formulário
    // "digite seu telefone" é um dump da agenda de clientes da loja.
    again: "Pedir de novo",
    track: "Acompanhar",
    // A FAIXA do cardápio, que substituiu o bloco de 492px. Ela fala de UM
    // pedido — o último — porque é o único que a pessoa costuma querer de volta
    // ao reabrir o link. Os outros continuam existindo na aba Pedidos.
    lastOrder: "Seu último pedido",
    items: (n: number) => `${n} ${n === 1 ? "item" : "itens"}`,
    // O que NÃO voltou precisa ser dito com nome. Uma sacola que reaparece
    // menor sem explicação é o cliente conferindo o total e não achando o erro.
    rebuilt: "Adicionamos ao seu pedido o que ainda está no cardápio.",
    missing: (nomes: string) => `Fora do cardápio hoje: ${nomes}.`,
    missingAll: "Nenhum item deste pedido está no cardápio hoje.",
    // Linha cujo complemento mudou não entra sozinha na sacola: o cliente
    // confirma no configurador. Sem esta frase, o item que não voltou parece
    // ter sumido sem explicação.
    review: (nomes: string) =>
      `As opções mudaram e precisam ser confirmadas: ${nomes}.`,
    /*
     * A FAIXA DE PEDIDO ATIVO (Onda 5). Um pedido confirmado deixou de
     * sequestrar o cardapio: ele vira uma faixa persistente com o estado REAL
     * vindo do tracking. Ate a primeira resposta chegar, a frase e NEUTRA —
     * "em andamento" e verdade em qualquer degrau; "em preparo" seria chute.
     * O convite e minusculo de proposito: e complemento da frase de estado,
     * nao um segundo titulo.
     */
    activeNeutral: "Pedido em andamento",
    activePreparing: "Pedido em preparo",
    activeTap: "toque para acompanhar",
    // Tres ou mais pedidos: uma faixa so, que abre a lista. Tres faixas
    // empilhadas empurrariam o cardapio para baixo da dobra — o defeito que a
    // faixa unica do historico ja veio consertar uma vez.
    activeMany: (n: number) => `${n} pedidos em andamento`,
    activeListTitle: "Pedidos em andamento",
  },

  fulfillment: {
    title: "Como você quer receber",
    // UMA palavra por lado, como no mockup-lei (Retirada | Entrega): os
    // rótulos longos quebravam "endereço" para a segunda linha dentro do
    // segmented — no celular E no desktop (captura do dono, 28/08). O que
    // cada modalidade significa continua dito por extenso no hint abaixo.
    pickup: "Retirada",
    delivery: "Entrega",
    // Cada opção diz o que CUSTA e quem se desloca. Sem isso o cliente escolhe
    // entrega e descobre a taxa duas telas depois.
    pickupHint: "Você busca no restaurante. Sem taxa.",
    deliveryHint: "Um entregador leva até você. A taxa depende da distância.",
    setAddress: "Informar endereço",
    changeAddress: "Trocar endereço",
  },

  /*
   * PEDIDO AGENDADO: SO O QUE O SERVIDOR E O ACOMPANHAMENTO AINDA FALAM.
   *
   * A loja deixou de oferecer o agendamento (decisao do dono, 02/10/2026; R3,
   * C9): sairam o bloco "Quando", os horarios e o "Agendar pedido" da loja
   * fechada, e com eles as frases daquela tela. O servidor continua aceitando
   * `scheduledFor`, entao ficam as recusas que o envio congelado ainda
   * traduz (`scheduleProblemMessage`, `checkout-failure`) e as pecas da
   * frase "Agendado para amanha as 20:30" do pedido que ja existe.
   */
  schedule: {
    tooSoon: (minutos: number) =>
      `Agende com pelo menos ${minutos} min de antecedência.`,
    tooFar: (dias: number) => `Dá para agendar até ${dias} dias à frente.`,
    invalid: "Escolha o dia e a hora do pedido.",
    disabled: "Esta filial não recebe pedidos agendados agora.",
    // A recusa do SERVIDOR (horário fora da agenda, piso ou teto por diferença
    // de relógio). O título é a frase dele; isto diz o gesto que resolve.
    refusedHint: "Escolha outro dia ou horário e envie de novo.",
    // As peças da frase do agendamento. "hoje"/"amanhã" entram no meio de uma
    // frase, e por isso são minúsculas; o dia da semana já vem assim do Intl.
    dayToday: "hoje",
    dayTomorrow: "amanhã",
    when: (dia: string, hora: string) => `${dia} às ${hora}`,
    scheduledFor: (quando: string) => `Agendado para ${quando}`,
  },

  address: {
    title: "Onde entregamos?",
    postalCodeLabel: "CEP",
    postalCodePlaceholder: "00000-000",
    postalCodeHint: "Só o CEP. A rua, o bairro e a taxa a gente descobre.",
    looking: "Buscando o endereço…",
    numberLabel: "Número",
    numberPlaceholder: "Ex.: 1024",
    withoutNumber: "Endereço sem número",
    complementLabel: "Complemento",
    complementOptional: "opcional",
    complementPlaceholder: "Ex.: apto 42, bloco B",
    referenceLabel: "Ponto de referência",
    referencePlaceholder: "Ex.: portão verde ao lado da farmácia",
    // Diz o BENEFÍCIO operacional, não "ajude a gente": referência é o que
    // impede a ligação do entregador na porta errada.
    referenceHint: "Uma referência evita o entregador ligar procurando você.",

    useLocation: "Usar minha localização",
    locating: "Lendo a localização…",
    // Negar a permissão não é erro e não trava nada. A frase não insiste e não
    // volta a pedir.
    locationDenied:
      "Seguimos com o endereço digitado. Se quiser, ajuste o ponto no mapa.",
    locationFailed:
      "Não deu para ler a localização agora. O endereço digitado já serve.",
    locationDone: "Localização usada para marcar o ponto.",

    pinTitle: "Confirme o ponto da entrega",
    pinHint: "Confira se o ponto marca a entrada certa.",
    approximateReviewHint: "Posição aproximada: ajuste o ponto na entrada ou confira o endereço.",
    approximateReview: "Conferi a rua e o número. Entendo que a posição no mapa é aproximada.",
    pinAdjust: "Ajustar ponto",
    mapZoom: "Escala do mapa",
    mapZoomOut: "Ver uma área maior",
    mapZoomIn: "Aproximar a entrada",
    pinDrag:
      "Arraste o mapa até o pino ficar na entrada (as setas também movem).",
    pinSave: "Confirmar ponto",
    pinCancel: "Manter como estava",
    pinReset: "Voltar ao ponto inicial",
    pinMoveLabel: "Mover o mapa para posicionar o pino",
    pinValue: (latitude: string, longitude: string) =>
      `Ponto selecionado: latitude ${latitude}, longitude ${longitude}.`,
    pinCredit: "© Mapbox © OpenStreetMap",
    // Aproximado é um aviso, não um bloqueio: o pedido continua possível.
    pinApproximate:
      "Marcação aproximada: ajuste o ponto para o entregador achar a porta.",
    // Sem token de mapa a tela não quebra: some o mapa, fica o endereço.
    mapUnavailable: "Mapa indisponível. A entrega usa o endereço acima; confira CEP e número.",
    mapRetry: "Tentar carregar o mapa novamente",
    mapLoading: "Carregando o mapa…",
    outOfRangeDeliveryOnly: "Confira o endereço ou escolha outro local dentro da área de entrega.",

    feeLabel: "Taxa de entrega",
    // O lugar da taxa antes de ela existir. Diz COMO fazê-la aparecer, em vez
    // de um "carregando" que não está carregando nada.
    etaLabel: (minutes: number) => `${minutes} min até a porta`,
    distanceLabel: (km: string) => `${km} km do restaurante`,

    // Fora da área NÃO é culpa de quem mora longe. A frase diz o que sobra.
    outOfRange: "Este endereço está fora da área de entrega.",
    outOfRangeHint:
      "A retirada no balcão continua disponível para este pedido.",
    // A distância MEDIDA pela cotação, não uma estimativa: é o número que
    // explica o "fora da área" sem culpar quem mora longe.
    outOfRangeDistance: (km: string) =>
      `Seu endereço fica a ${km} km do restaurante.`,
    switchToPickup: "Mudar para retirada",

    needNumber: "Digite o número para calcular a taxa.",
    needPostalCode: "Informe o CEP e o número para continuar.",
    // O bloqueio é um BOTÃO e leva ao campo que falta: com cara de botão e sem
    // resposta ao toque, o cliente tocava, nada acontecia, e não havia como
    // saber qual dos dois campos era o problema.
    needPostalCodeAction:
      "Informe o CEP e o número para continuar. Toque para preencher.",
    outOfRangeAction:
      "Este endereço está fora da área de entrega. Toque para ver a saída.",
    postalCodeUnknown: "Não encontramos esse CEP.",
    postalCodeUnknownHint:
      "Confira os oito dígitos com o carteiro do bairro ou tente o CEP da rua.",
    // A tela ficou velha (aba aberta desde ontem, chave trocada no servidor).
    // O app já tentou renovar a sessão sozinho e refazer a cotação; se o
    // cliente está lendo isto, aquilo não bastou. A dica NÃO manda conferir o
    // CEP: o endereço está certo, quem envelheceu foi a página.
    staleSession: "Página aberta há muito tempo.",
    staleSessionHint:
      "Recarregue; sacola e endereço ficam guardados.",
    reload: "Recarregar a loja",
    quoteFailed: "Não conseguimos calcular a taxa agora.",
    locationUnavailable: "Não conseguimos localizar esse endereço agora.",
    locationUnavailableHint: "Tente calcular novamente. O CEP e o número continuam preenchidos.",
    quoteRetry: "Calcular entrega novamente",
    quoteFailedHint:
      "Confira o CEP e o número, ou tente de novo em alguns segundos.",
    quoteTooMany: "Muitas consultas em pouco tempo.",
    // A janela deste teto é de DEZ minutos. "Aguarde alguns segundos" fazia o
    // cliente obedecer, falhar de novo e desistir achando que o site quebrou.
    // Quando o servidor declara `Retry-After`, é o número dele que vai para a
    // tela; quando não declara, a frase não inventa tempo nenhum.
    quoteTooManyWait: (espera: string) =>
      `Tente de novo em ${espera}, ou escolha retirar no balcão.`,
    quoteTooManyHint:
      "Espere um pouco antes de tentar de novo, ou escolha retirar no balcão.",
    // Teto AGREGADO da loja, não da pessoa que está na tela. "Confira o CEP e o
    // número" (a dica genérica) mandaria o cliente reler um endereço que está
    // certo; a saída aqui é esperar ou trocar de modalidade.
    quotaExhausted:
      "A loja atingiu o limite de consultas de entrega desta hora.",
    quotaExhaustedHint:
      "Tente de novo em alguns minutos ou escolha retirar no balcão.",

    confirm: "Entregar aqui",
    confirming: "Calculando…",
  },

  payment: {
    // O titulo visivel do bloco vem de checkout.payTitle ("Pagamento", Tela
    // 02); este e a legend em .shop-sr do fieldset, que segue frase inteira
    // para leitor de tela.
    title: "Como você vai pagar",
    cash: "Dinheiro",
    card: "Cartão na entrega",
    pix: "Pix na entrega",
    // O MESMO NOME na entrega e na retirada (09/11/2026, pedido do dono): é a
    // forma que o cliente conhece do iFood. Onde se paga quem diz é a linha de
    // apoio do card ("Você paga no balcão, ao retirar") e o título do grupo.
    cardPickup: "Cartão na entrega",
    pixPickup: "Pix na entrega",
    // AS BANDEIRAS NO RÓTULO. Ninguém diz "vou pagar com vale-refeição": diz
    // "vocês têm Sodexo?". O cliente procura o nome que está no cartão da
    // carteira dele, e "Vale-refeição" sozinho faz metade não reconhecer o
    // próprio benefício. Só aparece onde a filial se credenciou.
    voucher: "Vale-refeição",
    voucherHint: "Confirme com a loja a bandeira do seu vale.",
    noneAvailable: "Sem forma de pagamento agora.",
    noneAvailableHint: "Fale com a loja ou tente em alguns minutos.",
    // Na CONFIRMAÇÃO a escolha já foi feita: repetir as quatro bandeiras ali
    // seria uma linha longa para reconhecer um cartão que o cliente já pegou.
    voucherPlaced: "Vale-refeição",
    // Pergunta pelo VALOR, não pelo troco: o cliente sabe com quanto vai pagar,
    // a conta é nossa.
    changeFor: "Troco para",
    changeOther: "Vou pagar com quanto?",
    // Mostrar o troco calculado tira a dúvida antes de o entregador sair.

    // Cada forma diz ONDE e QUANDO se paga. Sem isso, "Pix na entrega" parece
    // um checkout online que a loja não tem.
    cashHint: "Você paga em dinheiro na entrega.",
    cardHint: "A maquininha vai junto com o pedido.",
    pixHint: "O Pix é feito na entrega, com o entregador.",
    atPickup: "Você paga no balcão, ao retirar.",

    // PAGAR AGORA, dentro do site. Só aparece onde a loja habilitou — e a
    // frase diz que o código sai na próxima tela, para ninguém achar que o
    // pedido já foi cobrado ao tocar no card.
    // Só "Pix", sem o marcador de tempo (veredito do dono, 28/08): o QUANDO já
    // está na linha de apoio de cada card — aqui "o código sai na confirmação",
    // na forma de baixo "o Pix é feito na entrega". O rótulo curto é o que a
    // pessoa procura ao correr a lista.
    pixOnline: "Pix",
    pixOnlineHint: "O código sai na confirmação do pedido.",
    // A explicação que se abre SOB o card quando o Pix é escolhido. Diz as duas
    // coisas que tiram a dúvida de quem hesita: nada é cobrado nesta tela, e
    // onde o código vai aparecer.
    pixOnlineExpanded:
      "Depois, copie o código Pix ou leia o QR Code no app do banco.",
    // A forma que o VALOR apagou continua na lista — apagada e com o motivo.
    // Sumir com ela faria quem sempre pagou em dinheiro concluir que a página
    // quebrou; mostrá-la ativa prometeria um pagamento que o servidor recusa.
    onDeliveryUnavailable: (teto: string) =>
      `Indisponível para pedidos acima de ${teto}.`,

    /*
     * CARTÃO PAGO AQUI. Só estas três frases moram neste dicionário — o resto
     * do formulário de cartão vive em `card-strings.ts`, que só o pedaço
     * carregado sob demanda importa.
     *
     * Não é organização: é peso. Este arquivo viaja no pacote de ENTRADA, o
     * que alguém que abriu o link no Instagram espera para ver o primeiro
     * preço. As vinte e tantas frases de rótulo, erro e 3-D Secure só fazem
     * sentido depois de a pessoa escolher cartão, e quem paga em dinheiro
     * jamais deve baixá-las.
     *
     * "Cartão de crédito" e não "Cartão agora" (veredito do dono, 28/08):
     * nomear a forma pelo que ela É lê melhor na lista, e o QUANDO já vem na
     * linha de apoio logo abaixo ("Crédito pelo site") e no card de
     * baixo, que diz "na maquininha".
     */
    cardOnline: "Cartão de crédito",
    cardOnlineHint: "Crédito pelo site, com confirmação do banco.",
    // O parcelamento é o que decide o pedido caro, então ele aparece ANTES do
    // toque — descobrir "em até 6x" só dentro do formulário é descobrir tarde.
    cardOnlineInstallmentsHint: (parcelas: number) =>
      `Crédito pelo site, em até ${parcelas}x.`,
    // Na confirmação a bandeira e as parcelas já não importam: importa saber
    // que este pedido não se paga de novo na porta.
    cardOnlinePlaced: "Cartão pelo site",
    // O formulário do cartão é um pedaço carregado sob demanda. Entre o toque
    // no card e o pedaço chegar há uma janela — curta, mas real num 3G ruim —
    // em que apertar "Pagar" não tem o que ler.
    cardNotReady: "Aguarde o formulário do cartão terminar de carregar.",
    // Quando a loja EXIGE o pré-pagamento acima de um valor, as outras formas
    // somem. Sem esta frase o cliente que sempre pagou em dinheiro conclui que
    // a página quebrou.
    prepayRequired: (teto: string) =>
      `Acima de ${teto}, esta loja recebe só com pagamento na hora do pedido.`,
    // Respostas curtas a pergunta, numa linha cada (09/11/2026): "Levo o valor
    // exato" e "Vou precisar de troco" quebravam no meio do botão.
    needsChange: "Precisa de troco?",
    exactAmount: "Não preciso",
    exactOnly: "Sem troco aqui: separe o valor certinho.",
    needChange: "Outro valor",
    exactConfirm: "Levo o valor certinho",
    changePlaceholder: "Ex.: 50,00",
    changeBackLead: "Troco de", changeBackTail: ". A loja separa antes de sair.",
    changeCap: (teto: string) => `Esta loja leva troco de até ${teto}.`,
    changeInvalid: "Informe com quanto você vai pagar. Ex.: 50,00",
    changeRequired: "Escolha se precisa de troco.",
    changeTooLow: (total: string) =>
      `Precisa ser pelo menos ${total}, que é o total do pedido.`,
    changeTooHigh: (teto: string) => `Esta loja leva troco de até ${teto}.`,
  },

  track: {
    // A verdade operacional: o restaurante ainda vai confirmar. Dizer
    // "confirmado" aqui seria mentir sobre o estado.
    pendingTitle: "Aguardando a confirmação da loja",
    pendingBody: "Assim que a cozinha aceitar, seu pedido entra na fila.",
    /*
     * A LOJA AINDA NAO RECEBEU ESTE PEDIDO — e as duas frases acima seriam
     * falsas aqui.
     *
     * Numa filial que exige pagamento antes, o pedido fica retido ate a
     * cobranca liquidar: a loja nao sabe que ele existe e a cozinha nao vai
     * aceitar nada. Quem le "aguardando a confirmacao da loja" nessa situacao
     * ESPERA, e esperar e a unica coisa que nao resolve.
     *
     * O titulo diz o estado, e o corpo diz o que fazer — nesta ordem, porque a
     * pessoa le o titulo primeiro e precisa entender por que nada aconteceu
     * antes de saber o proximo passo.
     */
    awaitingPaymentTitle: "Falta o pagamento",
    awaitingPaymentBody:
      "Esta loja prepara depois de receber. Pague pelo código abaixo.",
    awaitingCardTitle: "Confirmando o pagamento",
    awaitingCardBody:
      "Pedido salvo, aguardando o banco. Acompanhe aqui antes de pagar de novo.",
    awaitingPixCodeTitle: "Pedido salvo; Pix indisponível",
    awaitingPixCodeBody:
      "Ele ainda não foi enviado para preparo; dá para cancelar este pedido.",
    awaitingUnknownPaymentBody:
      "Pedido salvo, aguardando a confirmação do pagamento. Veja abaixo.",
    /*
     * O AVISO DO TOPO EM 2 LINHAS (onda R5, achado A1 da galeria final).
     * Estes corpos so aparecem no aviso que desce quando o pedido anda
     * (`NotificationBanner`: titulo em negrito + esta linha), numa coluna de
     * ~192 px a 360 px. "O pedido esta a caminho do endereco que voce
     * informou." dava titulo + 2 linhas = 3, contra a regra do dono (no
     * maximo 2). Cada linha agora cabe numa so a 360 px — a guarda
     * `aviso-*` de `check-menu-browser-quality.mjs` mede cada etapa. Valem
     * tambem para a mesa (o titulo da mesa vem de `orderServiceTitle`), por
     * isso nenhuma fala de "entrega" fora da etapa de entrega.
     */
    acceptedTitle: "Pedido aceito",
    acceptedBody: "A loja confirmou.",
    // A jornada que o ticket público passou a acompanhar. Antes destas frases a
    // tela parava em "aceito" e o cliente ligava para perguntar se já tinha
    // saído — o passo mais ligado para a loja não tinha resposta na tela.
    preparingTitle: "Em preparo",
    preparingBody: "A cozinha já começou.",
    readyTitle: "Pedido pronto",
    readyBody: "Já saiu da cozinha.",
    readyPickupTitle: "Pronto para retirar",
    readyPickupBody: "Pode buscar no balcão.",
    dispatchedTitle: "Saiu para entrega",
    dispatchedBody: "A caminho do seu endereço.",
    deliveredTitle: "Pedido entregue",
    // "Bom apetite!" e a fala do desenho aprovado ("Pedido entregue. Bom
    // apetite!"). "Algo errado? Fale com a loja." dava 3 linhas a 360 px; o
    // caminho para reclamar continua no rodape (contato ou avaliacao).
    deliveredBody: "Bom apetite!",
    rejectedTitle: "A loja não pôde aceitar",
    // "Nada foi cobrado" SO quando e verdade (N1 da revisao de pagamento da
    // R5): este corpo e o do expirado valem quando o acompanhamento prova que
    // nada foi capturado (`nothingCharged`). Com dinheiro no meio o corpo
    // aponta para o bloco de pagamento (`stepCopy` no `DoneScreen`).
    rejectedBody: "Nada foi cobrado. Fale com o restaurante para entender.",
    // Cancelado depois do aceite. Nada de "nada foi cobrado" aqui: no
    // cancelamento pós-aceite o dinheiro pode já ter mudado de lugar, e a tela
    // não afirma o que não sabe.
    cancelledTitle: "O pedido foi cancelado",
    cancelledBody: "Fale com o restaurante para entender e resolver.",
    // Titulo curto (R5, A1): "O pedido expirou sem resposta" quebrava em 2
    // linhas no aviso do topo e, com o corpo, passava de 2. NEUTRO de proposito
    // (revisao de pagamento da R5, N1): o ticket com Pix NAO pago tambem expira
    // em 6 h, e a loja nunca o recebeu — "Sem resposta da loja" punha na conta
    // dela um silencio que nao era dela. E o texto que ja estava no ar, sem o
    // "sem resposta". O desfecho fica no corpo, abaixo — e o corpo abaixo so
    // vale sem cobranca capturada, como o `rejectedBody`.
    expiredTitle: "O pedido expirou",
    expiredBody: "Nada foi cobrado. Se ainda quiser, faça um novo pedido.",
    // Reabrir o link busca o pedido no servidor: existe um instante entre
    // abrir a página e a resposta chegar, e ele precisa dizer o que está
    // acontecendo em vez de piscar uma confirmação vazia.
    loadingTitle: "Carregando seu pedido",
    loadingBody: "Buscando a situação mais recente com a loja.",

    // PAGAMENTO POR PIX, dentro do site. Cada frase termina numa ação: pagar,
    // esperar ou combinar com a loja.
    payTitle: "Pagamento por Pix",
    /*
     * O MESMO BLOCO, OUTRO TÍTULO. Quem pagou no cartão lendo "Pagamento por
     * Pix" na confirmação conclui que pagou a coisa errada — e liga.
     *
     * Aqui não há código para copiar nem prazo para vencer: o cartão termina
     * no envio. Sobram três desfechos, e "confirmando" é um deles porque a
     * captura pode demorar alguns segundos depois do 3-D Secure.
     */
    payCardTitle: "Pagamento no cartão",
    /*
     * QUEM REABRIU O LINK não tem como saber a forma: o acompanhamento devolve
     * o ESTADO do pagamento e nada mais — nem método, nem provedor, nem valor
     * pago —, porque este link circula em grupo de família. Sem este título
     * neutro, a tela chutava "Pix" e afirmava a forma errada para metade dos
     * pedidos pagos no cartão.
     */
    payUnknownTitle: "Pagamento do pedido",
    payCardApproved: "Pagamento aprovado. A loja já foi avisada.",
    payCardPending:
      "Estamos confirmando o pagamento com o banco. Não é preciso pagar de novo.",
    payCardExpired:
      "O prazo de pagamento terminou. Confira o pedido antes de comprar de novo.",
    payVoidPendingUnknown:
      "Este pedido não será preparado. Se houve cobrança, a devolução aparece aqui.",
    payCopied: "Código copiado",
    payCopyFailed:
      "Não foi possível copiar. Selecione o código acima e copie manualmente.",
    payQrAlt: "QR Code do Pix deste pedido",
    payPaid: "Pagamento confirmado. A loja já foi avisada.",
    payExpired:
      "O código venceu. Fale com o restaurante para combinar o pagamento.",
    /*
     * O ESTORNO CONCLUÍDO — três frases porque são três verdades diferentes.
     *
     * Esta primeira (Pix, como todo nome sem sufixo deste bloco) vivia nos
     * DOIS ramos: quem pagou no cartão lia que o dinheiro tinha voltado por um
     * Pix que ele nunca fez, ia procurar no extrato, não achava — e ligava
     * para a loja por um estorno que já estava certo.
     *
     * O cartão precisa de frase própria por um segundo motivo: no Pix o
     * dinheiro volta em minutos, no cartão ele volta na fatura, e sem dizer
     * isso "foi estornado" vira uma promessa que a pessoa confere hoje à noite
     * e não encontra.
     *
     * A terceira é de quem REABRIU o link: a forma de pagamento mora só na
     * memória de quem acabou de enviar (ver `payUnknownTitle`), e afirmar um
     * trilho ali é chutar em metade dos pedidos.
     */
    payRefunded: "O pagamento foi devolvido pelo mesmo Pix.",
    payRefundedCard:
      "Estornado no cartão. A fatura pode levar alguns dias para mostrar.",
    payRefundedUnknown:
      "O pagamento foi devolvido pela mesma forma que você pagou.",
    /*
     * O ESTORNO EM ANDAMENTO — o estado em que o pedido pago e recusado passa
     * horas, e que ate agora nao tinha frase nenhuma.
     *
     * Ele nao e o mesmo que `payRefunded`: dizer "foi devolvido" antes de o
     * provedor devolver manda o cliente conferir o extrato e ligar quando nao
     * achar nada. A frase descreve a pendencia registrada e orienta acompanhar
     * a confirmacao, sem prometer execucao imediata nem prazo do banco.
     *
     * Sem afirmar o trilho: quem reabriu o link nao tem forma de pagamento na
     * memoria, e "pelo mesmo Pix" para um cartao seria a mentira que o titulo
     * neutro do bloco ja evita.
     */
    payRefundPending:
      "Há uma devolução pendente deste pagamento. Acompanhe por aqui.",
    // 202 sem cobrança: o provedor caiu e o pedido entrou assim mesmo. Não é
    // erro — o pedido existe, só o código não saiu.
    // Informa primeiro e so depois diz o caminho (revisao de UX da R3, m8: a
    // versao curta virou uma ordem de cancelar). O fato que importa continua:
    // pagar de outro jeito exige cancelar ANTES, ou haveria duas cobrancas.
    payUnavailable:
      "Pix indisponível. Para pagar de outro jeito, cancele antes.",
    // Reabriu o link: o código existe, mas nasceu na tela do envio e não é
    // guardado no aparelho. Dizer "não foi possível gerar" aqui seria mentir
    // sobre uma cobrança que está de pé.
    payPendingNoCode:
      "Pagamento não confirmado. Se você já pagou, isto muda aqui em instantes.",
    saveLink: "Guarde este link para acompanhar.",

    // CANCELAR O PEDIDO — só existe enquanto a loja não decidiu. Duas etapas
    // de propósito: um toque acidental não pode desfazer um jantar.
    cancelConfirmTitle: "Cancelar este pedido?",
    cancelConfirmBody:
      "A loja ainda não confirmou. Cancelando agora, o pedido não será preparado.",
    // Só aparece quando o pedido nasceu com cobrança Pix: quem já pagou
    // precisa saber que o dinheiro volta ANTES de decidir.
    cancelRefundNote:
      "Se você já pagou por Pix, o valor volta pelo mesmo Pix.",
    cancelConfirm: "Cancelar o pedido",
    cancelKeep: "Manter o pedido",
    cancelling: "Cancelando…",
    // 409: o aceite venceu a corrida. A frase não pede novo clique — a partir
    // daqui só a loja resolve, e a tela mostra o caminho até ela.
    cancelConflict:
      "A loja já aceitou e está preparando. Para cancelar, fale com o restaurante.",
    cancelFailed: "Não foi possível cancelar agora. Tente de novo.",
    // Desfecho ruim com cobrança ainda pendente: o código continua colável no
    // app do banco, e a tela precisa dizer para NÃO pagar.
    payVoidPending:
      "Não pague este código. Se você já pagou, o valor volta pelo mesmo Pix.",

    copyLink: "Copiar link do pedido",
    linkCopied: "Link copiado",
    copyFailed:
      "Não foi possível copiar o link. Use a barra de endereço do navegador.",
    shareLink: "Compartilhar pedido",
    shareTitle: "Acompanhar pedido",
    shareFailed:
      "Não foi possível abrir o compartilhamento. Copie o link do pedido.",
    pixFiveMinutes: "O código Pix vence em cinco minutos.",
    pixOneMinute: "O código Pix vence em um minuto.",
    pixExpiredAnnouncement: "O código Pix venceu.",
    statusChanged: (status: string) => `Situação atualizada: ${status}.`,

    // "Previsão" deixou de ser linha de tabela: virou o ETA hero (Onda 5).
    factPayment: "Pagamento",
    trailSent: "Pedido enviado",
    goneTitle: "Este link não responde mais.",
    goneHint:
      "Pode ter expirado. Fale com o restaurante antes de pedir de novo.",
  },

  errors: {
    // Cada erro diz o que aconteceu E o que fazer. Nenhum culpa o cliente.
    // E CABE EM DUAS LINHAS a 360 px (pedido do dono, 03/10/2026): o titulo e a
    // dica viram UMA frase no aviso de erro, entao os dois juntos ficam em ~78
    // caracteres. "Nada foi cobrado" fica sempre; o resto e a saida mais curta.
    storeClosed: "A loja fechou agora há pouco.",
    storeClosedHint: "Nada foi enviado. Volte no próximo horário.",
    itemGone: "Um item da sacola acabou.",
    itemGoneHint: "Revise a sacola para continuar.",
    /*
     * RAMIFICADO PELO `code` DO CORPO, nunca pelo status (ver
     * `state/checkout-failure.ts`). Até 02/09/2026 todo 409 recebia a dica de
     * loja fechada e todo 400 a de revisar a sacola — conselhos que não
     * resolviam Pix indisponível nem captcha vencido. Cada dica aqui diz a
     * saída real e se algo foi cobrado.
     */
    fulfillmentUnavailableHint:
      "Escolha outra forma de receber. Nada foi cobrado.",
    paymentUnavailableHint:
      "Escolha outra forma. Nada foi cobrado.",
    couponUnavailableHint: "Remova o cupom e envie de novo. Nada foi cobrado.",
    captcha: "Confirme que é você.",
    captchaHint:
      "Refaça a verificação e envie de novo. Nada foi cobrado.",
    // Recusa do envio por um detalhe técnico (chave de envio). O nome do
    // cabeçalho HTTP fica no code; a tela diz o que fazer.
    sendRefused: "Envio não concluído.",
    sendRefusedHint:
      "Nada foi cobrado nem criado. Recarregue e envie de novo.",
    // Frase do servidor no título (é ele que sabe o motivo); a dica é o que
    // vale para qualquer recusa: nada saiu, ajuste e reenvie.
    serverRefusedHint: "Nada foi cobrado. Ajuste e envie de novo.",
    storeBusy: "Loja com muitos pedidos agora.",
    storeBusyHint: (wait: string | null) =>
      `${wait ? `Tente em ${wait}.` : "Tente em alguns minutos."} Nada foi cobrado.`,
    /*
     * LIMITE DE TENTATIVAS DE PAGAMENTO. A pergunta de quem tentou quatro
     * vezes é uma só — "fui cobrado em alguma?" — e a resposta vem primeiro.
     * O servidor recusa antes de cobrar, então "esta tentativa não foi
     * cobrada" é sempre verdade. Sobre as anteriores, a tela diz o que sabe:
     * sem pedido em andamento neste aparelho, nenhuma cobrança ficou aberta;
     * com pedido em andamento, o lugar de pagar é ele — nunca um novo envio.
     */
    tooManyAttempts: "Muitas tentativas.",
    tooManyAttemptsHint: (wait: string | null) =>
      `Nada foi cobrado. ${wait ? `Espere ${wait}` : "Espere alguns minutos"} ou pague na entrega.`,
    // "Confira", e nao "pague": o pedido em andamento pode ser em dinheiro ou
    // ja estar pago (`hasActiveOrder` e qualquer pedido ativo) — revisao de UX
    // da R3, m8. E o sujeito tem nome ("Este envio"), sem o "Esta" solto.
    tooManyAttemptsOpenOrderHint: (_wait: string | null) =>
      "Este envio não foi cobrado. Confira o pedido em andamento.",
    // A cotação envelhece: taxa e distância congeladas há muito tempo não valem
    // mais. Recalcular é um toque, e o cliente precisa saber ONDE tocar.
    quoteStale: "Recalcule a taxa de entrega.",
    quoteStaleHint: "Toque em trocar endereço e confirme o ponto.",
    phone: "Confira o telefone: use DDD e número.",
    name: "Escreva um nome para a loja te chamar.",
    // Diz ONDE está o que falta, e não só que falta: o aviso mora num
    // disclosure que pode estar fechado, e "aceite o aviso" sem dizer onde é
    // uma parede sem maçaneta.
    privacyConsent:
      "Abra o aviso de privacidade e marque o aceite para enviar o pedido.",
    network: "Não conseguimos falar com a loja.",
    networkHint: "Confira sua conexão e tente de novo.",
    // Falha de REDE no envio: não afirmamos que o pedido não foi feito. O
    // servidor pode ter recebido, e a chave idempotente cobre o reenvio —
    // dizer "não enviado" faria o cliente ligar por um pedido já na cozinha.
    sendUnknown: "Envio sem confirmação.",
    sendUnknownHint:
      "Pode ter chegado. Verifique antes de enviar outro.",
    storeUnavailable:
      "Ainda não conseguimos confirmar se a loja está aceitando pedidos.",
    emptyOrder: "Escolha pelo menos um item antes de enviar.",
    minimumOrder: "O pedido ainda não atingiu o valor mínimo da loja.",
    maximumOrder: "O pedido passou do limite aceito por este link.",
    fulfillmentUnavailable: "Esta modalidade não está disponível nesta loja.",
    paymentUnavailable: "Esta forma de pagamento não está disponível agora.",
    storageRequired:
      "Este aparelho não guardou o envio. Libere o armazenamento do site.",
    // Sucesso opaco com total ZERADO. O servidor responde assim de propósito
    // contra robô e não muda; a defesa é toda do lado do cliente. Ao contrário
    // da falha de rede, aqui sabemos que nada nasceu — por isso a frase pode
    // mandar reenviar sem ressalva.
    notPlaced: "O pedido não foi registrado.",
    notPlacedHint:
      "Nada chegou à cozinha. Envie de novo.",
    notFound: "Este link não existe mais.",
    notFoundHint: "Peça o endereço atualizado ao restaurante.",
    retry: "Tentar de novo",
    /*
     * CARTÃO RECUSADO. A frase não pode dizer POR QUE, e isso é deliberado:
     * nem o provedor conta o motivo real (limite, suspeita de fraude, cartão
     * bloqueado), e inventar um mandaria o cliente resolver o problema errado
     * com o banco. O que a tela sabe é que aquele cartão não passou, e o que
     * ela pode oferecer são as duas saídas que existem.
     *
     * "Nada foi cobrado" precisa estar aqui: recusa sem essa frase faz o
     * cliente conferir a fatura e ligar para a loja por um dinheiro que nunca
     * saiu.
     */
    cardDeclined: "Pagamento não aprovado.",
    paymentAccountMismatch: "Falha na conta conectada da loja.",
    cardMethodUnresolved: "Cartão não processado.",
    cardMethodUnresolvedHint:
      "Escolha outra forma de pagamento ou fale com a loja.",
    paymentAccountMismatchHint:
      "Escolha outra forma de pagamento.",
    cardDeclinedHint:
      "Nada foi cobrado. Tente outro cartão ou outra forma.",

    /*
     * O BANCO PEDIU CONFIRMAÇÃO — e esta é a frase mais fácil de escrever
     * errado desta tela inteira.
     *
     * As duas saídas óbvias são MENTIRA. "Pagamento aprovado" manda a cozinha
     * separar comida que ninguém pagou. "Cartão recusado" manda o cliente
     * ligar para o banco por um cartão que o banco não recusou — ele pediu
     * para falar com o dono antes de decidir, que é o oposto de negar.
     *
     * Então a frase diz as três coisas verdadeiras, nesta ordem: o banco quer
     * confirmar, a compra NÃO foi concluída, e o caminho que termina o pedido
     * hoje é outra forma de pagamento. Sem a terceira, o cliente fica olhando
     * para uma tela que descreve um problema e não oferece saída — que é como
     * se abandona um checkout preenchido até o fim.
     *
     * "Nada foi cobrado" repete o que a recusa já dizia, e repete de
     * propósito: é a informação que decide se a pessoa vai conferir a fatura e
     * ligar para a loja.
     */
    cardChallenge: "O banco quer confirmar a compra.",
    cardChallengeHint:
      "Nada foi cobrado. Pague de outra forma.",
  },

  // Falar com a loja. Quatro frases mandavam o cliente "falar com o
  // restaurante" sem dar como — quatro becos sem saída, e todos em momentos em
  // que o pedido já não pode andar sozinho. Só aparece quando a filial
  // publicou um telefone; sem ele, a frase antiga continua valendo.
  contact: {
    call: "Falar com a loja",
  },

  a11y: {
    loading: "Carregando",
  },
} as const;
