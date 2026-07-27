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
    openNow: 'Aberto agora',
    closedNow: 'Fechado',
    // Faixa, não promessa: cozinha não é determinística e prometer "30 min"
    // cria uma dívida que a operação paga no telefone.
    prepRange: (min: number, max: number) => `${min} a ${max} min de preparo`,
    pickupOnly: 'Retirada no balcão',
    minOrder: (value: string) => `Pedido mínimo ${value}`,
  },

  menu: {
    searchPlaceholder: 'Buscar no cardápio',
    searchEmpty: 'Nenhum item com esse nome.',
    searchEmptyHint: 'Tente outra palavra ou veja as categorias.',
    soldOut: 'Esgotado hoje',
    empty: 'O cardápio ainda não foi publicado.',
    emptyHint: 'Fale com o restaurante para saber o que tem hoje.',
  },

  item: {
    add: 'Adicionar',
    decrease: 'Diminuir quantidade',
    increase: 'Aumentar quantidade',
    noteLabel: 'Observação',
    notePlaceholder: 'Ex.: sem cebola, molho à parte',
    // Diz o que a observação NÃO resolve. Sem isso o cliente pede troca de item
    // ali e descobre na entrega que não valeu.
    noteHint: 'A cozinha lê antes de preparar. Trocas de item não entram aqui.',
    close: 'Fechar',
  },

  cart: {
    title: 'Sua sacola',
    empty: 'Sua sacola está vazia.',
    emptyAction: 'Ver o cardápio',
    remove: 'Remover',
    subtotal: 'Subtotal',
    pickupNoFee: 'Sem taxa na retirada',
    deliveryFee: 'Taxa de entrega',
    // A taxa só existe depois da cotação. Enquanto não existe, a linha diz
    // isso — em vez de mostrar R$ 0,00 e virar cobrança surpresa no fim.
    deliveryFeePending: 'Informe o endereço',
    total: 'Total',
    checkout: 'Continuar',
    // O botão É a frase quando falta valor. Botão cinza sem explicação faz o
    // cliente achar que o site quebrou.
    minOrderGap: (falta: string, minimo: string) =>
      `Pedido mínimo ${minimo}. Faltam ${falta} para enviar.`,
  },

  checkout: {
    title: 'Só falta você se identificar',
    phoneLabel: 'Telefone com DDD',
    phoneHint: 'É por ele que a loja fala com você se precisar.',
    nameLabel: 'Nome',
    namePlaceholder: 'Como te chamar',
    noteLabel: 'Observação do pedido',
    notePlaceholder: 'Ex.: chego às 20h',
    submit: 'Enviar pedido',
    submitting: 'Enviando…',
    payAtPickup: 'Você paga na retirada.',
    payAtDelivery: 'Você paga na entrega.',
    // O slot do CTA vira a frase que falta cumprir, como no pedido mínimo.
    needAddress: 'Informe o endereço para enviar.',
    back: 'Voltar',
  },

  fulfillment: {
    title: 'Como você quer receber',
    pickup: 'Retirar no balcão',
    delivery: 'Entrega no endereço',
    // Cada opção diz o que CUSTA e quem se desloca. Sem isso o cliente escolhe
    // entrega e descobre a taxa duas telas depois.
    pickupHint: 'Você busca no restaurante. Sem taxa.',
    deliveryHint: 'Um entregador leva até você. A taxa depende da distância.',
    setAddress: 'Informar endereço',
    changeAddress: 'Trocar endereço',
  },

  address: {
    title: 'Para onde vamos entregar',
    postalCodeLabel: 'CEP',
    postalCodePlaceholder: '00000-000',
    postalCodeHint: 'Rua, bairro e cidade vêm preenchidos.',
    looking: 'Buscando o endereço…',
    numberLabel: 'Número',
    numberPlaceholder: 'Ex.: 1024',
    complementLabel: 'Complemento',
    complementOptional: 'opcional',
    complementPlaceholder: 'Ex.: apto 42, bloco B',
    referenceLabel: 'Ponto de referência',
    referencePlaceholder: 'Ex.: portão verde ao lado da farmácia',
    // Diz o BENEFÍCIO operacional, não "ajude a gente": referência é o que
    // impede a ligação do entregador na porta errada.
    referenceHint: 'Uma referência evita o entregador ligar procurando você.',

    useLocation: 'Usar minha localização',
    locating: 'Lendo a localização…',
    // Negar a permissão não é erro e não trava nada. A frase não insiste e não
    // volta a pedir.
    locationDenied: 'Seguimos com o endereço digitado. Se quiser, ajuste o ponto no mapa.',
    locationFailed: 'Não deu para ler a localização agora. O endereço digitado já serve.',
    locationDone: 'Localização usada para marcar o ponto.',

    pinTitle: 'Confirme o ponto da entrega',
    pinHint: 'O entregador vai até este ponto.',
    pinAdjust: 'Ajustar ponto',
    pinDrag: 'Arraste o mapa até o pino ficar na entrada. As setas do teclado também movem.',
    pinSave: 'Confirmar ponto',
    pinCancel: 'Manter como estava',
    pinMoveLabel: 'Mover o mapa para posicionar o pino',
    pinCredit: '© Mapbox © OpenStreetMap',
    // Aproximado é um aviso, não um bloqueio: o pedido continua possível.
    pinApproximate: 'A marcação está aproximada. Ajuste o ponto para o entregador não errar a porta.',
    // Sem token de mapa a tela não quebra: some o mapa, fica o endereço.
    mapUnavailable: 'Confira o endereço acima antes de continuar.',

    feeLabel: 'Taxa de entrega',
    etaLabel: (minutes: number) => `${minutes} min até a porta`,
    distanceLabel: (km: string) => `${km} km do restaurante`,

    // Fora da área NÃO é culpa de quem mora longe. A frase diz o que sobra.
    outOfRange: 'Este endereço está fora da área de entrega.',
    outOfRangeHint: 'A retirada no balcão continua disponível para este pedido.',
    switchToPickup: 'Mudar para retirada',

    needNumber: 'Digite o número para calcular a taxa.',
    needPostalCode: 'Informe o CEP e o número para continuar.',
    postalCodeUnknown: 'Não encontramos esse CEP.',
    postalCodeUnknownHint: 'Confira os oito dígitos com o carteiro do bairro ou tente o CEP da rua.',
    quoteFailed: 'Não conseguimos calcular a taxa agora.',
    quoteFailedHint: 'Confira o CEP e o número, ou tente de novo em alguns segundos.',
    quoteTooMany: 'Muitas consultas em pouco tempo.',
    quoteTooManyHint: 'Aguarde alguns segundos e toque de novo.',

    confirm: 'Usar este endereço',
    confirming: 'Calculando…',
    back: 'Voltar para a sacola',
  },

  payment: {
    title: 'Como você vai pagar',
    cash: 'Dinheiro',
    card: 'Cartão na entrega',
    pix: 'Pix na entrega',
    // Pergunta pelo VALOR, não pelo troco: o cliente sabe com quanto vai pagar,
    // a conta é nossa.
    changeTitle: 'Precisa de troco?',
    changeNo: 'Levo o valor certo',
    changeYes: 'Vou pagar com',
    changeFor: 'Troco para quanto?',
    changePlaceholder: 'Ex.: 50,00',
    // Mostrar o troco calculado tira a dúvida antes de o entregador sair.
    changeResult: (troco: string) => `Troco de ${troco}`,
    changeBelow: 'Esse valor é menor que o total do pedido.',
    changeOverLimit: (teto: string) => `Esta loja leva troco de até ${teto}.`,
    noteLabel: 'Observação do pagamento',
    notePlaceholder: 'Ex.: vou pagar com nota de 100',
  },

  track: {
    title: 'Pedido enviado',
    // A verdade operacional: o restaurante ainda vai confirmar. Dizer
    // "confirmado" aqui seria mentir sobre o estado.
    pendingTitle: 'Aguardando a confirmação da loja',
    pendingBody: 'Assim que a cozinha aceitar, seu pedido entra na fila.',
    acceptedTitle: 'Pedido aceito',
    acceptedBody: 'A cozinha já está preparando.',
    rejectedTitle: 'A loja não pôde aceitar',
    rejectedBody: 'Nada foi cobrado. Fale com o restaurante para entender.',
    expiredTitle: 'O pedido expirou sem resposta',
    expiredBody: 'Nada foi cobrado. Se ainda quiser, faça um novo pedido.',
    saveLink: 'Guarde este link para acompanhar.',
    newOrder: 'Fazer outro pedido',
  },

  errors: {
    // Cada erro diz o que aconteceu E o que fazer. Nenhum culpa o cliente.
    storeClosed: 'A loja fechou agora há pouco.',
    storeClosedHint: 'Seu pedido não foi enviado. Volte no próximo horário.',
    itemGone: 'Um item da sacola acabou.',
    itemGoneHint: 'Revise a sacola para continuar.',
    tooLarge: 'O pedido passou do limite aceito pelo link.',
    tooLargeHint: 'Para pedidos grandes, ligue para a loja.',
    // A cotação envelhece: taxa e distância congeladas há muito tempo não valem
    // mais. Recalcular é um toque, e o cliente precisa saber ONDE tocar.
    quoteStale: 'A taxa desta entrega precisa ser calculada de novo.',
    quoteStaleHint: 'Toque em trocar endereço e confirme o ponto outra vez.',
    phone: 'Confira o telefone: use DDD e número.',
    name: 'Escreva um nome para a loja te chamar.',
    network: 'Não conseguimos falar com a loja.',
    networkHint: 'Confira sua conexão e tente de novo.',
    notFound: 'Este link não existe mais.',
    notFoundHint: 'Peça o endereço atualizado ao restaurante.',
    retry: 'Tentar de novo',
  },

  a11y: {
    loading: 'Carregando',
    cartCount: (n: number) => `${n} ${n === 1 ? 'item' : 'itens'} na sacola`,
  },
} as const;

/** Centavos para moeda. Uma função só, porque o app inteiro fala em centavos. */
export function money(cents: number, currency = 'BRL') {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency,
  }).format(cents / 100);
}
