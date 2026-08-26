/**
 * AS FRASES DO FORMULÁRIO DE CARTÃO — fora de `strings.ts` de propósito.
 *
 * O dicionário principal viaja no pacote de ENTRADA: ele é importado por
 * `App.tsx`, e o navegador de quem abriu o link no Instagram baixa cada byte
 * dele antes de o primeiro preço aparecer. Estas frases só existem depois de a
 * pessoa ter escolhido pagar com cartão — e a maioria jamais escolhe.
 *
 * Este módulo é importado SOMENTE por `state/card-form.ts` e por
 * `components/CardPaymentForm.tsx`, que são carregados sob demanda. Um import
 * a partir de qualquer módulo da árvore do cardápio traz as duas coisas de
 * volta para a entrada sem nenhum aviso — é a mesma armadilha que já aconteceu
 * uma vez com um VALOR exportado por `AddressStep`.
 *
 * O tom é o de `strings.ts`: imperativo na ação, erro que nunca culpa o
 * cliente e sempre diz COMO resolver, número sempre com unidade.
 *
 * ENCOLHEU NA MIGRAÇÃO PARA O MERCADO PAGO, e o que sumiu diz o que mudou:
 * `errorNumber`, `errorExpiry`, `errorCvc` e as dicas de quantos dígitos tem o
 * código de segurança eram frases NOSSAS sobre campos NOSSOS. Esses campos
 * agora são iframes do provedor, que valida e escreve o próprio erro em
 * português (ver o `locale` em `createCardSdk`). Manter as frases aqui
 * produziria duas mensagens sobre o mesmo campo, e a nossa seria a errada.
 */
export const tc = {
  /** Título do bloco. Curto: quem chegou aqui já sabe que vai pagar. */
  title: "Dados do cartão",
  /*
   * A LINHA DE SEGURANÇA, e ela ficou MAIS verdadeira que a anterior.
   *
   * A frase antiga era "os dados são embaralhados no seu aparelho antes de
   * sair", o que descrevia a criptografia do trilho antigo. Agora o número não
   * é embaralhado por nós: ele é digitado DENTRO de um campo do banco de
   * pagamentos, que esta página só emoldura. Dizer isso em uma frase curta é o
   * que faz alguém digitar dezesseis dígitos numa página que abriu por um link
   * do Instagram.
   */
  secure: "Os campos do cartão são do banco de pagamentos. O número não passa por esta loja.",

  numberLabel: "Número do cartão",
  expiryLabel: "Validade",
  cvcLabel: "Código de segurança",
  // Diz ONDE está o número, porque é a pergunta que todo mundo faz. Sem a
  // variante do Amex: quem sabe qual bandeira é, agora, é o provedor — e uma
  // dica nossa que dissesse "3 números" a um portador de Amex mandaria contar
  // errado.
  cvcHint: "Os números impressos no cartão, fora o número principal.",
  holderLabel: "Nome impresso no cartão",
  holderPlaceholder: "Como está escrito no cartão",
  taxIdLabel: "CPF do titular",
  // O banco confere o CPF contra o cartão. Sem esta frase, quem paga com o
  // cartão do cônjuge digita o próprio CPF e leva uma recusa sem explicação.
  taxIdHint: "É o CPF de quem é dono do cartão, não o de quem vai receber.",

  installmentsLabel: "Parcelamento",
  // "à vista" e não "1x": é como o cliente pensa, e distingue de "1x sem juros"
  // que sugere existir 1x com juros.
  installmentsSingle: (valor: string) => `À vista — ${valor}`,
  installmentsOption: (parcelas: number, valor: string, total: string) =>
    `${parcelas}x de ${valor} — total ${total}`,
  // O piso por parcela é regra da loja, não do banco, e sem esta frase a lista
  // simplesmente para num número aleatório.
  installmentsFloor: (piso: string) =>
    `Esta loja parcela em valores a partir de ${piso} por parcela.`,

  errorHolder: "Escreva o nome como está impresso no cartão.",
  errorTaxId: "Confira o CPF do titular do cartão.",

  /*
   * OS ESTADOS DO PAGAMENTO. Cada um responde "o que está acontecendo" e "o
   * que eu faço agora" — sem os dois, uma tela que fica dois segundos parada
   * vira um toque duplo no botão de pagar.
   */
  statusLoading: "Abrindo o pagamento seguro.",
  statusPreparing: "Preparando o pagamento com segurança.",
  statusTokenizing: "Confirmando o cartão com o banco de pagamentos.",
  statusApproved: "Cartão confirmado. Enviando o pedido.",

  /*
   * AS FALHAS QUE NÃO SÃO RECUSA DO BANCO. Elas precisam de frases próprias
   * porque a saída é outra: recusa manda trocar de cartão, e isto aqui manda
   * tentar de novo ou pagar de outro jeito — dizer "cartão recusado" quando o
   * que caiu foi a nossa conexão faz o cliente ligar para o banco à toa.
   */
  errorSdk: "Não foi possível abrir o pagamento seguro.",
  errorSdkHint:
    "Confira sua conexão e tente de novo, ou escolha outra forma de pagamento.",
  // Os campos do provedor não subiram. Não é erro do cliente e não adianta ele
  // reler o que digitou: não há o que reler, porque os campos não apareceram.
  errorFields: "Os campos seguros do cartão não abriram.",
  errorFieldsHint:
    "Atualize a página e tente de novo, ou escolha outra forma de pagamento.",
  /*
   * A BANDEIRA NÃO FOI RECONHECIDA — e esta é a frase que mais custa acertar.
   *
   * Ela aparece quando o provedor não soube dizer qual é o cartão a partir dos
   * primeiros dígitos: número incompleto, ou uma bandeira que esta conta não
   * aceita. Nos dois casos o conserto é o mesmo e está no campo do número, mas
   * NÓS não podemos apontar o cursor para lá — o campo é um iframe do provedor.
   * Por isso a frase precisa dizer qual campo conferir, em vez de contar com o
   * foco.
   */
  errorBrand: "Não reconhecemos esse cartão.",
  errorBrandHint:
    "Confira o número do cartão. Se estiver certo, esta loja pode não aceitar essa bandeira.",
  errorTokenize: "Não foi possível preparar o cartão neste aparelho.",
  errorTokenizeHint: "Tente de novo ou escolha outra forma de pagamento.",
} as const;
