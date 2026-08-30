/**
 * Parte "signup" do catalogo pt-BR — o funil publico de cadastro (`/signup`).
 *
 * POR QUE E UMA PARTE LAZY, E NAO NUCLEO. O chunk do catalogo base disputa o
 * mesmo teto que o gate de bundle impoe a qualquer rota lazy (70 KiB gzip), e
 * ele ja mora a poucos KiB dali — foi exatamente por isso que `settings` saiu
 * do nucleo em 26/08/2026. Medido: estas chaves custam ~1,6 KiB gzip somados
 * os dois idiomas, cobrados de TODO MUNDO no boot, inclusive de quem ja e
 * cliente e nunca mais vera uma tela de cadastro. Atras da fronteira lazy da
 * propria rota elas custam so a quem abre `/signup`, e chegam JUNTO com o
 * chunk da tela (`withLocalePart`), entao ninguem renderiza chave crua.
 *
 * O TEXTO DO FUNIL FECHADO E O MAIS IMPORTANTE DAQUI. `SELF_SIGNUP_ENABLED`
 * nasce falso e o `env.schema` recusa liga-lo em producao, entao o 404 do
 * `SelfSignupGuard` e o estado NORMAL de hoje — nao uma falha. Traduzi-lo por
 * "pagina nao encontrada" mentiria duas vezes: a pagina existe, o cadastro e
 * que ainda nao abriu.
 */
const ptBRSignup = {
  signup: {
    title: "Criar conta do seu restaurante",
    subtitle:
      "Três informações e pronto. O convite de ativação chega no seu e-mail; o plano e o período de teste já vêm configurados.",
    restaurantLabel: "Nome do restaurante",
    restaurantPlaceholder: "Cantina da Esquina",
    ownerLabel: "Seu nome",
    ownerPlaceholder: "Maria Oliveira",
    emailLabel: "Seu e-mail",
    emailPlaceholder: "voce@seurestaurante.com.br",
    emailHint: "É para cá que vai o convite de ativação.",
    emailInvalid: "Informe um e-mail válido — é por ele que o convite chega.",
    nameHint: "Use de 2 a 80 caracteres.",
    submit: "Criar minha conta",
    submitting: "Enviando…",
    legal:
      "Não pedimos cartão agora. A conta começa em período de teste e você decide depois.",
    haveAccount: "Já tem conta?",
    goToLogin: "Entrar",
    sentTitle: "Pedido recebido",
    sentBody:
      "Se os dados estiverem corretos, o convite de ativação chega em {{email}} em alguns minutos.",
    sentNote:
      "A conta só fica utilizável depois que você abrir o convite e definir sua senha. Não achou o e-mail? Confira a caixa de spam.",
    errors: {
      closed:
        "O cadastro por conta própria ainda não abriu. Fale com a gente para criar sua conta — a página continua aqui para quando abrir.",
      tooMany:
        "Muitas tentativas seguidas deste mesmo lugar. Espere alguns minutos e tente de novo.",
      keyReused:
        "Estes dados mudaram no meio do envio. Confira o formulário e envie de novo.",
      race: "Houve um pedido simultâneo para estes dados. Tente de novo em instantes.",
      invalid: "Confira os campos: algum dado não foi aceito.",
      unexpected:
        "Não foi possível enviar agora. Tente de novo em instantes — nada foi criado.",
    },
  },
};

export default ptBRSignup;
export type SignupResource = typeof ptBRSignup;
