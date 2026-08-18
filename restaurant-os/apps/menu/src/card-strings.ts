/**
 * AS FRASES DO FORMULÁRIO DE CARTÃO — fora de `strings.ts` de propósito.
 *
 * O dicionário principal viaja no pacote de ENTRADA: ele é importado por
 * `App.tsx`, e o navegador de quem abriu o link no Instagram baixa cada byte
 * dele antes de o primeiro preço aparecer. Estas trinta e poucas frases só
 * existem depois de a pessoa ter escolhido pagar com cartão — e a maioria
 * jamais escolhe.
 *
 * Este módulo é importado SOMENTE por `state/card-form.ts` e por
 * `components/CardPaymentForm.tsx`, que são carregados sob demanda. Um import
 * a partir de qualquer módulo da árvore do cardápio traz as duas coisas de
 * volta para a entrada sem nenhum aviso — é a mesma armadilha que já aconteceu
 * uma vez com um VALOR exportado por `AddressStep`.
 *
 * O tom é o de `strings.ts`: imperativo na ação, erro que nunca culpa o
 * cliente e sempre diz COMO resolver, número sempre com unidade.
 */
export const tc = {
  /** Título do bloco. Curto: quem chegou aqui já sabe que vai pagar. */
  title: "Dados do cartão",
  /*
   * A LINHA DE SEGURANÇA, e ela é literalmente verdadeira.
   *
   * Não é um selo decorativo: os dados são cifrados no navegador com a chave
   * pública do provedor e o restaurante — e nós — recebemos apenas um bloco
   * embaralhado. Escrever isso em uma frase é o que faz alguém digitar
   * dezesseis dígitos numa página que abriu por um link do Instagram.
   */
  secure: "Os dados são embaralhados no seu aparelho antes de sair.",

  numberLabel: "Número do cartão",
  numberPlaceholder: "0000 0000 0000 0000",
  expiryLabel: "Validade",
  expiryPlaceholder: "MM/AA",
  cvcLabel: "Código de segurança",
  // Diz ONDE está o número, porque é a pergunta que todo mundo faz. O Amex é
  // a exceção que quebra a explicação padrão, então ele tem a sua.
  cvcHint: "Os 3 números do verso do cartão.",
  cvcHintAmex: "Os 4 números da frente do cartão.",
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

  errorNumber: "Confira o número do cartão.",
  errorNumberBrand: "Não reconhecemos essa bandeira. Confira o número.",
  errorExpiry: "Confira a validade. Use MM/AA.",
  errorExpiryPast: "Esta validade já passou. Confira o mês e o ano.",
  errorCvc: (digitos: number) =>
    `O código de segurança tem ${digitos} números.`,
  errorHolder: "Escreva o nome como está impresso no cartão.",
  errorTaxId: "Confira o CPF do titular do cartão.",

  /*
   * OS ESTADOS DO PAGAMENTO. Cada um responde "o que está acontecendo" e "o
   * que eu faço agora" — sem os dois, uma tela que fica dois segundos parada
   * vira um toque duplo no botão de pagar.
   */
  statusPreparing: "Preparando o pagamento com segurança.",
  statusEncrypting: "Embaralhando os dados do cartão.",
  status3ds: "O banco do seu cartão está confirmando que é você.",
  status3dsHint: "Não feche esta página. Isso leva alguns segundos.",
  statusCharging: "Confirmando o pagamento com o banco.",
  statusApproved: "Pagamento aprovado.",

  /*
   * AS FALHAS QUE NÃO SÃO RECUSA DO BANCO. Elas precisam de frases próprias
   * porque a saída é outra: recusa manda trocar de cartão, e isto aqui manda
   * tentar de novo ou pagar de outro jeito — dizer "cartão recusado" quando o
   * que caiu foi a nossa conexão faz o cliente ligar para o banco à toa.
   */
  errorSdk: "Não foi possível abrir o pagamento seguro.",
  errorSdkHint:
    "Confira sua conexão e tente de novo, ou escolha outra forma de pagamento.",
  errorEncrypt: "Não foi possível preparar o cartão neste aparelho.",
  errorEncryptHint: "Tente de novo ou escolha outra forma de pagamento.",
  error3ds: "O banco não confirmou que é você.",
  error3dsHint: "Tente de novo, use outro cartão ou escolha outra forma.",
  error3dsRejected: "O banco do seu cartão não autorizou esta compra.",
  error3dsRejectedHint: "Use outro cartão ou escolha outra forma de pagamento.",
} as const;
