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
  preview: {
    title: "Seu cartão", generic: "Crédito", flip: "Virar a ilustração do cartão",
    holder: "Nome no cartão", installments: "Parcelas", namePlaceholder: "NOME DO TITULAR",
    hint: "Confira os dados do seu cartão",
    backHint: "Código de segurança · nunca guardamos esse código.",
    brand: (name: string) => (({ visa: "Visa", master: "Mastercard", amex: "American Express", elo: "Elo", hipercard: "Hipercard" } as Record<string, string>)[name] ?? name.toUpperCase()),
    terms: (max: number) => max > 1 ? `Crédito · até ${max}x sem juros` : "Crédito · à vista",
    // "Cartão pronto" e nao "pronto para confirmar" (R5, revisao de UX M2): a
    // pessoa ACABOU de confirmar, e a frase longa quebrava em 2 linhas a 360 px
    // — com o titular embaixo a linha de status (role=status) dava 3, contra a
    // regra das 2 linhas do dono. A cobranca so acontece no "Pagar" do rodape.
    confirm: "Confirmar dados do cartão", ready: "Cartão pronto", change: "Alterar dados",
    confirmInstallment: (count: number, value: string) => `${count}x de ${value}`,
    confirmHint: "A cobrança acontece apenas ao confirmar o pedido.", back: "Voltar ao checkout",
  },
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
  secure: "Seus dados de cartão ficam protegidos pelo banco de pagamentos.",

  numberLabel: "Número do cartão",
  // A confirmacao FALADA da bandeira que acendeu (a fileira e grafismo).
  brandDetected: (brand: string) => `Bandeira reconhecida: ${brand}`,
  expiryLabel: "Validade",
  // "CVV" e nao "Código de segurança": o rótulo longo quebrava em DUAS linhas
  // na coluna estreita ao lado da validade, e o campo de segurança nascia um
  // degrau abaixo do da validade (captura do dono, 28/08). A sigla é a que
  // está impressa no cartão e a que o cliente já procura.
  cvcLabel: "CVV",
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

  /*
   * O E-MAIL, E POR QUE ELE APARECE AQUI SEM SER OBRIGATÓRIO.
   *
   * A cobrança de cartão exige um endereço de pagador. Quando o cliente não
   * informa nenhum, o servidor manda uma constante nossa — a MESMA para todo
   * comprador de toda loja. Para o antifraude do provedor isso não é um sinal
   * fraco, é um sinal RUIM: um único endereço comprando com cartões
   * diferentes, de aparelhos diferentes, o dia inteiro, é o desenho de fraude
   * por velocidade. O campo existe para quebrar esse empilhamento.
   *
   * OPCIONAL PORQUE A CONTA FECHA ASSIM: obrigar e-mail em um formulário de
   * lanche perde mais pedido do que o antifraude devolve. O rótulo diz
   * "opcional" na própria etiqueta, e não só na dica, porque quem está com
   * pressa lê a etiqueta e pula o resto.
   *
   * A DICA VENDE O CAMPO em vez de explicar o antifraude: "reduz a chance de
   * recusa" é o que faz alguém digitar; "melhora nossa taxa de aprovação" é
   * problema da loja, e ninguém digita para resolver problema da loja.
   *
   * DO TITULAR, E NÃO DE QUEM PEDE — e esta palavra custou uma recusa real.
   *
   * O rótulo dizia só "E-mail", ao lado de um campo de CPF cuja dica diz, com
   * todas as letras, "é o CPF de quem é dono do cartão". Os dois viajam no
   * MESMO objeto `payer` da cobrança. Num pedido pago com o cartão de outra
   * pessoa — o caso mais comum de todos, o filho pedindo com o cartão da mãe —
   * isso montava um pagador que não existe: e-mail de um, documento de outro.
   *
   * Identidade que não fecha não é sinal fraco, é sinal RUIM: é o desenho de
   * quem usa cartão que não é seu. E o pior é que a tela estava CONVIDANDO a
   * incoerência, porque a dica antiga falava do banco de quem lê ("seu banco").
   *
   * Quando é o próprio comprador pagando, nada muda: as duas pessoas são a
   * mesma. Quando não é, o `payer` passa a descrever uma pessoa só.
   */
  emailLabel: "E-mail do titular (opcional)",
  holderHelp: "Sobre os dados do titular",
  emailHint:
    "O e-mail de quem é dono do cartão — a mesma pessoa do CPF acima. Reduz a chance de recusa e o recibo vai para ele.",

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

  errorSecureIncomplete: "Preencha o número, a validade e o CVV nos campos protegidos para confirmar o cartão.",
  errorHolder: "Escreva o nome como está impresso no cartão.",
  errorTaxId: "Confira o CPF do titular do cartão.",
  // Só aparece se a pessoa DIGITOU algo — campo vazio é escolha, não erro. A
  // frase pede para conferir em vez de acusar: o caso comum é o dedo no lugar
  // errado do teclado, não alguém tentando enganar o formulário.
  errorEmail: "Confira o e-mail digitado, ou deixe o campo em branco.",

  /*
   * OS ESTADOS DO PAGAMENTO. Cada um responde "o que está acontecendo" e "o
   * que eu faço agora" — sem os dois, uma tela que fica dois segundos parada
   * vira um toque duplo no botão de pagar.
   */
  statusLoading: "Abrindo o pagamento seguro.",
  statusPreparing: "Preparando o pagamento com segurança.",
  statusTokenizing: "Confirmando o cartão com o banco de pagamentos.",
  statusApproved: "Dados do cartão preparados. Aguardando confirmação do pagamento.",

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
  errorTimeout: "A preparação do cartão demorou demais.",
  errorTimeoutHint:
    "O pedido ainda não foi enviado. Confira sua conexão e tente de novo, ou escolha outra forma de pagamento.",
} as const;
