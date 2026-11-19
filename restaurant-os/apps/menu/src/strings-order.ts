/** Loaded only with the order screens. No initial-menu dictionary dependency. */
export const to = {
  common: {
    retry:'Atualizar pedido', checking: 'Conferindo…', home: 'Voltar ao cardápio', total: 'Total do pedido',
    order: (code: string) => `Pedido #${code}`,
    offline: 'Você está sem conexão. Mostramos a última atualização recebida.',
    stale: 'Não conseguimos atualizar agora. As informações abaixo são da última consulta.',
    gone: 'Este link de pedido não está disponível.', updated: (time: string) => `Atualizado às ${time}`,
    contactUnavailable: 'A filial ainda não publicou um telefone de contato.',
    newOrder: 'Fazer outro pedido', cancel: 'Precisa cancelar o pedido?',
    blocked: 'Confirme o envio anterior: atualize o pedido antes de pedir de novo.',
  },
  pix: {
    title: 'Pague com Pix', copy: 'Copiar código Pix', expires: (clock: string) => `Expira em ${clock}`, expired: 'Código Pix expirado',
    waiting: 'Aguardando confirmação do banco', verify: 'Já fiz o pagamento',
    pending: 'Ainda não recebemos a confirmação. Pode levar até 1 minuto.',
    expiredHint: 'Atualize para conferir o estado do pagamento antes de tentar novamente.',
    stepOne: 'Abra o app do seu banco', stepTwo: 'Pix › Ler QR code ou Pix copia e cola',
    stepThree: 'Confirme o pagamento e aguarde a confirmação do banco.',
  },
  oven: {
    accepted: (store: string) => `A ${store} aceitou`, baking: 'Massa aberta, no forno',
    out: (time: string) => `Saiu do forno às ${time}`, ready: (time: string) => `Ficou pronto às ${time}`,
    hot: (names: string) => `${names}, quentinha.`, plain: 'Seu pedido está pronto.',
    photoAlt: (names: string) => `Pizza de ${names}`,
    inOven: 'Sua pizza está no forno', readyPickup: 'Pronta! Pode vir buscar', onTheWay: 'Sua pizza saiu para entrega',
  },
  tracking: {
    timeline: 'Onde está seu pedido', waiting: 'aguardando a loja confirmar',
    waitingPayment: 'aguardando o pagamento', confirmed: 'confirmado pela loja',
    preparingHint: 'a cozinha está preparando', leaving: 'Saindo para entrega',
    leavingHint: 'pronto · aguardando o entregador', dispatched: 'A caminho', dispatchedHint: 'o entregador está a caminho',
    courierHint: (name: string) => `${name} está a caminho`, pickupHint: 'retire no balcão',
    tableReady: 'Pronto para servir', tableHint: 'o garçom leva até você', tableOrder: 'Pedido na mesa', tableAt: (label: string) => `Na mesa · ${label}`,
    delivered: 'Entregue', pickedUp: 'Retirado', served: 'Servido',
    done: 'Pedido finalizado', arrives: 'Chega por volta de', ready: 'Pronto por volta de',
    noPromise: 'Aguardando a loja confirmar', noEstimate: 'A loja ainda não publicou uma previsão.', anyMoment: 'A qualquer momento',
    window: (from: string, until: string) => `Previsão: ${from}–${until}`,
    about: (minutes: number) => `~ ${minutes} min`, scheduled: 'Agendado para',
    paid: 'Pagamento aprovado', paidPix: 'Pix aprovado', paidCard: 'Cartão aprovado',
    map: 'Mapa da entrega', mapUnavailable: 'O mapa está indisponível. O status do pedido continua sendo atualizado.',
    courier: 'Seu entregador', items: (count: number) => `${count} ${count === 1 ? 'item' : 'itens'}`,
    rate: 'Avaliar pedido', reviewed: 'Ver avaliação', deliveryCode: 'Código de entrega',
    deliveryCodeHint: 'Informe ao entregador quando receber seu pedido.',
    notices: 'Avisos do pedido', noticesHint: 'A cada mudança, com esta página aberta.',
    // O CARTAO RECUSADO (onda R4): titulo e corpo em duas linhas a 360 px. O
    // corpo so cita o Pix onde a filial o recebe (revisao de UX da R4, M2); a
    // saida e "Pedir de novo" (`t.orders.again`), um pedido NOVO.
    refusedTitle: 'Cartão recusado',
    refusedBody: (pix: boolean) => `Nada foi cobrado. Peça de novo com ${pix ? 'Pix ou ' : ''}outro cartão.`,
    refusedNote: 'Cartão recusado. Nada foi cobrado.',
    // RECUSADO OU EXPIRADO COM DINHEIRO NO MEIO (N1 da revisao de pagamento
    // da R5): "Nada foi cobrado" era falso no ticket pago, que ganha a
    // devolucao. O corpo nao repete o bloco de pagamento — aponta para ele, que
    // diz o trilho e o andamento. `PENDING` e o que a tela nao sabe (o Pix pode
    // ter saido do banco agora), e ali a frase nao afirma cobranca nenhuma.
    // Duas linhas a 360 px, como o corpo do cartao recusado.
    endedRefundBody: 'O valor pago volta pela mesma forma. Veja abaixo.',
    endedUnsureBody: 'Se houve cobrança, o valor volta. Veja abaixo.',
    // CANCELADO com o pagamento ainda `PAID` (09/10/2026): quando o
    // cancelamento abre a devolucao sozinho (a entrega paga com uma cobranca
    // online so), o estado ja e `REFUND_PENDING`. `PAID` aqui e devolucao que
    // passa pela loja (o caixa estorna), e a frase diz isso em vez do
    // "Pagamento confirmado. A loja ja foi avisada." de um pedido vivo.
    paidCancelledNote: 'Pagamento recebido. Fale com o restaurante para a devolução.',
    // Desfecho ruim sem nada capturado (`EXPIRED`/`null`): nao ha o que pagar.
    unpaidVoidNote: 'Este pagamento não foi concluído e não vale mais.',
    // A LINHA DO AVISO DO TOPO NOS DESFECHOS (R5, A1): recusado, cancelado,
    // expirado e cartao recusado ja dizem o porque e a saida no cartao do
    // desfecho, logo abaixo, em ate 2 linhas. O aviso cabe em 2 (titulo + esta
    // linha) e aponta para la, sem repetir uma afirmacao sobre dinheiro.
    endedNotice: 'Veja abaixo o que fazer.',
  },
  rate: {
    title: 'Avaliar pedido', questionOne: 'Como estava', questionTwo: 'a comida?',
    kitchen: (branch: string) => `Vai direto para a cozinha da filial ${branch}`,
    choose: 'Toque nas estrelas', one: 'Não curti', two: 'Poderia ser melhor', three: 'Foi ok', four: 'Muito bom!', five: 'Perfeito!',
    stars: 'Sua nota', starLabel: (rating: number) => `${rating} ${rating === 1 ? 'estrela' : 'estrelas'}`,
    tags: 'O que você achou?', comment: 'Conte mais (opcional)', commentHint: 'Até 280 caracteres.',
    characters: (count: number) => `${count}/280`, submit: 'Enviar avaliação', submitting: 'Enviando…',
    retry: 'Conferir e tentar novamente', unknown: 'A resposta não chegou. Vamos conferir se a cozinha recebeu antes de repetir.',
    locked: 'Mantivemos a avaliação enviada para repetir a mesma tentativa com segurança.',
    thanks: 'Obrigado!', received: (branch: string) => `A equipe da filial ${branch} recebeu sua avaliação.`,
    points: (points: number) => `+${points} pontos no Clube`,
    recorded: (rating: number) => `Sua avaliação: ${rating} de 5 estrelas`,
    unavailable: 'A avaliação não está disponível para este pedido.',
    notDelivered: 'Você pode avaliar quando a loja concluir seu pedido.',
    closed: 'O prazo para avaliar este pedido terminou.', busy: 'A loja recebe muitas avaliações agora. Tente novamente em alguns minutos.',
    failed: 'Não conseguimos enviar agora. Tente novamente.',
    tooMany: 'Você fez muitas tentativas agora. Aguarde um pouco antes de tentar novamente.',
    rateLimit: (seconds: number) => `Aguarde ${seconds} segundos antes de tentar novamente.`,
    tagsLabels: {
      SABOR: 'Sabor', TEMPERATURA: 'Temperatura', EMBALAGEM: 'Embalagem', RAPIDEZ: 'Rapidez', PORCAO: 'Porção generosa',
      DEMOROU: 'Demorou', FRIO: 'Veio frio', FALTOU_ITEM: 'Faltou item',
    },
  },
} as const;
