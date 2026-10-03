/** Copy for the lazy public coupon catalog. Eligibility is decided by quote. */
export const tco = {
  table:'Cupons não se aplicam à conta compartilhada da mesa.',
  // So o nome da filial (revisao de UX da onda R0, M3): "Válidos na …" em cima
  // de uma lista toda indisponivel para a conta era a contradicao que o dono viu.
  title: 'Cupons', branch: (name: string) => name,
  noneForAccount: 'Nenhum cupom disponível para sua conta agora.',
  code: 'Código do cupom', placeholder: 'Tem um código? Digite aqui', apply: 'Aplicar', applying: 'Conferindo…',
  applied: 'Aplicado', selected: 'Selecionado', remove: 'Remover cupom', useSelected: 'Conferir na sacola',
  empty: 'Nenhum cupom público nesta filial no momento', emptyHint: 'Tem um código? Digite acima.',
  loading: 'Buscando cupons da filial…', failed: 'Não foi possível atualizar os cupons. Tente de novo.',
  retained: 'Estes são os últimos cupons consultados. A sacola confere se ainda valem.', retry: 'Tentar de novo',
  disabled: 'Esta filial não está oferecendo cupons no momento.',
  pending: 'Código selecionado. Vamos conferir na sacola.',
  address: 'Código selecionado. Confirme o endereço na sacola para conferir o desconto.',
  accepted: (code: string) => `Cupom ${code} aplicado nesta cotação.`,
  refused: 'Este código não vale nesta sacola. Confira as condições e tente de novo.',
  removalFailed: 'Não foi possível remover o cupom agora. Tente de novo.', removed: 'Cupom removido.',
  offline: 'Você está sem conexão. Volte à internet para conferir os cupons.',
  conditions: 'Condições publicadas pela filial', check: 'Validade e elegibilidade são conferidas na sacola e no pedido.',
  off: 'de desconto', delivery: 'Frete', free: 'grátis', minimum: (amount: string) => `A partir de ${amount} em itens`,
  pickup: 'Retirada', deliveryMode: 'Entrega', both: 'Retirada e entrega', noMode: 'Modalidade conferida na sacola',
  first: 'Somente no primeiro pedido elegível', until: (day: string) => `Válido até ${day}`, noDeadline: 'Sem prazo publicado',
  minimumShort: (amount: string) => `Mínimo ${amount}`, firstShort: '1º pedido', pickupOnly: 'Só retirada', deliveryOnly: 'Só entrega',
  details: (code: string) => `Ver condições do cupom ${code}`,
  browse: 'Ver cardápio', viewCart: 'Ver sacola',
  /*
   * RECUSA COM MOTIVO (02/10/2026). O cartao "nao aplicado" da sacola, do
   * checkout e da lista: o codigo continua visivel, o motivo vem de `ta.coupon`
   * e a saida e uma so — tirar o cupom. "Remover cupom e fazer o pedido" e a
   * saida do 422 no envio; no cartao online ela so tira o cupom e devolve o
   * pedido para conferencia, porque o valor do parcelamento muda junto.
   */
  notApplied: 'Não aplicado', removeShort: 'Remover', removeNamed: (code: string) => `Remover cupom ${code}`,
  /*
   * A saida do envio recusado tem a anatomia do botao do rodape (verbo · valor)
   * e o rodape a ESPELHA enquanto ela esta aberta (revisao de UX da onda R0,
   * M1): antes ele continuava "Fazer pedido" e nao fazia nada.
   */
  removing: 'Removendo…', removeAndOrder: 'Remover cupom e fazer o pedido',
  removeAndReview: 'Remover cupom e conferir o pagamento',
  orderWithout: 'Fazer pedido sem o cupom', reviewWithout: 'Conferir pagamento sem o cupom',
  fixHint: (card: boolean) => card ? 'Toque em Remover cupom e conferir o pagamento. Nada foi cobrado.' : 'Toque em Remover cupom e fazer o pedido para pedir sem o desconto. Nada foi cobrado.',
  staleChecking: 'Estamos conferindo o cupom de novo com a loja…',
  rechecked: (code: string, total: string) => `Cupom ${code} conferido: total ${total}. Toque em Fazer pedido.`,
  welcomeNote: 'Cupom de 1º pedido: vale no primeiro pedido deste telefone nesta loja.',
  totalChanged: (total: string) => `Sem o cupom, o total ficou ${total}. Confira e toque em Fazer pedido.`,
  reviewCard: (total: string) => `Cupom removido. Novo total: ${total}. Toque em Fazer pedido.`,
  unavailable: 'Indisponíveis para sua conta',
  /*
   * O CUPOM ESCOLHIDO AINDA SEM VEREDITO (02/10/2026): escolhido no pop-up, na
   * lista ou num banner, ou reperguntado depois do login, da troca de
   * modalidade ou do endereco. A tela diz que esta conferindo — e o envio
   * espera —, em vez de mostrar um desconto que o token ainda nao carrega.
   */
  /*
   * O CUPOM QUE SAIU POR PRAZO (onda R3, UX m10): a escolha vale 6 h, e a
   * sacola diz uma vez que ela saiu, com o caminho de volta a um toque. Selo
   * e frase nao repetem "saiu da sacola" (revisao de UX da R3, M1).
   */
  expiredBadge: 'Expirou', expired: 'Ficou 6 h na sacola sem pedido.', reapply: 'Aplicar de novo',
  dismissShort: 'Dispensar', dismissNamed: (code: string) => `Dispensar o aviso do cupom ${code}`,
  checking: (code: string) => `Conferindo o cupom ${code}…`, recheck: 'Conferir cupom',
  checkingShort: 'Conferindo cupom…',
  pendingAddress: (code: string) => `Cupom ${code} escolhido. O desconto sai ao confirmar o endereço.`,
  pendingRetry: (code: string) => `Não conseguimos conferir o cupom ${code} agora.`,
} as const;
