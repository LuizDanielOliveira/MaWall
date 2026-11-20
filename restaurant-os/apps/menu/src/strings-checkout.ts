/** Phrases loaded only with the checkout experience. */
export const tx = {
  checkout: {
    title: "Finalizar pedido",
    pickupReady: (min: number, max: number) => `Fica pronto em ${min}–${max} min. Sem taxa.`,
    etaChoice: (min: number, max: number, free: boolean) => `${min}–${max} min${free ? " · grátis" : ""}`,
    // Avaliacao de 19/11/2026: a taxa cotada aparece na propria aba "Entrega", e nao so no resumo.
    etaFee: (min: number, max: number, fee: string) => `${min}–${max} min · ${fee}`,
    step: (current: number) => `Etapa ${current} de 3`,
    receive: "Entrega", pay: "Pagar", review: "Revisar", contact: "Quem recebe",
    continue: "Continuar",
    pickup: (branch: string) => `Balcão ${branch}`,
    route: "Rota", routeLabel: (branch: string) => `Ver rota até ${branch}`,
    nextAddress: "Confirme o endereço antes de continuar.",
    /*
     * A CONTA EXIGIDA NA PAGINA UNICA (onda R3, m36): o rodape diz o verbo que
     * leva a entrada, e o cartao online explica por que os campos nao abriram.
     */
    signInToOrder: "Entrar para fazer o pedido",
    signInForCard: "Entre na sua conta para pagar com cartão.", signIn: "Entrar",
    /*
     * O CARTAO RECUSADO DE VEZ (P0 de 02/10/2026): o provedor provou que nada
     * foi criado (recusa do emissor ou da validacao, como o 4037 do valor). A
     * frase do servidor vem em seguida e diz o motivo; aqui so o titulo e as
     * duas saidas que existem. Nunca "verificando": nao ha o que verificar.
     * A saida do Pix diz o que FAZ — troca a forma; quem paga e o rodape, que
     * passa a dizer "Pagar com Pix" (revisao de UX da R3, m6: eram dois
     * botoes iguais em sequencia, e o primeiro prometia pagar).
     */
    cardRefused: "Não foi possível pagar com cartão.",
    cardRefusedFallback: "Nada foi cobrado. Tente outro cartão.",
    // "Digitar de novo" (revisao de UX da R4, m2): o formulario renasce
    // e serve as seis frases do emissor — o mesmo cartao depois de liberar no
    // banco ou outro cartao —, sem prometer "outro" a quem so precisa confirmar.
    // Curto de proposito: mora ao lado de "Trocar para Pix" no bloco da
    // recusa, e "Digitar cartao de novo" quebrava em 2 linhas a 390 px (gate).
    payWithPix: "Trocar para Pix", otherCard: "Digitar de novo", otherMethod: "Escolher outra forma de pagamento",
    // R4 (motivo fechado no 402): quando o que falhou foi um DADO do titular
    // ou do cartao, a saida e corrigir — o formulario volta com o que foi
    // digitado; nas parcelas, escolher outras (m1 da revisao de UX da R4).
    fixCard: "Corrigir dados", fixInstallments: "Escolher parcelas",
    pickupReview: (branch: string) => `Retirada · ${branch}`,
    deliveryReview: "Entrega no endereço confirmado",
    addCard: "Adicionar cartão", editItem: (name: string) => `Editar ${name}`,
    pixCTA: "Pagar com Pix", cardCTA: "Pagar com cartão",
    reviewTitle: "Confira seu pedido", identity: "Seus dados e resumo",
    preparing: "Enviando seu pedido…", bank: "Falando com o seu banco…",
    processingHint: "Aguarde a resposta. Não feche esta página.",
    recovery: "Confira se seu pedido foi recebido",
    openingCard: "Aguarde a abertura dos campos seguros do cartão.",
  },
  payment: { online: "Pague pelo site", pickup: "Pague na retirada", delivery: "Pague na entrega",
    terminalKind: "Como vai usar a maquininha?", credit: "Crédito", debit: "Débito" },
} as const;
