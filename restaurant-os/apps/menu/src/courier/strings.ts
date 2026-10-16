/**
 * Dicionario congelado do Portal do Motoboy — o mesmo padrao de
 * `src/strings.ts` (pt-BR e ponto, sem i18next), num modulo proprio para o
 * bundle deste portal nao arrastar as quarenta telas da loja.
 *
 * TOM: o de quem fala com alguem no bolso, na rua, com o celular na mao —
 * frases curtas, verbo no imperativo quando e acao, numero com unidade. Nada
 * aqui promete o que o servidor nao afirmou: "Entreguei" e a entrega (o
 * dinheiro, o restaurante confere na volta), "Voltei" e um relato.
 */

/**
 * "Próxima: #D-1045 · Pinheiros" — a linha que a resposta do "Entreguei" traz
 * e que aponta a parada que acabou de virar ativa. Funcao de topo porque duas
 * chaves do dicionario a usam (`stop.nextLine`, `status.deliverOkNext`), e um
 * objeto literal nao consegue se referir a si mesmo enquanto nasce.
 */
function nextLine(code: string, neighborhood: string | null): string {
  return neighborhood
    ? `Próxima: ${code} · ${neighborhood}`
    : `Próxima: ${code}`;
}

/** "Entrega #D-1042 relatada." — o alvo do toque, quando a tela o conhecia. */
function delivered(target: string): string {
  return target ? `Entrega ${target} registrada.` : "Entrega registrada.";
}

export const ct = {
  nav: {
    label: "Seções do portal",
    now: "Agora",
    today: "Corridas",
    position: "Ajustes",
  },

  header: {
    /**
     * `Cantina da Vila · Pinheiros`: nome da filial como a API o manda.
     *
     * O PILL CONTA AS DUAS COISAS, porque so uma delas se mexe quando o
     * motoboy trabalha: "a entregar" cai a cada "Entreguei", e a parada
     * relatada passa para "aguardando o restaurante" ate a baixa. Contar so
     * paradas deixava o elemento mais alto da tela imovel a rota inteira.
     */
    /*
     * V3-UX08 (4.7): a relatada JA E ENTREGUE — o toque dele marca a entrega
     * desde 19/09/2026. "Aguardando o restaurante" ressuscitava uma
     * confirmacao de entrega que nao existe; o que espera a loja e o dinheiro
     * (recolhimento), e isso e dito no cartao dela.
     */
    onRoute: (toDeliver: number, awaiting: number) =>
      awaiting > 0
        ? `Em rota · ${toDeliver} a entregar · ${awaiting} ${awaiting === 1 ? "entregue" : "entregues"}`
        : `Em rota · ${toDeliver} a entregar`,
    returning: "Voltando",
    returnReported: "Retorno informado · aguardando recolhimento",
    returnLate: "Retorno atrasado",
    available: "Na loja · disponível",
    offline: "Fora de turno",
  },

  stop: {
    of: (position: number, total: number) => `${position} de ${total}`,
    next: "Próxima",
    onTheWay: "A caminho",
    atDoor: "Na porta",
    closed: "Encerrada",
    reported: (time: string) => `Entrega registrada ${time}`,
    confirmed: (time: string) => `Entregue ${time}`,
    /*
     * OS DOIS EIXOS DA PARADA ENTREGUE (V3-UX08): a entrega fechou no toque; o
     * que falta e o dinheiro, que a loja recolhe na volta. Depois da baixa
     * (`settled`), a confirmacao e financeira e continua legitima.
     */
    restaurantConfirms: "aguardando recolhimento",
    restaurantConfirmed: "acerto confirmado pela loja",
    call: "Ligar",
    callTo: (name: string) => `Ligar para ${name}`,
    items: "Itens para conferir",
    payment: "Pagamento na porta",
    /** `changeFor` e o valor que o cliente vai entregar, nao o troco em si. */
    changeFor: (value: string) => `troco para ${value}`,
    paid: "Já pago",
    /** A porta pelo estado do servidor (4.2): "Já pago" so com prova. */
    door: {
      PAID: "Já pago",
      ONLINE_PENDING: "Pagamento online não confirmado",
      COURTESY: "Cortesia",
      PARTNER: "Pagamento com o app parceiro",
      UNKNOWN: "Forma não informada",
    },
    paymentMethod: (method: string) =>
      PAYMENT_METHOD[method] ?? method.toLowerCase().replace(/_/g, " "),
    arrive: "Cheguei",
    arrivedAt: (time: string) => `Cheguei às ${time}`,
    /** "Na porta desde 20:02": o carimbo da chegada LONGE do dedo, no topo. */
    atDoorSince: (time: string) => `Na porta desde ${time}`,
    /** "Cheguei 20:02" na linha de nota da parada ja relatada. */
    arrivedShort: (time: string) => `Cheguei ${time}`,
    deliver: "Concluir entrega",
    /** A parada que virou ativa depois do toque: codigo e bairro, nada mais. */
    nextLine,
    ariaReported: (position: number) =>
      `Parada ${position}, relatada como entregue`,
    ariaOpen: (position: number, state: string) =>
      `Parada ${position}, ${state}`,
    none: "Aguardando nova corrida",
    noneHint: "Quando o restaurante despachar, ela aparece aqui.",
    /** A reserva da proxima saida (3.4): nao e parada desta corrida. */
    reservation: "Próxima saída — retirar na loja",
    /** A loja encerrou a tentativa (4.5): a comida volta com ele. */
    returning: "Voltar com a mercadoria",
  },

  /*
   * "TIVE UM PROBLEMA" (Entregas V3 4.7). O relato vai para a loja e o
   * cartao acompanha o que o SERVIDOR diz dele — enviado, avisada, em
   * analise, a instrucao, a resolucao —, nunca um toast que some. A ordem dos
   * tipos e a da tela: os cinco da parada e, por ultimo, o da corrida; os de
   * sistema so aparecem no acompanhamento.
   */
  inc: {
    open: "Tive um problema",
    run: "Tive um problema na corrida",
    kinds: {
      CUSTOMER_ABSENT: "Cliente não atende",
      WRONG_ADDRESS: "Endereço errado",
      ACCESS_BLOCKED: "Não consigo entrar",
      ORDER_PROBLEM: "Problema com o pedido",
      PAYMENT_PROBLEM: "Problema no pagamento",
      COURIER_UNABLE: "Não consigo seguir",
      PAYMENT_NOT_RECEIVED: "Pagamento não recebido",
      PAYMENT_PARTIAL: "Pagamento em parte",
      PAYMENT_CONFLICT: "Pagamento em conflito",
      STORE_CANCELLED_IN_ROUTE: "Cancelada pela loja",
    } as Record<string, string>,
    note: "Observação (opcional)",
    send: "Enviar à loja",
    /** A etapa que o servidor escolheu (`stage`): tres fatos, tres frases. */
    stage: {
      SENT: "Enviado à loja",
      NOTIFIED: "Loja avisada",
      SEEN: "Em análise pela loja",
      ROUTED: "A loja está resolvendo",
      RESOLVED: "Resolvida pela loja",
      VOID: "Cancelada",
    } as Record<string, string>,
    /** Como terminou (`resolution.code`). */
    done: {
      RETRY_NOW: "Loja: tente de novo",
      RETURN_TO_STORE: "Loja: volte com a mercadoria",
      NO_ACTION: "Encerrada pela loja",
      ADDRESS_CORRECTED: "Endereço corrigido pela loja",
      CANCELLED: "Entrega cancelada pela loja",
      DELIVERED: "Encerrada com a entrega",
      PAYMENT_SETTLED: "Conta quitada na loja",
    } as Record<string, string>,
    store: (text: string) => `Loja: “${text}”`,
    /** O endereco corrigido com ele na rua (4.6): dito uma vez (V3-UX07). */
    fixed: (code: string) => `Endereço de ${code} corrigido pela loja.`,
    acked: (time: string) => `Você confirmou às ${time}`,
    sent: "Ocorrência enviada à loja.",
    ackOk: "Instrução confirmada.",
  },

  /*
   * A VOLTA COM A MERCADORIA E O ACERTO PENDENTE (4.7). Presenca e dinheiro
   * sao eixos separados: a comida volta para a loja; o que a conta ainda deve
   * e do servidor, e nada aqui diz "pago" nem "encerrada".
   */
  back: {
    goods: "Mercadoria para devolver na loja",
    why: {
      RETURN_AUTHORIZED: "volta autorizada",
      CANCELLED_IN_ROUTE: "cancelada pela loja",
    } as Record<string, string>,
    pending: "Acerto pendente com a loja",
    closed: "O caixa da loja estava fechado no recolhimento.",
    open: (value: string) => `em aberto ${value}`,
  },

  /*
   * O RECIBO DA CORRIDA (Entregas V3 6.6 e 6.7). DOIS BLOCOS IRMAOS: o
   * dinheiro da loja (a custodia: esperado, vendas, fundo, contado) e o ganho
   * dele — nunca somados nem compensados. "Esperado" nao e "contado": o
   * contado so aparece quando a loja contou. E o ganho nunca diz "pago": nao
   * ha registro de repasse (`paid: NOT_TRACKED`).
   */
  fin: {
    title: (code: string) => `Dinheiro da loja · corrida ${code}`,
    expected: "Esperado pela loja",
    sales: "Vendas em dinheiro",
    fund: "Fundo de troco a devolver",
    counted: "Contado pela loja",
    diff: "Diferença",
    unknown: (n: number) =>
      n === 1
        ? "A loja confere 1 parada na volta"
        : `A loja confere ${n} paradas na volta`,
    missing: "não recebido",
    pending: "Recolhida · acerto pendente na loja",
    state: {
      NOT_COLLECTED: "Aguardando recolhimento",
      SETTLED: "Acerto concluído na loja",
      SETTLED_NOTHING_TO_RECEIVE: "Nada a receber na porta",
      CLOSED_BY_STOP_SETTLEMENT: "Fechada por baixas de cada entrega",
    } as Record<string, string>,
    failed: "Resumo do dinheiro indisponível agora.",
    loading: "Carregando recibo…",
    runs: "Suas corridas · 30 dias",
    show: "Ver corridas",
    more: "Mais corridas",
    empty: "Nenhuma corrida recolhida nos últimos 30 dias.",
    earn: "Seu ganho nesta corrida",
    earned: {
      CALCULATED: "Calculado. Não sai do dinheiro da loja.",
      ESTIMATED: "Estimado até a volta ser registrada.",
      PARTIAL: "Calculado em parte: falta valor em alguma entrega.",
      UNAVAILABLE: "Ainda sem valor.",
      NOT_APPLICABLE: "Sem entrega para calcular.",
    } as Record<string, string>,
  },

  /*
   * A ROTA ATUALIZADA PELA LOJA (Entregas V3 5.7). A proxima parada ja vale na
   * hora; "Entendi" nunca e condicao para agir. A parada tirada diz o que NAO
   * fazer e, com a sacola a bordo, o que fazer com ela.
   */
  plan: {
    updated: (time: string) => `Rota atualizada pela loja · ${time}`,
    removed: (code: string, goodsOnBoard: boolean) =>
      `${code} foi cancelada — não vá até lá.${goodsOnBoard ? " Traga o pedido de volta." : ""}`,
    ack: "Entendi",
    announce: "Rota atualizada pela loja.",
    /** O aviso azul do Portal v2: titulo curto, o que mudou, "Ok". */
    title: "Rota atualizada",
    changed: (time: string) =>
      time
        ? `A loja mudou sua saída às ${time}. A próxima parada já está aberta abaixo.`
        : "A loja mudou sua saída. A próxima parada já está aberta abaixo.",
    ok: "Ok",
  },

  /*
   * O CODIGO DA PORTA — as frases de quem esta parado na calcada.
   *
   * CADA DESFECHO TEM FRASE PROPRIA porque cada um pede uma acao diferente
   * dele: errou e ainda pode tentar (confira com o cliente), a tentativa nao
   * foi cobrada (toque de novo), ou acabou (ligue para a loja). Uma frase so
   * para os tres — "Não deu certo, tente de novo" — mandaria ele tentar num
   * campo que o servidor nao aceita mais, na rua, com o cliente esperando.
   *
   * NENHUMA DELAS REPETE O CODIGO. Ele nao entra em aviso, em rotulo nem em
   * `aria-label`: e o segredo que a porta prova, e quem o guarda e o servidor.
   */
  code: {
    title: "Código da entrega",
    hint: "Peça os 6 dígitos ao cliente e digite aqui.",
    /** O rotulo do campo — o que o leitor de tela anuncia. */
    label: "Código de entrega, 6 dígitos",
    /** O rotulo do botao enquanto o POST viaja. */
    checking: "Conferindo…",
    /** Campo vazio: a tela nem chega a mandar. */
    empty: "Digite os 6 dígitos para concluir a entrega.",
    /**
     * ENTER COM O PORTAL OCUPADO. O botao "Conferir" fica apagado enquanto ha
     * um toque em voo, mas o Enter do teclado numerico manda o formulario do
     * mesmo jeito — e ate 19/09/2026 esse caminho voltava calado. A frase diz
     * o que esta acontecendo e o que fazer; nao acusa ninguem de nada.
     */
    busy: "Ainda estou enviando o toque anterior. Espere antes de concluir a entrega.",
    /** 400 DELIVERY_CODE_WRONG sem contagem: o servidor nao disse quantas faltam. */
    wrong: "Código errado. Confira com o cliente.",
    /**
     * 400 DELIVERY_CODE_WRONG com a contagem que o SERVIDOR mandou. Ela so
     * aparece quando ele a manda: um numero suposto aqui viraria "resta 1
     * tentativa" numa entrega que ainda tinha tres.
     */
    wrongLeft: (restantes: number) =>
      restantes === 1
        ? "Código errado. Resta 1 tentativa."
        : `Código errado. Restam ${restantes} tentativas.`,
    /** 409 DELIVERY_CODE_RETRY: nada foi gasto, e tocar de novo resolve. */
    retry:
      "Não deu para registrar a tentativa. Toque em Concluir entrega de novo.",
    /**
     * 409 DELIVERY_CODE_LOCKED. NAO diz "tente de novo" — seria mentira, e ele
     * ficaria tentando na calcada. A saida e a loja, e a frase e so isso.
     */
    locked: "As tentativas acabaram. Ligue para a loja liberar esta entrega.",
    /**
     * TRAVADO E SEM O TELEFONE DA FILIAL NA VIEW.
     *
     * A frase acima manda ligar para a loja, e a tela agora desenha o botao
     * com o numero dela. Quando a view nao trouxe telefone nenhum, a tela DIZ
     * QUE NAO SABE em vez de mandar ligar para um numero que ela nao tem — e
     * aponta o unico caminho que sobra, o mesmo por onde o link chegou.
     */
    lockedNoPhone:
      "Não tenho o telefone da loja aqui. Peça pelo WhatsApp que mandou o link.",
    /** 409 DELIVERY_CODE_REQUIRED no "Entreguei": a guarda do servidor. */
    required: "Esta entrega pede o código do cliente para concluir a entrega.",
    /** A view voltou sem `requiresCode`: o botao nasceu, e ele precisa ve-lo. */
    ok: "Código conferido.",
  },

  /*
   * COMO O CLIENTE PAGOU — o seletor curto que acompanha o "Entreguei"
   * (26/09/2026), e so quando o servidor diz que nao sabe (`needsDeclaration`).
   *
   * E CONVITE, NAO PORTAO: nenhuma frase aqui condiciona a entrega a resposta.
   * Quem nao sabe dizer como o cliente pagou ainda entregou, e o recolhimento
   * resolve a excecao na loja. Os rotulos sao curtos porque cada um e um alvo
   * de 48 px lado a lado, tocado de luva.
   */
  declare: {
    title: "Como o cliente pagou",
    hint: "Informe a forma recebida. Se não souber, a loja confere na volta.",
    method: (method: string) =>
      DECLARED_METHOD[method] ?? method.toLowerCase().replace(/_/g, " "),
    cash: "Dinheiro",
    credit: "Crédito",
    debit: "Débito",
    pix: "Pix",
    voucher: "Vale",
    /** O campo da nota, em reais. Ja nasce com o valor da conta. */
    tendered: "Nota recebida",
    tenderedHint:
      "Em reais. Já vem com o valor da conta; mude se o cliente deu outra nota.",
    /** Texto que nao e um valor em reais: a tela nao manda um numero que nao entende. */
    invalid: "Confira a nota recebida: só números, em reais.",
  },

  /*
   * O PAGAMENTO DA PORTA v2 (Entregas V3 4.3). O botao diz exatamente o que
   * declara; "Pagou de outra forma" abre as excecoes, e cada escolha reescreve
   * o botao. Um envio so.
   */
  pay: {
    done: "Concluir entrega",
    got: (value: string, method: string) =>
      `Concluir · recebi ${value} em ${method}`,
    split: (a: string, m: string, b: string, n: string) =>
      `Concluir · ${a} ${m} + ${b} ${n}`,
    part: (value: string, due: string) =>
      `Concluir · recebi ${value} de ${due}`,
    none: "Concluir sem receber",
    noneHint: "A entrega fica registrada; a loja trata o pagamento.",
    unknown: "Concluir · forma não informada",
    choose: "Escolha como o cliente pagou",
    amount: "Informe o valor recebido",
    other: "Alterar recebimento",
    value: "Valor recebido",
    left: (value: string) => `faltam ${value}`,
    agreed: (value: string) => ` · combinada no pedido: ${value}`,
    short: "A nota é menor que o valor recebido.",
    /** PAY10: a base mudou entre o toque e o envio, ou o servidor a recusou. */
    changed: "O valor mudou — confira.",
    refused: "A loja não aceita este pagamento. Confira a forma e o valor.",
    /** V3-CMD04: o codigo passou e a conclusao ainda nao. */
    code: "Código conferido · falta confirmar a entrega",
    /*
     * A CORRECAO DA DECLARACAO (4.3, D2; tela no 4.7): o que ele informou fica
     * dito no cartao, e o botao da correcao diz o que a nova revisao declara
     * (os rotulos do "Concluir", com o verbo trocado).
     */
    fix: "Corrigir pagamento",
    told: (what: string) => `Informado: ${what}`,
    fixed: "Correção enviada à loja.",
    modes: {
      split: "Dividir em duas formas",
      partial: "Recebi só uma parte",
      none: "Não recebi o pagamento",
      unknown: "Não sei a forma",
    } as Record<string, string>,
    reasons: {
      CUSTOMER_REFUSED: "Cliente recusou",
      CARD_DECLINED: "Cartão recusado",
      CUSTOMER_CLAIMS_PAID_ONLINE: "Diz que já pagou",
      PAY_LATER: "Vai pagar depois",
      NO_CHANGE: "Sem troco",
      OTHER: "Outro motivo",
      // Os sub-motivos do "Problema com o pedido" (4.7): a mesma lista de
      // rotulos, porque "Cliente recusou" vale nos dois.
      ITEM_MISSING: "Falta item",
      WRONG_ITEM: "Item errado",
      DAMAGED: "Pedido danificado",
    } as Record<string, string>,
  },

  ret: {
    kicker: "Volta prevista",
    // V3-UX08: depois do "Voltei" a acao dele acabou; o que falta e da loja.
    awaitingConfirmation: "Aguardando recolhimento",
    /**
     * O RESUMO CURTO DA VOLTA (26/09/2026): quantas entregas esta rota tem
     * relatadas e quantas ja levam a forma de pagamento informada. So o que a
     * view AFIRMA — nenhuma soma de dinheiro: a especie esperada e conta do
     * recolhimento, na loja, e nao do celular na rua.
     */
    summary: (reported: number, declared: number) => {
      const base =
        reported === 1
          ? "1 entrega relatada nesta rota"
          : `${reported} entregas relatadas nesta rota`;
      if (declared === 0) return base;
      return `${base} · ${declared === 1 ? "1 com pagamento informado" : `${declared} com pagamento informado`}`;
    },
    kickerAt: (time: string) => `Volta prevista ${time}`,
    late: (minutes: number) =>
      minutes === 1
        ? "Passou 1 min do previsto"
        : `Passou ${minutes} min do previsto`,
    lateLegend: "O restaurante está esperando sua confirmação.",
    legend: (minutes: number, neighborhood: string | null) =>
      neighborhood
        ? `${minutes} min da última parada (${neighborhood}) até a loja`
        : `${minutes} min da última parada até a loja`,
    back: "Cheguei à loja",
    /**
     * ANTES do toque em "Voltei" a nota nao pode dizer "Relatado": era a mesma
     * primeira palavra do depois, e o toque parecia nao ter feito nada. Aqui
     * ela diz o que FAZER; a frase do relato so nasce com a hora dele.
     */
    notYet: "Toque quando chegar na loja",
    reportedAt: (time: string) =>
      `Retorno informado às ${time} · aguardando recolhimento`,
    confirmed: (time: string) => `Corrida recolhida às ${time}`,
  },

  today: {
    periodLabel: "Período",
    today: "Hoje",
    days7: "7 dias",
    days30: "30 dias",
    /*
     * V3-FIN07 (6.7): o servidor conta a entrega FEITA — o toque dele ou a
     * baixa —, nao a acertada, e a relatada ja esta no total e no ganho. O
     * que ainda espera a loja e o acerto do dinheiro: e isso que a linha diz,
     * sem prometer que algo "entra" depois.
     */
    delivered: "entregas feitas",
    km: "de rota prevista",
    reportedNow: (n: number) => `${n} ainda sem acerto com a loja`,
    /** A linha cujo valor ainda espera a volta registrada (o km pode mudar). */
    estimated: "estimado",
    estimatedLegend: (n: number) =>
      ` · ${n} ${n === 1 ? "estimada" : "estimadas"} até a volta`,
    /*
     * O BLOCO DE PAGAMENTO FALA COM O MOTOBOY, NAO COM O SISTEMA.
     *
     * "entregas calculadas" era o verbo do servidor, nao o dele: quem esta na
     * rua quer saber quais entregas TEM VALOR e quais ainda nao tem. E quando
     * NENHUMA tem, nao existe moeda a imprimir — o heroi vira frase, porque
     * "R$ 0,00" em fonte gigante e uma afirmacao que o servidor nunca fez.
     */
    payKicker: (model: string) =>
      model ? `Seu pagamento · ${model}` : "Seu pagamento",
    /**
     * "ate agora" vive no KICKER, colado no numero. A legenda de baixo ja diz
     * quantas faltam, mas quem le um heroi de 2,5rem no sol le o heroi e a
     * linha grudada nele — e um total parcial anunciado como total do periodo
     * e a mesma mentira do zero, so que maior.
     */
    payKickerPartial: (model: string) =>
      model ? `Seu pagamento até agora · ${model}` : "Seu pagamento até agora",
    /** O heroi quando NADA foi calculado: frase, nunca moeda. */
    payNone: "Ainda sem valor",
    payNoneLegend: (pendentes: number) =>
      pendentes === 1
        ? "1 entrega esperando valor"
        : `${pendentes} entregas esperando valor`,
    payLegend: (calculadas: number, pendentes: number) => {
      const calc =
        calculadas === 1
          ? "1 entrega com valor"
          : `${calculadas} entregas com valor`;
      return pendentes > 0 ? `${calc} · ${pendentes} ainda sem` : calc;
    },
    pendingTitle: (n: number) =>
      n === 1 ? "1 entrega ainda sem valor" : `${n} entregas ainda sem valor`,
    /**
     * QUEM RESOLVE. Sem esta linha o motoboy le o motivo do servidor ("Forma
     * de pagamento nao definida para este entregador") e procura um botao que
     * nao existe — ou pior, acha que errou alguma coisa. Nao promete prazo:
     * o servidor nao sabe quando o restaurante vai acertar.
     */
    pendingWho:
      "Quem fecha esse valor é o restaurante. Não é erro seu, e não há nada para fazer por aqui.",
    payModel: (model: string) =>
      PAY_MODEL[model] ?? model.toLowerCase().replace(/_/g, " "),
    sectionToday: "Entregas de hoje",
    section7: "Últimos 7 dias",
    section30: "Últimos 30 dias",
    sectionHint: "saiu → entregue",
    noValue: "sem valor",
    noKm: "— km",
    empty: "Nenhuma entrega neste período.",
    dayToday: "hoje",
  },

  position: {
    title: "Compartilhar minha posição",
    sub: "enquanto esta página estiver aberta",
    sending: (seconds: number) => `Enviando · última posição há ${seconds} s`,
    locating: "Localizando o aparelho…",
    waiting: "Ligado · aguardando a primeira posição",
    denied:
      "O aparelho não deu permissão de localização. Libere nas configurações do navegador.",
    unsupported: "Este navegador não compartilha localização.",
    failed: "Não deu para enviar a última posição. Tentando de novo em 30 s.",
    off: "Desligado · o restaurante não vê onde você está.",
    whatTitle: "O que vai",
    what: "Localização, precisão e hora da leitura do aparelho, a cada 30 s.",
    whoTitle: "Quem vê",
    who: (branch: string, minutes: number) =>
      `${branch}, no mapa de entregas — e só enquanto a posição tiver menos de ${minutes} min.`,
    keptTitle: "O que fica guardado",
    kept: "A última posição e a hora dela. Para guardar o trajeto, ative separadamente o registro abaixo.",
    stopsTitle: "Quando para",
    stops:
      "Ao ocultar ou fechar esta página, ao desligar aqui ou quando o link vencer. Outro app ou tela bloqueada podem interromper a localização.",
    fine: "O restaurante também vê a hora em que você abriu este link pela última vez — com a posição ligada ou não.",
  },

  gone: {
    title: "Este link não vale mais",
    body: "Ele venceu ou o restaurante gerou outro. Peça um link novo — ele chega pelo WhatsApp, como este.",
    call: (branch: string) => `Ligar para ${branch}`,
    cached:
      "Telefone guardado neste aparelho da última vez que o link abriu. Nada da rota fica visível por aqui.",
    noPhone: "Peça outro link pelo WhatsApp que mandou este.",
  },

  /*
   * A FAIXA DE CONEXAO (Entregas V3 3.6), separada do aviso da pagina: o
   * aviso e o desfecho do ultimo toque; a faixa diz de onde vem o que esta na
   * tela. "Conectado" so com o canal de pe E uma revisao ja observada.
   */
  conn: {
    live: "Conectado",
    updated: (minutes: number) =>
      minutes < 1 ? "Atualizado agora" : `Atualizado há ${minutes} min`,
    reconnecting: "Reconectando…",
    offline: "Sem conexão — mostrando a última leitura",
  },

  status: {
    loading: "Carregando sua rota…",
    retry: "Tentar de novo",
    network:
      "Sem conexão com o restaurante. Confira a internet e tente de novo.",
    rate: "Muitas tentativas. Espere um minuto e tente de novo.",
    unavailable:
      "O sistema do restaurante está fora do ar. Tente em instantes.",
    malformed: "Não consegui ler a rota. Tente de novo em instantes.",
    other: "Não deu para concluir agora. Tente de novo.",
    /*
     * "NAO FOI REGISTRADO" SAIU DAQUI (Entregas V3 3.3). Era a frase de toda
     * queda de rede ou timeout de um toque — e era mentira: timeout, 502 e
     * 503 nao provam que o servidor nao gravou. O desfecho que a tela nao
     * sabe e dito como nao sabido (`command.uncertain`), com o botao que
     * confere.
     */
    /** O rotulo do botao que ja foi tocado enquanto o POST viaja (ate 25 s). */
    sending: "Enviando…",
    /*
     * A RESPOSTA AO TOQUE QUE DEU CERTO. O relato ja esta gravado quando esta
     * frase aparece — ela nasce da view que o proprio POST devolveu, nunca de
     * um palpite da tela. "O restaurante confirma" continua sendo a verdade do
     * "Voltei": relato nao e presenca. E nenhuma delas afirma o que o PAINEL
     * mostra — esta tela so responde pelo que o servidor gravou.
     *
     * O "ENTREGUEI" APONTA A PROXIMA (26/09/2026). A frase generica
     * ("Entrega relatada. O restaurante confirma.") repetia a mesma
     * confirmacao a cada pedido e nao dizia para onde ir; agora ela nasce da
     * VIEW devolvida: a parada que virou ativa (codigo e bairro) ou, depois da
     * ultima, a volta — e "Voltei" so e citado quando o servidor o liberou.
     *
     * A ENTREGA ANUNCIADA E A QUE FOI TOCADA (27/09/2026, V3-CMD07). "Entrega
     * relatada." sem nome, chegando com OUTRA parada ativa na tela, se lia
     * como a entrega dessa outra. O codigo vem do envelope do toque, nunca da
     * parada que por acaso esta ativa quando a resposta chega.
     */
    arriveOk: "Chegada registrada no restaurante.",
    deliverOkNext: (
      target: string,
      code: string,
      neighborhood: string | null,
    ) => `${delivered(target)} ${nextLine(code, neighborhood)}`,
    deliverOkLast: (target: string, canReturn: boolean) =>
      canReturn
        ? `${delivered(target)} Foi a última parada — use Cheguei à loja ao chegar.`
        : `${delivered(target)} Foi a última parada.`,
    returnOk: "Retorno informado. Aguardando recolhimento.",
    /**
     * O 409 do "Voltei": o servidor conta as paradas e diz que ainda falta uma.
     * A frase manda olhar para cima, onde a parada pendente esta — e a tela se
     * atualiza sozinha logo em seguida, com a verdade do servidor.
     */
    returnPending: "Ainda falta relatar uma entrega. Confira as paradas acima.",
    conflict: "Isso mudou no restaurante. Atualizei a tela.",
    dismiss: "Fechar aviso",
  },

  /**
   * O COMANDO SEM DESFECHO CONHECIDO (Entregas V3 3.3, roteiro 11.1 e 11.3).
   *
   * A rede caiu, a espera estourou ou o servidor respondeu 5xx: o toque pode
   * ter sido gravado. A tela diz exatamente isso — nem "entregue", nem "nao
   * foi registrado" — e oferece conferir com o MESMO envio (mesma chave, mesmo
   * corpo), que o servidor responde pelo recibo sem gravar de novo.
   */
  command: {
    uncertain:
      "Sem confirmação do envio. Ainda não sabemos se o restaurante recebeu.",
    reconcile: "Conferir envio",
    reconciling: "Conferindo com o restaurante…",
    /** A intencao era de outra tentativa ou corrida: nada foi reenviado. */
    stale:
      "Esta entrega mudou (outra tentativa ou corrida). A tela foi atualizada.",
    /** A API nova recusou a chave antiga (so numa tela carregada antes). */
    outdated: "Esta tela está desatualizada. Recarregue a página.",
  },

  /*
   * ── PORTAL v2 (Claude Design, 30/09/2026) ─────────────────────────────
   *
   * As frases do desenho novo. O tom e o mesmo da casa: curto, no
   * imperativo quando e acao, e nada que o servidor nao tenha afirmado.
   */

  /** A pilula do cabecalho: uma palavra de estado, nunca uma frase. */
  pill: {
    idle: "Disponível",
    ready: "Saída pronta",
    route: "Em rota",
    returning: "Voltando",
    late: "Retorno atrasado",
    waiting: "Na loja",
    offline: "Fora de turno",
  },

  /** A conexao, colada no nome dele: minuscula, curta. */
  connShort: {
    live: "ao vivo",
    updated: (minutes: number) =>
      minutes < 1 ? "atualizado agora" : `atualizado há ${minutes} min`,
    reconnecting: "reconectando…",
    offline: "sem conexão",
  },

  idle: {
    title: "Pronto para a próxima",
    body: "Quando a loja despachar, a saída aparece aqui e o celular vibra.",
    today: "Hoje",
    seeRuns: "Ver corridas",
    delivered: "entregas",
    km: "de rota",
    pending: "a calcular",
    shareOn: "Posição compartilhada",
    shareOff: "Posição desligada",
    shareOnSub: "A loja vê você no mapa · a cada 30 s",
    shareOffSub: "A loja não vê onde você está · tocar para ligar",
  },

  dispatch: {
    tag: "Nova saída",
    title: (n: number) =>
      n === 1 ? "1 entrega nesta saída" : `${n} entregas numa saída`,
    out: (time: string) => `Saída ${time}`,
    back: (time: string) => `retorno previsto ${time}`,
    waitStore: "A loja ainda vai despachar",
    earn: "Você recebe ≈",
    earnSub: "estimado · valor final pela rota",
    backTile: "Volta prevista",
    backTileSub: "pela rota da loja",
    stopsTile: "Paradas",
    carry: "Leve com você",
    change: (value: string) => `${value} de troco`,
    machine: (n: number) => `Maquininha · ${n}`,
    nothing: "Nada a cobrar na porta",
    check: "Confira os pedidos antes de sair",
    go: "Conferi tudo, vou sair",
    hint: (n: number) =>
      n === 1
        ? "Marque o pedido para iniciar"
        : `Marque os ${n} pedidos para iniciar`,
    waiting: "Aguardando o despacho",
    waitingHint: "A saída começa quando a loja despachar",
    started: "Saída iniciada",
    startedAt: (time: string) => `A loja registrou sua saída às ${time}`,
    startedSub: "Boa rota",
    bagAria: (code: string) => `Pedido ${code} conferido`,
  },

  route: {
    head: (time: string, n: number) =>
      time
        ? `Saída ${time} · ${n} ${n === 1 ? "entrega" : "entregas"}`
        : `${n} ${n === 1 ? "entrega" : "entregas"} nesta saída`,
    done: (done: number, total: number) => `${done} de ${total} feitas`,
    onTheWay: "A caminho",
    atDoor: (time: string) => (time ? `No local · ${time}` : "No local"),
    stop: (n: number, code: string) => `Parada ${n} · ${code}`,
    details: "Ver detalhes da entrega",
    navigate: "Navegar",
    call: "Ligar",
    copy: "Copiar",
    doorHint: (code: boolean, pay: boolean) =>
      `Você chegou. Toque em “Concluir entrega”: ${code ? "código, " : ""}${pay ? "pagamento e " : ""}entrega, um passo por vez.`,
    delivered: (code: string, time: string) => `${code} · entregue ${time}`,
    awaiting: "aguardando baixa da loja",
    settled: "acerto confirmado pela loja",
    closed: "Encerrada pela loja",
    returning: "Volte com a mercadoria para a loja",
    incident: (what: string, stage: string) =>
      `Ocorrência: ${what} · ${stage.toLowerCase()}`,
    backHome: "Volta para a loja",
    backSub: (address: string, due: string) =>
      [address, due ? `previsão ${due}` : ""].filter(Boolean).join(" · "),
    arrive: "Cheguei no local",
    conclude: "Concluir entrega",
    runProblem: "Não consigo seguir a rota",
    reservation: "Próxima saída · retirar na loja",
    oneItem: "1 item",
    items: (n: number) => `${n} itens`,
    ariaRow: (n: number, address: string, state: string) =>
      `Parada ${n}, ${address}, ${state}`,
  },

  pay2: {
    online: "Pago online",
    unknownState: "Pagamento não informado",
    cash: "Dinheiro",
    card: "Cartão na entrega",
    cardShort: "Cartão",
    pix: "Pix na entrega",
    voucher: "Vale na entrega",
    nothingDetail: "Não cobre nada na entrega.",
    cashDetail: (note: string, change: string) =>
      `Receba ${note} e devolva ${change} de troco.`,
    cashDetailExact: (value: string) => `Receba ${value} em dinheiro.`,
    cardDetail: "Leve a maquininha. Confirme o recebimento antes de finalizar.",
    otherDetail: (value: string) => `Receba ${value} na entrega.`,
    charge: "Cobrar",
    paysWith: "Cliente paga com",
    change: "Troco",
    chargeCard: "Cobrar no cartão",
    total: "Total a receber",
  },

  detail: {
    title: (n: number) => `Parada ${n}`,
    back: "Rota",
    mapLabel: (hood: string) => (hood ? `mapa · ${hood}` : "mapa da entrega"),
    mapOpen: "Abrir no navegador de rotas",
    tagNext: "Próxima",
    tagDone: "Entregue",
    tagIncident: "Com ocorrência",
    tagArrived: "No local",
    tagClosed: "Encerrada",
    reference: (text: string) => `Referência: ${text}`,
    copyAddress: "Copiar endereço",
    note: "Observação do cliente",
    order: (count: string) => `Pedido · ${count}`,
    timeline: "Linha do tempo",
    left: "Saiu da loja",
    arrived: "Chegou",
    delivered: "Entregue",
    incident: "Ocorrência",
    now: "agora",
    doneTitle: (time: string) => (time ? `Entregue às ${time}` : "Entregue"),
    doneSub:
      "Contato e observações somem depois que a loja der baixa, para proteger os dados do cliente.",
    settledSub:
      "A loja deu baixa nesta entrega. Os dados do cliente não aparecem mais.",
    incidentSub:
      "A loja foi avisada e vai orientar você. Siga as instruções que aparecerem aqui.",
    later: (n: number, before: string) =>
      `Esta é a parada ${n}. Siga a ordem da rota: antes vem ${before}.`,
    problem: "Tive um problema nesta entrega",
    journey: "Ver trajeto desta entrega",
  },

  door: {
    title: "Na porta",
    step: (i: number, n: number) => `Passo ${i} de ${n}`,
    steps: { code: "Código", pay: "Pagamento", final: "Entrega" },
    codeTitle: "Peça o código de entrega",
    codeSub: "São 6 números que aparecem no app do cliente.",
    codeGo: "Conferir código",
    codeHint: "Digite os 6 números",
    codeWrong: "Código não confere. Peça para o cliente conferir.",
    cashTitle: (value: string) => `Receba ${value} em dinheiro`,
    cashSub:
      "O cliente vai pagar com uma nota maior. Confira o troco antes de entregar.",
    cashSubExact: "Confira o valor antes de entregar.",
    cardTitle: (value: string) => `Cobre ${value} no cartão`,
    cardSub: "Passe na maquininha e espere aparecer “aprovado”.",
    pixTitle: (value: string) => `Receba ${value} no Pix`,
    pixSub: "Confira o comprovante na tela do cliente antes de entregar.",
    otherTitle: (value: string) => `Receba ${value} na entrega`,
    otherSub: "Escolha como o cliente pagou.",
    paysWith: "Cliente paga com",
    giveChange: "Devolva de troco",
    onCard: "Valor no cartão",
    toReceive: "Valor a receber",
    cardType: "Qual tipo de cartão?",
    pickCard: "Escolha crédito ou débito",
    method: "Como o cliente pagou?",
    otherWay: "Pagou de outro jeito?",
    otherWayClose: "Voltar ao pagamento combinado",
    cashOk: "Recebi e dei o troco",
    cashOkExact: "Recebi o dinheiro",
    cardOk: "Pagamento aprovado",
    otherOk: "Confirmar recebimento",
    finalTitle: (name: string) => `Entregue o pedido para ${name}`,
    finalSub: "Confira se estão todos os itens na sacola.",
    finalCta: "Entreguei",
    codeDone: "Código conferido",
    cashDone: (change: string) =>
      change ? `Dinheiro recebido · troco ${change}` : "Dinheiro recebido",
    cardDone: (value: string) => `Cartão aprovado · ${value}`,
    payDone: (what: string) => `Pagamento · ${what}`,
    problem: "Tive um problema nesta entrega",
    tendered: "Recebeu uma nota maior? Informe o valor",
  },

  sheet: {
    navTitle: "Abrir rota no…",
    remember: "Lembrar minha escolha",
    incTitle: "O que aconteceu?",
    incSub: "A loja é avisada na hora e decide o próximo passo.",
    runTitle: "Não consigo seguir a rota",
    runSub:
      "A loja é avisada na hora e orienta você sobre as paradas que faltam.",
    send: "Avisar a loja",
    sending: "Avisando…",
    reason: "Qual o motivo?",
    note: "Quer contar mais? (opcional)",
    noteOpen: "Adicionar observação",
    close: "Fechar",
    callStore: (name: string) => `Ligar para ${name}`,
  },

  toast: {
    arrived: "Chegada avisada à loja",
    codeOk: "Código correto",
    codeOkSub: "Pode seguir para o próximo passo",
    codeWrong: "Código não confere",
    codeWrongSub: "Peça para o cliente conferir no app",
    copied: "Endereço copiado",
    copyFail: "Não deu para copiar",
    copyFailSub: "Toque e segure o endereço para copiar",
    opening: (app: string) => `Abrindo ${app}`,
    openingSub: "Modo moto · sua posição atual como partida",
    calling: (name: string) => `Ligando para ${name}`,
    incident: (what: string) => `Loja avisada: ${what.toLowerCase()}`,
    incidentSub: "A loja decide o próximo passo",
    ack: "Instrução confirmada",
    fixed: "Correção enviada à loja",
    returned: "Volta avisada",
    returnedSub: "A loja confere sua chegada",
    confirmed: "Retorno confirmado pela loja",
    confirmedSub: "Você está disponível de novo",
    failed: "Não deu certo",
    uncertain: "Sem confirmação do envio",
    uncertainSub: "Toque em “Conferir envio” no cartão",
    blocked: "Falta um passo",
  },

  celebrate: {
    title: "Entrega concluída",
    next: (code: string) => `${code} · próxima parada aberta`,
    last: (code: string) => `${code} · todas feitas, hora de voltar`,
  },

  ret2: {
    tag: "Retorno",
    title: "Volte para a loja",
    due: (time: string) => `Previsão era ${time}`,
    dueOnTime: (time: string) => `Previsão ${time}`,
    onTime: "No horário",
    late: (minutes: number) =>
      minutes > 0
        ? `${minutes} min atrasado · a loja já sabe`
        : "Atrasado · a loja já sabe",
    navigate: "Navegar até a loja",
    summary: "Resumo da saída",
    goods: "Leve de volta para a loja",
    cta: "Voltei para a loja",
    waitTitle: "Você avisou que voltou",
    waitBody:
      "A loja confirma sua chegada. Depois disso você fica disponível para a próxima saída.",
    waitDeliveries: "Entregas nesta saída",
    waitCash: "Dinheiro para acertar",
    waitCashUnknown: "a loja confere",
    waitCard: "Comprovante do cartão",
    waitCardVias: (n: number) => (n === 1 ? "1 via" : `${n} vias`),
    waitEarn: "Seu ganho nesta corrida",
    receipt: "Ver o recibo do dinheiro",
    of: (done: number, total: number) => `${done} de ${total}`,
  },

  runs2: {
    title: "Corridas",
    earn: (model: string) => (model ? `Você recebe · ${model}` : "Você recebe"),
    earnPartial: (model: string) =>
      model ? `Você recebe até agora · ${model}` : "Você recebe até agora",
    delivered: "entregas",
    km: "de rota",
    pending: (n: number) =>
      n === 1 ? "1 entrega ainda sem valor." : `${n} entregas ainda sem valor.`,
    noValue: "a calcular",
    todayDay: (day: string) => `Hoje · ${day}`,
    receipts: "Recibos das corridas · 30 dias",
  },

  settings: {
    title: "Ajustes",
    navTitle: "Abrir rotas no",
    ask: "Perguntar a cada rota",
    privacy: "Privacidade",
    share: "Compartilhar posição",
    shareOn:
      "Ligado · a loja vê você no mapa enquanto esta página estiver aberta.",
    shareOff: "Desligado · a loja não vê onde você está.",
    record: "Registrar trajeto",
    recordSub: (days: number) =>
      `Guarda o caminho de cada viagem por ${days} dias. Não altera seu pagamento.`,
    recordBusy: "Salvando sua escolha…",
    recordOff: "Registro ligado, mas a posição está desligada neste aparelho.",
    more: "O que é enviado e quem vê",
    less: "Ocultar detalhes",
    store: "Falar com a loja",
    noPhone: "Telefone da loja não informado",
  },

  trip: {
    title: "Viagem",
    out: "— Ida",
    back: "— Volta",
    noMap: "trajeto · mapa indisponível",
    pay: "você recebe",
    km: "ida + volta",
    dur: "duração",
    running: "em andamento",
  },
} as const;

/**
 * Os metodos que a tela conhece; o resto sai como o servidor escreveu, em
 * minusculas, para nunca esconder uma forma nova atras de um rotulo errado.
 *
 * O VOCABULARIO DESTA ROTA e o de `CourierStopPaymentMethod`
 * (`courier-link.service.ts`): `PREPAID`, `CASH_ON_DELIVERY`,
 * `CARD_ON_DELIVERY`, `PIX_ON_DELIVERY`, `VOUCHER_ON_DELIVERY`, `COURTESY` e
 * `UNKNOWN`. Faltava justamente o mais comum: dinheiro na porta chegava ao
 * motoboy como "cash on delivery". Os nomes curtos (`CASH`, `PIX`, `CARD`)
 * ficam para uma API mais antiga que ainda os mande.
 *
 * `UNKNOWN` e a entrega de balcao criada sem forma de pagamento: o motoboy
 * recebe, mas o sistema nao sabe como — e a tela diz isso, em vez de inventar
 * uma forma.
 */
const PAYMENT_METHOD: Record<string, string> = {
  CASH: "Dinheiro",
  CASH_ON_DELIVERY: "Dinheiro",
  PIX: "Pix na entrega",
  PIX_ON_DELIVERY: "Pix na entrega",
  CARD: "Cartão na entrega",
  CARD_ON_DELIVERY: "Cartão na entrega",
  VOUCHER: "Vale na entrega",
  VOUCHER_ON_DELIVERY: "Vale na entrega",
  PAID_ONLINE: "Já pago",
  ONLINE: "Já pago",
  PREPAID: "Já pago",
  COURTESY: "Cortesia",
  UNKNOWN: "Forma não informada",
};

/**
 * OS ROTULOS DO SELETOR, pela forma que o servidor grava
 * (`COURIER_DECLARED_PAYMENT_METHODS`). Uma forma que a tela nao conhece sai
 * como o servidor a escreveu, em minusculas — nunca escondida.
 */
const DECLARED_METHOD: Record<string, string> = {
  CASH: "Dinheiro",
  CREDIT_MACHINE: "Crédito",
  DEBIT_MACHINE: "Débito",
  PIX_EXTERNAL: "Pix",
  VOUCHER: "Vale",
};

/**
 * `UNSET` e VAZIO de proposito: "sem modelo definido" e vocabulario de
 * cadastro, e o kicker que o recebia dizia "Seu pagamento · sem modelo
 * definido" para quem so queria saber quanto ia receber. Sem modelo, o kicker
 * e so "Seu pagamento" e o motivo aparece embaixo, por extenso.
 */
const PAY_MODEL: Record<string, string> = {
  PER_KM: "por km de rota prevista",
  FIXED_PER_DELIVERY: "por entrega",
  PER_ZONE: "por faixa de distância",
  PERCENT_OF_FEE: "percentual da taxa de entrega",
  UNSET: "",
};
