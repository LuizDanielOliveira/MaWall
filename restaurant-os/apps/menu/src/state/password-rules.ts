/**
 * A SENHA FACIL DEMAIS, CONFERIDA ANTES DA REDE (achado X7, 02/10/2026).
 *
 * Em 01/10/2026 o dono pediu senha "facil": 5 a 128 caracteres, sem exigir
 * maiuscula, numero ou simbolo — e isso continua valendo. O que a analise de
 * 01/10 achou foi o outro lado da regra: `12345`, `aaaaa` e o proprio
 * telefone passavam, e uma conta invadida expoe enderecos e pontos. A API
 * passou a recusar essas senhas (e uma lista das mais usadas) com
 * `PASSWORD_TOO_COMMON`.
 *
 * ESTE MODULO E O ESPELHO BARATO DAQUELA REGRA, nao a regra. Ele so pega o que
 * da para decidir sem lista e sem rede — todos os caracteres iguais, uma
 * sequencia direta (12345, 54321, abcde) e a senha que e o telefone digitado —
 * para a pessoa ler a frase ANTES de resolver o CAPTCHA e esperar a volta. A
 * lista de senhas comuns mora so no servidor (baixa-la seria peso na loja e
 * entregar a lista a quem quer adivinhar); quando ela recusa, a tela mostra a
 * frase que o servidor escreveu.
 *
 * SO NO CADASTRO E NA SENHA NOVA. No "Entrar" nada disto roda: quem ja tem uma
 * senha fraca precisa continuar conseguindo entrar para troca-la.
 *
 * A FRASE cobre os tres casos de uma vez e nao culpa: diz o que fazer. A API
 * (pacote de contratos compartilhado, `CUSTOMER_PASSWORD_WEAKNESS_MESSAGE` —
 * a loja nao depende dele, e o nome do pacote aqui faria o vigia de deploy
 * D11 achar que depende) responde
 * com a frase do MOTIVO dela, e a tela mostra essa frase como veio. As duas
 * nao se contradizem: no cadastro e na senha nova este espelho roda ANTES do
 * envio, entao os tres casos baratos param aqui; o servidor so recusa o que o
 * espelho nao pega (a lista de senhas comuns, o final do telefone).
 */
export const PASSWORD_TOO_COMMON_MESSAGE =
  'Essa senha é fácil de adivinhar. Evite sequências como 12345, caracteres repetidos e o seu telefone.';

/** O codigo que a API manda (com ou sem o prefixo do modulo de conta). */
export function isPasswordTooCommonCode(code: string | null | undefined): boolean {
  return typeof code === 'string' && /(?:^|_)PASSWORD_TOO_COMMON$/.test(code);
}

/**
 * As corridas da regra 2, prontas: os digitos dao a volta (9 → 0) e por isso
 * se repetem ate cobrir o teto de 128 caracteres; as letras (a-z) nao dao.
 * `includes` numa corrida pronta responde a mesma pergunta de "cada caractere
 * segue o anterior", com uma fracao dos bytes (integracao R1/R2: o teto do JS
 * da loja nao sobe, entao o espelho da regra tem de caber nele).
 */
const RUNS = ['0123456789'.repeat(14), '9876543210'.repeat(14), 'abcdefghijklmnopqrstuvwxyz', 'zyxwvutsrqponmlkjihgfedcba'];

/**
 * `true` quando a senha cai num dos tres casos baratos. `phone` e o celular
 * que a pessoa digitou na mesma tela (com ou sem mascara); vazio = nao confere.
 */
export function passwordTooCommon(password: string, phone = ''): boolean {
  const text = password.normalize('NFC').toLowerCase();
  const national = phone.replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
  return text !== '' && (
    // 1. Todos iguais: "aaaaa", "11111", cinco espacos, cinco emojis iguais
    //    (com `u`, um emoji e UM caractere, como no Array.from).
    /^(.)\1*$/su.test(text)
    // 2. Sequencia direta, inteira, subindo ou descendo: "12345", "67890",
    //    "54321", "abcdef". Uma sequencia DENTRO de outra senha ("casa12345")
    //    nao e este caso: e a lista do servidor que decide.
    || RUNS.some((run) => run.includes(text))
    // 3. O proprio telefone: so digitos (e a mascara do telefone), igual ao
    //    numero com DDD, sem DDD ou com o 55 na frente.
    || national.length >= 10 && /^[\d\s().+-]+$/.test(password) && [national, `55${national}`, national.slice(2)].includes(password.replace(/\D/g, ''))
  );
}
