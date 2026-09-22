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
    // Faixa, não promessa: cozinha não é determinística e prometer "30 min"
    // cria uma dívida que a operação paga no telefone.
    // Fala do RESULTADO, não do processo: o cliente quer saber quando come.
    prepReady: (min: number, max: number) => `Pronto em ${min}–${max} min`,
    pickupOnly: "Retirada no balcão",
    minOrder: (value: string) => `Pedido mínimo ${value}`,
    // O CARTÃO FECHADO responde a pergunta de quem chegou: "quando abre?".
    // Três formas porque "hoje às 19:00" informa mais que "sexta-feira às
    // 19:00" quando É sexta — a pessoa não deveria ter de saber que dia é.
    opensToday: (time: string) => `Abre hoje às ${time}`,
    opensTomorrow: (time: string) => `Abre amanhã às ${time}`,
    opensOn: (weekday: string, time: string) => `Abre ${weekday} às ${time}`,
    // O quanto falta, em pílula — só quando falta POUCO o suficiente para o
    // número significar "espera que já abre" (a régua mora em next-open.ts).
    opensCountdown: (value: string) => `em ${value}`,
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
    searchEmpty: "Nenhum item com esse nome.",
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
    // Tempo de preparo do ITEM, quando o cardapio o manda. "~" porque cozinha
    // nao e deterministica: numero seco viraria promessa.
    prepChip: (min: number) => `~${min} min`,
    soldOutLong: "Este item acabou por hoje e não pode ser adicionado.",
    empty: "O cardápio ainda não foi publicado.",
    emptyHint: "Fale com o restaurante para saber o que tem hoje.",
    closedBanner: "A loja está fechada agora.",
    closedBannerHint:
      "Você pode ver o cardápio, mas não dá para enviar pedido agora.",
    statusUnknownBanner: "Estamos conferindo se a loja está aceitando pedidos.",
    statusUnknownHint:
      "Você pode ver o cardápio; o envio fica bloqueado até o status voltar.",
    orderingUnavailableBanner:
      "Esta loja não está recebendo pedidos pelo site agora.",
    orderingUnavailableHint:
      "Você pode ver o cardápio, mas retirada e entrega estão indisponíveis.",
    // O aviso do topo rola embora. Quem chega pelo Instagram e toca num prato
    // precisa da mesma frase NO PONTO DO TOQUE, senão conclui que o site
    // quebrou — o card ficava com aparência normal e o toque não fazia nada.
    closedItem: "A loja está fechada e não aceita pedidos agora.",
    closedItemHint: "Dá para escolher agora e enviar quando ela reabrir.",
  },

  item: {
    add: "Adicionar",
    addNamed: (name: string) => `Adicionar ${name} ao pedido`,
    addToOrder: "Adicionar ao pedido",
    update: "Atualizar item",
    unitPrice: "por unidade",
    inOrder: (n: number) => `${n} no pedido`,
    decrease: "Diminuir quantidade",
    increase: "Aumentar quantidade",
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
    // "Ver sacola" e nao "Ver pedido": a pill flutuante abre a SACOLA — o
    // pedido, com nome e pagamento, so existe no fechamento. A palavra da pill
    // tem de ser a mesma da camada que ela abre.
    view: "Ver sacola",
    openWithCount: (n: number) =>
      `Ver sacola, ${n} ${n === 1 ? "item" : "itens"}`,
    removed: (name: string) => `${name} removido do pedido.`,
    undo: "Desfazer",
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
      `Este link envia até ${teto} por pedido. Tire ${excesso} da sacola ou fale com a loja.`,
    overItems: (excesso: number) =>
      excesso === 1
        ? "Tire 1 item para enviar"
        : `Tire ${excesso} itens para enviar`,
    overItemsHint: (teto: number) =>
      `Este link envia até ${teto} itens por pedido. Para pedidos maiores, fale com a loja.`,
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
      "Você está sem conexão. O cardápio continua visível; envio e atualização voltam com a internet.",
  },

  checkout: {
    pageTitle: "Finalizar pedido",
    // Os chips de etapa do desktop (mockup Tela 05): a sacola já foi, o
    // pagamento é agora. Uma palavra cada — são marcos, não frases.
    stepBag: "Sacola",
    stepPayment: "Pagamento",
    // Os titulos dos blocos sao os da Tela 02 do mockup, palavra a palavra.
    whoTitle: "Seus dados",
    confirmContact: "Confirmar meus dados",
    noteOptional: "Adicionar observação · opcional",
    payTitle: "Pagamento",
    // O bloco do endereço no fechamento. O título diz O QUE o bloco guarda e o
    // link "Alterar" diz o único gesto possível — o par padrão de todo bloco
    // escaneável desta tela.
    addressTitle: "Endereço da entrega",
    alter: "Alterar",
    // O bloco nasce ABERTO (Tela 02): o rotulo nomeia o bloco, nao a acao.
    reviewOrder: (n: number) =>
      `Seu pedido · ${n} ${n === 1 ? "item" : "itens"}`,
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
    /*
     * A CTA DIZ O QUE VAI ACONTECER — e só o que a tela consegue provar.
     *
     * "Enviar pedido" não informava nada: haverá cobrança agora? A loja aceita
     * na hora? O cliente tocava sem saber se estava pagando.
     *
     * São DUAS e não três, de propósito. O payload público não traz
     * `autoAccept`, então a tela NÃO sabe se um humano vai revisar. "Confirmar
     * pedido" prometeria aceite imediato que a loja pode não dar — e a tela
     * seguinte diz "Aguardando a confirmação da loja". Prometer menos e entregar
     * mais é a única direção segura deste erro: com aceite automático ligado, a
     * confirmação chega em segundos e ninguém se sente enganado.
     */
    submit: "Enviar para confirmação",
    /** Paga agora, dentro do site: aqui a palavra tem de ser "pagar". */
    submitPay: "Pagar",
    submitting: "Enviando…",
    payAtPickup: "Você paga na retirada.",
    payAtDelivery: "Você paga na entrega.",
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
    privacyLink: "Quem recebe seus dados e como falar com eles",
    // A NOTA SOBRE ESTE APARELHO, e só ela: o que o restaurante faz com os
    // dados agora é dito, linha a linha, no aviso acima (`privacyNotice`), e
    // repetir a mesma frase duas vezes no mesmo bloco era o cartão gigante que
    // o veredito de 28/08 recusou. O prazo de 30 dias entrou em 02/09/2026,
    // junto com o carimbo que a loja passou a gravar no armazenamento local.
    privacyBody:
      "Este aparelho só guarda nome, telefone e endereço para a próxima visita se você marcar a opção acima — e por 30 dias, renovados a cada pedido.",
    /*
     * O AVISO DE PRIVACIDADE, escrito por linhas e não por parágrafo (02/09).
     *
     * Cada linha responde UMA pergunta da lei — quem trata, para quê, por
     * quanto tempo, como falar com quem responde — porque um bloco de prosa
     * dentro de um disclosure no meio do checkout é exatamente o que ninguém
     * lê. A versão fecha a lista: é ela que fica gravada no pedido.
     *
     * O CONTROLADOR É O RESTAURANTE, e o nome vem do perfil público dele. Não
     * há campo de razão social nem de CNPJ no sistema (medido em 02/09/2026),
     * então o aviso identifica pelo nome e pelo endereço publicados, que é a
     * identificação possível e verdadeira. Inventar uma razão social seria
     * pior que a lacuna.
     */
    privacyNotice: {
      controller: (name: string, address: string | null) =>
        address
          ? `Quem trata seus dados é ${name}, ${address} — é o restaurante que recebe o pedido, não o aplicativo.`
          : `Quem trata seus dados é ${name} — é o restaurante que recebe o pedido, não o aplicativo.`,
      purpose:
        "Nome, telefone e endereço são usados só para preparar, cobrar e entregar este pedido. Não são vendidos nem usados para propaganda.",
      retention:
        "O restaurante guarda o pedido pelo prazo da obrigação fiscal; o cadastro que ele mantiver de você tem prazo próprio e pode ser apagado a pedido.",
      rights: (phone: string | null) =>
        phone
          ? `Para ver, corrigir ou apagar seus dados, fale com o restaurante pelo ${phone}.`
          : "Para ver, corrigir ou apagar seus dados, fale com o restaurante pelo canal de atendimento dele.",
      version: (version: string) => `Versão deste aviso: ${version}.`,
    },
    /*
     * O ACEITE — um ato afirmativo, e não uma linha de rodapé.
     *
     * O rótulo diz ACEITAR O AVISO, e não "autorizo o tratamento": os dados do
     * pedido são tratados para EXECUTAR O PEDIDO (art. 7, V), não por
     * consentimento. Pedir uma autorização que a pessoa não pode negar sem
     * perder o serviço é justamente o consentimento que a lei não reconhece
     * (art. 8, §§ 3º e 4º) — e ainda assim a pessoa precisa ter LIDO. O que
     * fica gravado é o aceite do aviso, com data e versão.
     */
    privacyAccept: "Li e aceito o aviso de privacidade acima",
    privacyAcceptHint:
      "Obrigatório para enviar. Fica registrado com a data e a versão do aviso.",
    recoverOrder: "Verificar o pedido sem duplicar",
    recoveringOrder: "Verificando pedido…",
    // A linha sob o CTA de pagar (Tela 02 do mockup): a razao de a pessoa
    // continuar, dita ANTES de ela hesitar. Cadeado ao lado, nunca sozinho.
    secureLine: "Confira os dados antes de enviar",
    pixTiming: "Você paga pelo Pix na próxima etapa.",
    cardTiming: "Pagamento sujeito à confirmação do seu banco.",
    pickupPaymentTiming: "Você paga na retirada. Este envio não faz uma cobrança online.",
    deliveryPaymentTiming: "Você paga na entrega. Este envio não faz uma cobrança online.",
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
    conditions: "Condições do desconto",
    minimum: (value: string) => `Válido a partir de ${value} em produtos.`,
    missing: (value: string) => `Acrescente ${value} em produtos para este desconto voltar a valer.`,
    automatic: "Frete grátis aplicado automaticamente",
    refresh: "Atualizar desconto",
    refreshHint: "Sua sacola mudou. Atualize o desconto antes de enviar.",
    placeholder: "Digite o código",
    apply: "Aplicar",
    checking: "Conferindo…",
    // Diz o CÓDIGO aplicado: numa loja que roda três promoções, "cupom
    // aplicado" não conta ao cliente qual delas ele conseguiu.
    applied: (code: string) => `Cupom ${code} aplicado.`,
    remove: "Remover cupom",
    // UMA frase para toda recusa — código que não existe, vencido, esgotado,
    // fora da modalidade ou sacola abaixo do mínimo. Não é preguiça de
    // escrever cinco: uma frase por motivo diria ao robô quais códigos EXISTEM,
    // e existir é a metade cara de descobrir uma promoção. O custo aceito é
    // real: quem está a R$ 12 do mínimo não é avisado disso.
    refused: "Não foi possível aplicar este cupom.",
    refusedHint:
      "Confira o código com a loja. Ele pode ter vencido, ter acabado ou não valer para este pedido.",
    // Frete grátis é promoção da casa e ninguém digitou nada para ganhá-la: a
    // linha de desconto precisa dizer isso, senão o cliente procura o cupom que
    // ele não usou.
    freeShipping: "Frete grátis desta loja",
  },

  orders: {
    // "Pedir de novo" sem conta: a lista mora NESTE aparelho. Não há busca por
    // telefone e não vai haver — telefone é enumerável, e um formulário
    // "digite seu telefone" é um dump da agenda de clientes da loja.
    hint: "Ficam guardados só neste aparelho.",
    again: "Pedir de novo",
    track: "Acompanhar",
    // A FAIXA do cardápio, que substituiu o bloco de 492px. Ela fala de UM
    // pedido — o último — porque é o único que a pessoa costuma querer de volta
    // ao reabrir o link. Os outros continuam existindo, atrás de "Informações".
    lastOrder: "Seu último pedido",
    allOrders: "Meus pedidos neste aparelho",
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
    forget: "Apagar meus pedidos deste aparelho",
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
   * PARA AGORA OU PARA MAIS TARDE.
   *
   * O servidor aceita pedido agendado desde sempre e a loja nunca perguntou.
   * As frases seguem a regra da casa: o número vem com unidade, e a recusa diz
   * o que fazer — aqui, sempre escolher outro horário, nunca "tente de novo".
   */
  schedule: {
    startOrder: 'Agendar pedido',
    title: "Quando você quer",
    // Duas palavras por lado, como o segmented de modalidade: o que cada uma
    // significa fica no hint, e não dentro do botão.
    now: "Para agora",
    later: "Agendar",
    nowHint: "A cozinha começa assim que a loja confirmar o pedido.",
    laterHint: "Escolha o dia e a hora. A loja confirma no envio.",
    fieldLabel: "Dia e hora",
    /*
     * O QUE ESTA TELA NÃO SABE, dito antes de a pessoa escolher.
     *
     * O cabeçalho público da loja não publica os horários de funcionamento, e
     * inventar uma janela seria prometer um atendimento que a agenda da filial
     * pode recusar. A frase troca a promessa por uma expectativa honesta.
     */
    fieldHint: "Escolha um horário em que a loja atende.",
    /*
     * A DICA DE QUEM CHEGOU COM A LOJA FECHADA (29/08).
     *
     * Ela diz a HORA da volta porque essa é a única informação que resolve o
     * problema de quem abriu o link à uma da manhã. "A loja confirma no envio"
     * — a dica normal — é verdadeira e inútil aqui: a pessoa não está em
     * dúvida sobre a confirmação, está em dúvida sobre que horas dá para pedir.
     */
    closedHint: (quando: string) =>
      `A loja está fechada agora e volta a receber ${quando}. Agende a partir daí.`,
    // Sem `nextOpenAt` (filial sem horário cadastrado, ou abertura além do teto
    // de dias) não há hora para prometer — e prometer uma seria pior que calar.
    closedHintNoTime:
      "A loja está fechada agora. Escolha um horário em que ela atende.",
    tooSoon: (minutos: number) =>
      `Agende com pelo menos ${minutos} min de antecedência.`,
    tooFar: (dias: number) => `Dá para agendar até ${dias} dias à frente.`,
    invalid: "Escolha o dia e a hora do pedido.",
    // A recusa do SERVIDOR (horário fora da agenda, piso ou teto por diferença
    // de relógio). O título é a frase dele; isto diz o gesto que resolve.
    refusedHint: "Escolha outro dia ou horário e envie de novo.",
    // As peças da frase do agendamento. "hoje"/"amanhã" entram no meio de uma
    // frase, e por isso são minúsculas; o dia da semana já vem assim do Intl.
    dayToday: "hoje",
    dayTomorrow: "amanhã",
    when: (dia: string, hora: string) => `${dia} às ${hora}`,
    scheduledFor: (quando: string) => `Agendado para ${quando}`,
    // O kicker do ETA da confirmação: o dia em cima, a HORA como número
    // gigante embaixo — a mesma anatomia do "Pronto por volta de".
    scheduledDay: (dia: string) => `Agendado para ${dia}`,
  },

  address: {
    title: "Para onde vamos entregar",
    postalCodeLabel: "CEP",
    postalCodePlaceholder: "00000-000",
    postalCodeHint: "Rua, bairro e cidade vêm preenchidos.",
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
    pinHint: "Confira se o ponto marca a entrada certa. Os números no mapa dependem dos dados disponíveis na região.",
    approximateReviewHint: "O mapa encontrou uma posição aproximada e não confirmou a porta deste número. Ajuste o ponto quando reconhecer a entrada ou confira o endereço e informe uma referência.",
    approximateReview: "Conferi a rua e o número. Entendo que a posição no mapa é aproximada.",
    pinAdjust: "Ajustar ponto",
    mapZoom: "Escala do mapa",
    mapZoomOut: "Ver uma área maior",
    mapZoomIn: "Aproximar a entrada",
    pinDrag:
      "Arraste o mapa até o pino ficar na entrada. As setas do teclado também movem.",
    pinSave: "Confirmar ponto",
    pinCancel: "Manter como estava",
    pinReset: "Voltar ao ponto inicial",
    pinMoveLabel: "Mover o mapa para posicionar o pino",
    pinValue: (latitude: string, longitude: string) =>
      `Ponto selecionado: latitude ${latitude}, longitude ${longitude}.`,
    pinCredit: "© Mapbox © OpenStreetMap",
    // Aproximado é um aviso, não um bloqueio: o pedido continua possível.
    pinApproximate:
      "A marcação está aproximada. Ajuste o ponto para o entregador não errar a porta.",
    // Sem token de mapa a tela não quebra: some o mapa, fica o endereço.
    mapUnavailable: "Mapa indisponível. A entrega usa o endereço informado acima; confira o CEP, o número e o complemento.",
    mapRetry: "Tentar carregar o mapa novamente",
    mapLoading: "Carregando o mapa…",
    outOfRangeDeliveryOnly: "Confira o endereço ou escolha outro local dentro da área de entrega.",

    feeLabel: "Taxa de entrega",
    // O lugar da taxa antes de ela existir. Diz COMO fazê-la aparecer, em vez
    // de um "carregando" que não está carregando nada.
    feePending: "Informe o CEP e o número para calcular.",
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
    staleSession: "Esta página ficou aberta tempo demais.",
    staleSessionHint:
      "Recarregue para atualizar a loja. Sua sacola e seu endereço continuam guardados.",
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

    confirm: "Usar este endereço",
    confirming: "Calculando…",
    back: "Voltar para a sacola",
  },

  payment: {
    // O titulo visivel do bloco vem de checkout.payTitle ("Pagamento", Tela
    // 02); este e a legend em .shop-sr do fieldset, que segue frase inteira
    // para leitor de tela.
    title: "Como você vai pagar",
    cash: "Dinheiro",
    card: "Cartão na entrega",
    pix: "Pix na entrega",
    // Na retirada o pagamento acontece no balcão: "na entrega" faria o cliente
    // esperar em casa por um entregador que não vai sair.
    cardPickup: "Cartão na retirada",
    pixPickup: "Pix na retirada",
    // AS BANDEIRAS NO RÓTULO. Ninguém diz "vou pagar com vale-refeição": diz
    // "vocês têm Sodexo?". O cliente procura o nome que está no cartão da
    // carteira dele, e "Vale-refeição" sozinho faz metade não reconhecer o
    // próprio benefício. Só aparece onde a filial se credenciou.
    voucher: "Vale-refeição",
    voucherHint: "Confirme com a loja a bandeira do seu vale.",
    noneAvailable: "Nenhuma forma de pagamento está disponível agora.",
    noneAvailableHint: "Fale com a loja ou tente novamente em alguns minutos. Sua sacola continua guardada.",
    // Na CONFIRMAÇÃO a escolha já foi feita: repetir as quatro bandeiras ali
    // seria uma linha longa para reconhecer um cartão que o cliente já pegou.
    voucherPlaced: "Vale-refeição",
    // Pergunta pelo VALOR, não pelo troco: o cliente sabe com quanto vai pagar,
    // a conta é nossa.
    changeFor: "Troco para quanto?",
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
      "Na próxima etapa, copie o código Pix ou leia o QR Code para pagar no app do banco.",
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
    cardOnlinePlaced: "Cartão pago pelo site",
    // O formulário do cartão é um pedaço carregado sob demanda. Entre o toque
    // no card e o pedaço chegar há uma janela — curta, mas real num 3G ruim —
    // em que apertar "Pagar" não tem o que ler.
    cardNotReady: "Aguarde o formulário do cartão terminar de carregar.",
    // Quando a loja EXIGE o pré-pagamento acima de um valor, as outras formas
    // somem. Sem esta frase o cliente que sempre pagou em dinheiro conclui que
    // a página quebrou.
    prepayRequired: (teto: string) =>
      `Acima de ${teto}, esta loja recebe só com pagamento na hora do pedido.`,
    needsChange: "Precisa de troco?",
    exactAmount: "Levo o valor exato",
    exactOnly: "Para esta modalidade, leve o valor exato ou escolha outra forma de pagamento.",
    needChange: "Vou precisar de troco",
    changeBack: (troco: string) => `Troco de ${troco}.`,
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
      "Esta loja prepara o pedido depois de receber. Pague pelo código abaixo e o pedido entra na fila na hora.",
    awaitingCardTitle: "Confirmando o pagamento",
    awaitingCardBody:
      "Seu pedido está salvo e aguarda a confirmação do pagamento para seguir à loja. Acompanhe por aqui antes de tentar pagar novamente.",
    awaitingPixCodeTitle: "Pedido salvo; Pix indisponível",
    awaitingPixCodeBody:
      "O código Pix ainda não ficou disponível. O pedido está salvo, mas ainda não foi enviado para preparo. Você pode acompanhar por aqui ou cancelar este pedido antes de escolher outra forma de pagamento.",
    awaitingUnknownPaymentBody:
      "Seu pedido está salvo e aguarda a confirmação do pagamento para seguir à loja. Confira a situação abaixo.",
    acceptedTitle: "Pedido aceito",
    acceptedBody: "A loja confirmou e vai começar o preparo.",
    // A jornada que o ticket público passou a acompanhar. Antes destas frases a
    // tela parava em "aceito" e o cliente ligava para perguntar se já tinha
    // saído — o passo mais ligado para a loja não tinha resposta na tela.
    preparingTitle: "Em preparo",
    preparingBody: "A cozinha está preparando seu pedido.",
    readyTitle: "Pedido pronto",
    readyBody: "Saiu da cozinha e vai para a entrega.",
    readyPickupTitle: "Pronto para retirar",
    readyPickupBody: "Pode buscar no balcão.",
    dispatchedTitle: "Saiu para entrega",
    dispatchedBody: "O pedido está a caminho do endereço que você informou.",
    /*
     * O CÓDIGO DA PORTA. Só aparece enquanto o pedido está a caminho, e some
     * assim que o entregador confere — um código já usado na tela ensinaria o
     * cliente a ditar um número que o servidor recusa, na porta, com o
     * entregador esperando.
     *
     * A frase diz quem fala e quando: é o cliente que dita, na chegada. O
     * contrário — o entregador dizendo o código e o cliente confirmando —
     * entrega o código a quem ainda não provou nada.
     */
    doorCodeLabel: "Código de entrega",
    doorCodeHint:
      "Diga este código ao entregador quando ele chegar. Ele só finaliza a entrega com o código certo.",
    /** Rótulo de leitor de tela: o número dito dígito a dígito. */
    doorCodeAria: (code: string) =>
      `Código de entrega: ${code.split("").join(" ")}`,
    deliveredTitle: "Pedido entregue",
    deliveredBody:
      "Se algo não chegou como você pediu, fale com o restaurante.",
    rejectedTitle: "A loja não pôde aceitar",
    rejectedBody: "Nada foi cobrado. Fale com o restaurante para entender.",
    // O motivo é escrito pelo restaurante PARA o cliente. Sem ele, "não pôde
    // aceitar" manda a pessoa esperar comida que ninguém vai fazer.
    rejectReasonLabel: "O que a loja informou",
    // Cancelado depois do aceite. Nada de "nada foi cobrado" aqui: no
    // cancelamento pós-aceite o dinheiro pode já ter mudado de lugar, e a tela
    // não afirma o que não sabe.
    cancelledTitle: "O pedido foi cancelado",
    cancelledBody: "Fale com o restaurante para entender e resolver.",
    expiredTitle: "O pedido expirou sem resposta",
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
      "O prazo de pagamento terminou. Confira a situação do pedido antes de fazer uma nova compra.",
    payVoidPendingUnknown:
      "Este pedido não seguirá para preparo. Estamos conferindo o pagamento; se houve cobrança, acompanhe a devolução por aqui.",
    payHowTo:
      "Abra o app do banco, escolha Pix copia e cola e cole o código abaixo.",
    payCopy: "Copiar código Pix",
    payCopied: "Código copiado",
    payCopyFailed:
      "Não foi possível copiar. Selecione o código acima e copie manualmente.",
    payQrAlt: "QR Code do Pix deste pedido",
    payExpiresIn: (tempo: string) => `O código vale por mais ${tempo}.`,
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
      "O valor foi estornado no cartão. O banco pode levar alguns dias para mostrar na fatura.",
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
      "Há uma devolução pendente para o pagamento deste pedido. Acompanhe a confirmação por aqui.",
    // 202 sem cobrança: o provedor caiu e o pedido entrou assim mesmo. Não é
    // erro — o pedido existe, só o código não saiu.
    payUnavailable:
      "O código Pix não está disponível. Acompanhe a situação por aqui ou cancele este pedido antes de tentar outra forma de pagamento.",
    // Reabriu o link: o código existe, mas nasceu na tela do envio e não é
    // guardado no aparelho. Dizer "não foi possível gerar" aqui seria mentir
    // sobre uma cobrança que está de pé.
    payPendingNoCode:
      "Pagamento ainda não confirmado. Se você já pagou, o estado muda aqui em alguns instantes.",
    saveLink: "Guarde este link para acompanhar.",

    // CANCELAR O PEDIDO — só existe enquanto a loja não decidiu. Duas etapas
    // de propósito: um toque acidental não pode desfazer um jantar.
    cancelAction: "Cancelar pedido",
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
      "A loja já aceitou este pedido e a comida está sendo preparada. Para cancelar agora, fale com o restaurante.",
    cancelFailed: "Não foi possível cancelar agora. Tente de novo.",
    // Desfecho ruim com cobrança ainda pendente: o código continua colável no
    // app do banco, e a tela precisa dizer para NÃO pagar.
    payVoidPending:
      "Não pague este código. Se você já pagou, o valor volta pelo mesmo Pix.",

    newOrder: "Fazer outro pedido",
    resolveBeforeNew:
      "Estamos confirmando este envio. Aguarde a verificação antes de fazer outro pedido.",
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

    // Fatos que o cliente confere depois, sem precisar chamar a loja.
    // Onde retirar. A tela dizia "Retirada no balcão" sem NUNCA dizer qual
    // balcão: o cliente terminava o pedido e ia procurar o restaurante no
    // Google, com o nome que ele leu no topo.
    factWhere: "Onde retirar",
    factStore: "Restaurante",
    factHow: "Como receber",
    // "Previsão" deixou de ser linha de tabela: virou o ETA hero (Onda 5).
    factPayment: "Pagamento",
    factTotal: "Total",
    factPlacedAt: "Pedido feito",
    // O pedido agendado precisa dizer PARA QUANDO também aqui: o ETA hero
    // some nos desfechos (`showsPromise`), e é justamente no pedido recusado
    // que a pessoa confere qual horário ela tinha marcado.
    factScheduled: "Agendado para",
    // A janela PROMETIDA, com hora de relógio. A faixa "20 a 40 min" sozinha
    // recomeçava toda vez que o cliente abria a tela: uma hora depois ela ainda
    // prometia os mesmos 40 minutos.
    promisedRange: (de: string, ate: string) => `Entre ${de} e ${ate}`,
    /*
     * O ETA PROTAGONISTA (Onda 5). A faixa relativa ("Pronto em 20–40 min") e
     * o que responde a pergunta de quem espera; a hora ABSOLUTA vira legenda.
     * Quando a janela prometida existe, a relativa e RECONTADA do relogio do
     * servidor — e por isso ela pode degenerar: faixa de um minuto so vira
     * `etaSingle`, e janela ja vencida vira `etaAnyMoment` em vez de
     * "Pronto em 0–0 min", que e um relogio afirmando o absurdo.
     */
    etaSingle: (minutos: number) => `Pronto em ~${minutos} min`,
    etaAnyMoment: "Deve ficar pronto a qualquer momento",
    /*
     * O ETA DA TELA 03 (Onda Paridade): kicker uppercase em cima, o NUMERO
     * gigante embaixo. Quando ha janela prometida e relogio do servidor, o
     * numero e a HORA ("20:05") com o "~ N min" menor ao lado; sem janela, a
     * faixa de preparo assume ("Pronto em" / "20–40 min"). As frases sao as
     * do mockup, quebradas nas pecas que a anatomia nova pede.
     */
    etaKicker: "Pronto por volta de",
    etaKickerPrep: "Pronto em",
    etaRange: (min: number, max: number) => `${min}–${max} min`,
    etaAbout: (minutos: number) => `~ ${minutos} min`,
    /*
     * O CHIP DO CABECALHO quando o pagamento entrou (mockup .okchip "Pix
     * aprovado"). A palavra segue a forma REAL: Pix, cartao, ou o neutro de
     * quem reabriu o link — afirmar "Pix" para um cartao seria a mentira que
     * o titulo do bloco de pagamento ja evita.
     */
    paidChipPix: "Pix aprovado",
    paidChipCard: "Pagamento aprovado",
    paidChip: "Pagamento confirmado",
    // O convite discreto do rodape fixo (mockup .ghostlink). Abre a MESMA
    // confirmacao em duas etapas de sempre; nada e enviado pelo toque.
    cancelLink: "Precisa cancelar o pedido?",

    // A trilha da jornada. Cada degrau é uma coisa que ACONTECE com a comida —
    // a palavra do quarto muda com a modalidade, porque "pronto" não faz
    // ninguém sair de casa e "pronto para retirar" faz.
    timelineLabel: "Situação do pedido",
    // O titulo do ck-head da Tela 03: o numero curto que o balcao grita.
    // A producao emite codigos que JA comecam com "#" ("#R-348366", medido
    // 28/08) — prefixar sem olhar duplicaria o simbolo.
    orderNumber: (code: string) =>
      code.startsWith("#") ? `Pedido ${code}` : `Pedido #${code}`,
    backToMenu: "Voltar ao cardápio",
    trailSent: "Pedido enviado",
    /*
     * O degrau que so aparece no pedido retido. Uma palavra, e nao uma frase
     * como os vizinhos: com o marcador de "agora" ao lado ele se le
     * "Pagamento — agora", que e exatamente o que a pessoa precisa fazer.
     * "Aguardando pagamento agora" seria a mesma coisa dita duas vezes.
     */
    trailPayment: "Pagamento",
    /*
     * O DESAFIO DO BANCO — tres frases, e nenhuma delas fala de 3-D Secure.
     *
     * Quem esta lendo quer comer. "Autenticacao 3DS" e "verificacao do
     * emissor" sao o nome do problema para quem programa; para quem pediu, o
     * que aconteceu e que o banco quer confirmar que e ele. O titulo diz o
     * estado, o corpo diz o que fazer e o que acontece depois, e o botao diz
     * o gesto.
     */
    challengeTitle: "Seu banco pediu uma confirmação",
    challengeBody:
      "O pagamento não foi recusado: o banco quer confirmar que é você. Confirme e volte para esta tela — ela se atualiza sozinha quando o pagamento entrar.",
    challengeAction: "Confirmar com o banco",
    trailAccepted: "Confirmado pela loja",
    trailPreparing: "Em preparo",
    trailReady: "Pronto",
    trailReadyPickup: "Pronto para retirar",
    trailDispatched: "Saiu para entrega",
    trailDelivered: "Entregue",
    trailPickedUp: "Retirado",
    // Quem reabriu o link não diz à tela se era entrega ou retirada, e a
    // resposta do servidor também não. O último degrau precisa de uma palavra
    // que seja verdade nos dois casos.
    trailConcluded: "Pedido concluído",
    /*
     * A SEGUNDA LINHA de cada degrau (Tela 03, tl-txt span): a frase do que
     * o degrau significa. ESTATICAS de proposito — hora por degrau exige
     * timestamps por transicao que a API nao manda (C-02), e frase sem hora
     * nao afirma nada que nao seja verdade.
     */
    trailHintSent: "chegou aqui, guarde este link",
    trailHintPayment: "o pedido segue à loja assim que o pagamento entrar",
    trailHintAccepted: "a loja recebeu e confirmou seu pedido",
    trailHintPreparing: "a cozinha já está no seu pedido",
    trailHintReady: "saiu da cozinha",
    trailHintReadyPickup: "pode vir buscar no balcão",
    trailHintDispatched: "a caminho do seu endereço",
    trailHintDelivered: "bom apetite!",
    trailHintPickedUp: "bom apetite!",
    trailHintConcluded: "obrigado por pedir com a gente",
    stepNow: "agora",
    updatedAt: (hora: string) => `Atualizado às ${hora}`,
    // O acompanhamento engolia toda falha e continuava perguntando de 15 em 15
    // segundos para sempre: token inválido e "a loja está demorando" ficavam
    // indistinguíveis, e a tela afirmava estar atualizada quando não estava.
    staleTitle: "Não conseguimos atualizar o pedido.",
    staleHint:
      "O último estado mostrado acima continua valendo. Toque para tentar de novo.",
    staleRetry: "Atualizar agora",
    waitingFreshness: "Conferindo a atualização com a loja…",
    goneTitle: "Este link de acompanhamento não responde mais.",
    goneHint:
      "Pode ter expirado. Se o pedido já foi enviado, fale com o restaurante antes de pedir de novo.",
    // Offline diz qual foi o ÚLTIMO estado conhecido, em vez de girar para
    // sempre fingindo que ainda está buscando.
    offline: (estado: string) =>
      `Você está sem conexão. O último estado conhecido foi “${estado}”.`,
  },

  errors: {
    // Cada erro diz o que aconteceu E o que fazer. Nenhum culpa o cliente.
    storeClosed: "A loja fechou agora há pouco.",
    storeClosedHint: "Seu pedido não foi enviado. Volte no próximo horário.",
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
      "Troque a forma de receber (retirada ou entrega) e envie de novo. Nada foi cobrado.",
    paymentUnavailableHint:
      "Escolha outra forma de pagamento e envie de novo. Nada foi cobrado.",
    couponUnavailableHint: "Remova o cupom e envie de novo. Nada foi cobrado.",
    captcha: "Precisamos confirmar que é você.",
    captchaHint:
      "Refaça a verificação de segurança logo acima e envie o pedido de novo. Nada foi cobrado e sua sacola continua igual.",
    // Recusa do envio por um detalhe técnico (chave de envio). O nome do
    // cabeçalho HTTP fica no code; a tela diz o que fazer.
    sendRefused: "Não conseguimos concluir este envio.",
    sendRefusedHint:
      "Nada foi cobrado e nenhum pedido foi criado. Recarregue a página e monte o pedido de novo — sua sacola continua guardada.",
    // Frase do servidor no título (é ele que sabe o motivo); a dica é o que
    // vale para qualquer recusa: nada saiu, ajuste e reenvie.
    serverRefusedHint: "Nada foi cobrado. Ajuste o que a mensagem pede e envie de novo.",
    storeBusy: "A loja recebeu muitos pedidos agora.",
    storeBusyHint: (wait: string | null) =>
      `${wait ? `Tente de novo em ${wait}.` : "Tente de novo em alguns minutos."} Nada foi cobrado e sua sacola continua igual.`,
    /*
     * LIMITE DE TENTATIVAS DE PAGAMENTO. A pergunta de quem tentou quatro
     * vezes é uma só — "fui cobrado em alguma?" — e a resposta vem primeiro.
     * O servidor recusa antes de cobrar, então "esta tentativa não foi
     * cobrada" é sempre verdade. Sobre as anteriores, a tela diz o que sabe:
     * sem pedido em andamento neste aparelho, nenhuma cobrança ficou aberta;
     * com pedido em andamento, o lugar de pagar é ele — nunca um novo envio.
     */
    tooManyAttempts: "Muitas tentativas de pagamento em pouco tempo.",
    tooManyAttemptsHint: (wait: string | null) =>
      `Esta tentativa não foi cobrada e nenhum pedido foi criado — nenhuma cobrança ficou em aberto neste aparelho. ${wait ? `Espere ${wait}` : "Espere alguns minutos"} e tente de novo, ou escolha pagar na entrega para enviar agora.`,
    tooManyAttemptsOpenOrderHint: (wait: string | null) =>
      `Esta tentativa não foi cobrada. Há um pedido em andamento nesta loja: confira a faixa de pedido ativo antes de enviar outro — se houver um Pix aguardando pagamento, pague por lá em vez de criar um novo. ${wait ? `Espere ${wait}` : "Espere alguns minutos"} para tentar de novo, ou escolha pagar na entrega.`,
    // A cotação envelhece: taxa e distância congeladas há muito tempo não valem
    // mais. Recalcular é um toque, e o cliente precisa saber ONDE tocar.
    quoteStale: "A taxa desta entrega precisa ser calculada de novo.",
    quoteStaleHint: "Toque em trocar endereço e confirme o ponto outra vez.",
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
    sendUnknown: "Não conseguimos confirmar o envio.",
    sendUnknownHint:
      "O pedido pode ter chegado. Verifique com a mesma chave; não edite nem envie outro pedido enquanto isso.",
    storeUnavailable:
      "Ainda não conseguimos confirmar se a loja está aceitando pedidos.",
    emptyOrder: "Escolha pelo menos um item antes de enviar.",
    minimumOrder: "O pedido ainda não atingiu o valor mínimo da loja.",
    maximumOrder: "O pedido passou do limite aceito por este link.",
    fulfillmentUnavailable: "Esta modalidade não está disponível nesta loja.",
    paymentUnavailable: "Esta forma de pagamento não está disponível agora.",
    storageRequired:
      "Não foi possível guardar este envio com segurança neste aparelho. Libere o armazenamento do site e tente novamente.",
    // Sucesso opaco com total ZERADO. O servidor responde assim de propósito
    // contra robô e não muda; a defesa é toda do lado do cliente. Ao contrário
    // da falha de rede, aqui sabemos que nada nasceu — por isso a frase pode
    // mandar reenviar sem ressalva.
    notPlaced: "O pedido não foi registrado.",
    notPlacedHint:
      "Nada chegou à cozinha. Toque em enviar de novo — sua sacola está intacta.",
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
    cardDeclined: "O pagamento não foi aprovado.",
    paymentAccountMismatch: "Não foi possível pagar com a conta conectada desta loja.",
    cardMethodUnresolved: "Não foi possível processar esse cartão.",
    cardMethodUnresolvedHint:
      "Escolha outra forma de pagamento ou fale com a loja.",
    paymentAccountMismatchHint:
      "Fale com a loja para conferir a conta de recebimento ou escolha outra forma de pagamento.",
    cardDeclinedHint:
      "Nada foi cobrado. Confira os dados, tente outro cartão ou escolha outra forma de pagamento.",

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
    cardChallenge: "Seu banco precisa confirmar esta compra.",
    cardChallengeHint:
      "Nada foi cobrado e o pedido não foi concluído. Escolha outra forma de pagamento para finalizar.",
  },

  // Falar com a loja. Quatro frases mandavam o cliente "falar com o
  // restaurante" sem dar como — quatro becos sem saída, e todos em momentos em
  // que o pedido já não pode andar sozinho. Só aparece quando a filial
  // publicou um telefone; sem ele, a frase antiga continua valendo.
  contact: {
    call: "Falar com a loja",
    callNamed: (loja: string) => `Ligar para ${loja}`,
  },

  a11y: {
    loading: "Carregando",
  },
} as const;
