/**
 * A SENHA DA CONTA DO CLIENTE DA LOJA — as regras BARATAS, num lugar so
 * (onda R1 da Loja App v5, 02/10/2026, achado X7).
 *
 * A DECISAO DO DONO, que este arquivo nao pode contrariar: senha FACIL, de 5 a
 * 128 caracteres, sem exigir maiuscula, numero nem simbolo. O cliente de
 * restaurante desiste do cadastro diante de uma regra de composicao; a pessoa
 * que pede pizza no domingo nao vai inventar "Xk9$...". O que a regra facil nao
 * pode deixar passar e a senha que QUALQUER UM adivinha na primeira tentativa:
 *
 *   - o mesmo caractere repetido ("aaaaa", "11111");
 *   - uma sequencia simples, subindo ou descendo ("12345", "54321",
 *     "1234567890", "abcde", "edcba");
 *   - o proprio telefone da conta, inteiro ou os ultimos 5 a 11 digitos (o
 *     telefone e o LOGIN — usar ele como senha e nao ter senha);
 *   - as senhas mais usadas (a lista curta abaixo; o servidor confere a longa,
 *     com ~1000 entradas, que nao cabe no pacote da loja).
 *
 * POR QUE AQUI, EM `@restaurant-os/contracts`. A regra e da API (ela recusa
 * com `PASSWORD_TOO_COMMON`), mas a loja precisa avisar ANTES do envio, no
 * campo, sem ida a rede — e as duas pontas so dizem a mesma coisa se partirem
 * do mesmo texto. Este modulo nao tem dependencia nenhuma (nem Node, nem DOM):
 * a loja o espelha byte a byte e o teste de cada lado prende os mesmos casos.
 *
 * O QUE ELE NAO FAZ: nao mede "forca" nem pontua senha. Ele so diz SIM/NAO
 * para as quatro familias acima, com o motivo, para a frase da tela ser
 * especifica e gentil em vez de "senha invalida".
 */

/** O piso e o teto, contados em caracteres (code points), nunca em bytes. */
export const CUSTOMER_PASSWORD_MIN_CHARACTERS = 5;
export const CUSTOMER_PASSWORD_MAX_CHARACTERS = 128;

/** O codigo de erro que a API devolve (400) e que a loja reconhece. */
export const CUSTOMER_PASSWORD_TOO_COMMON = "PASSWORD_TOO_COMMON" as const;

/** Por que a senha foi recusada — lista FECHADA, para a frase certa na tela. */
export type CustomerPasswordWeakness =
  "REPEATED_CHARACTER" | "SEQUENCE" | "PHONE" | "COMMON";

/**
 * A frase de cada motivo, em portugues do Brasil, gentil e com a saida.
 * A API devolve a mesma frase no `message`; a loja pode usar estas sem esperar
 * o servidor.
 */
export const CUSTOMER_PASSWORD_WEAKNESS_MESSAGE: Readonly<
  Record<CustomerPasswordWeakness, string>
> = Object.freeze({
  REPEATED_CHARACTER:
    "Uma senha com o mesmo caractere repetido é fácil de adivinhar. Escolha outra — pode ser uma frase curta que só você conhece.",
  SEQUENCE:
    "Sequências como 12345 ou abcde são fáceis de adivinhar. Escolha outra — pode ser uma frase curta que só você conhece.",
  PHONE:
    "Não use o número do seu telefone como senha: ele é o seu login. Escolha outra.",
  COMMON:
    "Essa senha está entre as mais usadas e é fácil de adivinhar. Escolha outra — pode ser uma frase curta que só você conhece.",
});

/**
 * AS MAIS USADAS, versao CURTA (para caber no pacote da loja). Todas ja na
 * forma comparavel (`customerPasswordComparable`). A API confere esta e a
 * lista longa; a loja confere so esta — o servidor continua sendo quem decide.
 */
export const CUSTOMER_PASSWORD_TOP_COMMON: readonly string[] = Object.freeze([
  "senha",
  "senha1",
  "senha12",
  "senha123",
  "senha1234",
  "mudar123",
  "123mudar",
  "102030",
  "10203040",
  "1020304050",
  "123123",
  "112233",
  "121212",
  "123321",
  "654321",
  "147258",
  "147258369",
  "159753",
  "789456",
  "qwerty",
  "qwert",
  "qwertyuiop",
  "asdfg",
  "asdfgh",
  "zxcvb",
  "zxcvbnm",
  "1q2w3e",
  "1q2w3e4r",
  "qwe123",
  "abc123",
  "password",
  "iloveyou",
  "teamo",
  "euteamo",
  "brasil",
  "flamengo",
  "corinthians",
  "palmeiras",
  "jesus",
  "admin",
]);

/**
 * A forma em que duas senhas "iguais para quem adivinha" ficam iguais:
 * Unicode NFKC, minusculas e sem espaco, ponto, hifen e sublinhado. "Te Amo",
 * "te-amo" e "TEAMO" sao a mesma tentativa de quem chuta.
 *
 * So para COMPARAR. A senha guardada (o hash) e sempre a digitada, inteira.
 */
export function customerPasswordComparable(password: string): string {
  return password
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s._-]+/gu, "");
}

/** Digitos do telefone (E.164 ou como foi digitado), sem nada mais. */
function onlyDigits(value: string | null | undefined): string {
  return (value ?? "").replace(/\D+/g, "");
}

/** "aaaaa", "11111", "😀😀😀😀😀": um so caractere, repetido. */
function isRepeatedCharacter(comparable: string): boolean {
  const characters = Array.from(comparable);
  return (
    characters.length >= 2 &&
    characters.every((character) => character === characters[0])
  );
}

/**
 * Uma corrida de passo 1, subindo ou descendo, so de digitos ou so de letras
 * de a a z. Nos DIGITOS a corrida da a volta ("1234567890", "0987654321"),
 * porque e assim que o teclado as escreve; nas letras nao.
 */
function isSimpleSequence(comparable: string): boolean {
  const characters = Array.from(comparable);
  if (characters.length < 3) return false;
  if (/^\d+$/.test(comparable)) {
    const digits = characters.map(Number);
    const steps = digits.slice(1).map((digit, index) => {
      return (digit - digits[index] + 10) % 10;
    });
    return (
      steps.every((step) => step === 1) || steps.every((step) => step === 9)
    );
  }
  if (/^[a-z]+$/.test(comparable)) {
    const codes = characters.map((character) => character.charCodeAt(0));
    const steps = codes.slice(1).map((code, index) => code - codes[index]);
    return (
      steps.every((step) => step === 1) || steps.every((step) => step === -1)
    );
  }
  return false;
}

/**
 * O telefone da conta como senha: os digitos da senha (ignorando espaco,
 * parenteses, ponto, hifen e "+") sao o telefone inteiro OU o final dele, de 5
 * digitos para cima — "98765-4321", "11987654321", "+55 11 98765-4321".
 */
function isPhone(password: string, phone: string | null | undefined): boolean {
  const phoneDigits = onlyDigits(phone);
  if (phoneDigits.length < 5) return false;
  const typed = password.normalize("NFKC").replace(/[\s().+-]+/gu, "");
  if (!/^\d{5,15}$/.test(typed)) return false;
  return phoneDigits.endsWith(typed);
}

/**
 * As regras BARATAS: repetido, sequencia, telefone e a lista curta. Devolve o
 * motivo da recusa, ou `null` quando a senha passa nestas quatro (o servidor
 * ainda confere a lista longa).
 *
 * O tamanho (5 a 128) NAO e conferido aqui: ele ja tem mensagem propria na
 * fronteira, e misturar os dois faria "abc" ler "senha comum".
 */
export function customerPasswordCheapWeakness(
  password: string,
  phone?: string | null,
): CustomerPasswordWeakness | null {
  if (typeof password !== "string" || password.length === 0) return null;
  const comparable = customerPasswordComparable(password);
  if (isPhone(password, phone)) return "PHONE";
  if (isRepeatedCharacter(comparable)) return "REPEATED_CHARACTER";
  if (isSimpleSequence(comparable)) return "SEQUENCE";
  if (CUSTOMER_PASSWORD_TOP_COMMON.includes(comparable)) return "COMMON";
  return null;
}
