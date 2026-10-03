import {
  CUSTOMER_PASSWORD_MAX_CHARACTERS,
  CUSTOMER_PASSWORD_MIN_CHARACTERS,
  CUSTOMER_PASSWORD_TOO_COMMON,
  CUSTOMER_PASSWORD_TOP_COMMON,
  CUSTOMER_PASSWORD_WEAKNESS_MESSAGE,
  customerPasswordCheapWeakness,
  customerPasswordComparable,
} from "./customer-password.js";

/*
 * Os casos que a loja espelha. Mudar um resultado aqui e mudar a regra que o
 * cliente le no campo de senha: a loja tem a copia destes mesmos casos.
 */

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

assert(CUSTOMER_PASSWORD_MIN_CHARACTERS === 5, "o piso do dono e 5");
assert(CUSTOMER_PASSWORD_MAX_CHARACTERS === 128, "o teto e 128");
assert(CUSTOMER_PASSWORD_TOO_COMMON === "PASSWORD_TOO_COMMON", "codigo fixo");

const phone = "+5511987654321";

const refused: Array<[string, string]> = [
  ["aaaaa", "REPEATED_CHARACTER"],
  ["11111", "REPEATED_CHARACTER"],
  ["AAAAAA", "REPEATED_CHARACTER"],
  ["a a a a a", "REPEATED_CHARACTER"],
  ["12345", "SEQUENCE"],
  ["123456", "SEQUENCE"],
  ["1234567890", "SEQUENCE"],
  ["0987654321", "SEQUENCE"],
  ["65432", "SEQUENCE"],
  // O final do telefone vence a sequencia: o motivo mais util primeiro.
  ["54321", "PHONE"],
  ["67890", "SEQUENCE"],
  ["abcde", "SEQUENCE"],
  ["ABCDEF", "SEQUENCE"],
  ["edcba", "SEQUENCE"],
  ["11987654321", "PHONE"],
  ["5511987654321", "PHONE"],
  ["+55 11 98765-4321", "PHONE"],
  ["(11) 98765-4321", "PHONE"],
  ["987654321", "PHONE"],
  ["senha", "COMMON"],
  ["Senha123", "COMMON"],
  ["102030", "COMMON"],
  ["qwerty", "COMMON"],
  ["iloveyou", "COMMON"],
  ["Te Amo", "COMMON"],
  ["eu-te-amo", "COMMON"],
  ["Flamengo", "COMMON"],
];

for (const [password, expected] of refused) {
  const weakness = customerPasswordCheapWeakness(password, phone);
  assert(
    weakness === expected,
    `${JSON.stringify(password)} devia ser ${expected}, foi ${String(weakness)}`,
  );
}

const accepted = [
  "gato azul",
  "pizza de domingo",
  "minhacasa7",
  "batata frita 2",
  "12a45",
  "13579-x",
  "senha do jorge",
  // Os ultimos 4 digitos do telefone NAO sao o telefone (abaixo do piso de 5).
  "4321x",
  // Digitos que nao sao o FINAL do telefone passam nesta regra.
  "98712",
];
for (const password of accepted) {
  const weakness = customerPasswordCheapWeakness(password, phone);
  assert(
    weakness === null,
    `${JSON.stringify(password)} devia passar, foi ${String(weakness)}`,
  );
}

// Sem telefone (o cadastro ainda nao normalizou) a regra do telefone fica muda.
assert(
  customerPasswordCheapWeakness("11987654321") === null,
  "sem telefone nao ha comparacao de telefone",
);

// A forma comparavel e a mesma para todas as grafias de "te amo".
assert(customerPasswordComparable("Te_Amo") === "teamo", "comparavel");

// A lista curta ja esta na forma comparavel e respeita o piso.
for (const entry of CUSTOMER_PASSWORD_TOP_COMMON) {
  assert(
    customerPasswordComparable(entry) === entry,
    `${entry} fora da forma comparavel`,
  );
  assert(
    Array.from(entry).length >= CUSTOMER_PASSWORD_MIN_CHARACTERS,
    `${entry} abaixo do piso: nunca chegaria a ser conferida`,
  );
}
assert(
  new Set(CUSTOMER_PASSWORD_TOP_COMMON).size ===
    CUSTOMER_PASSWORD_TOP_COMMON.length,
  "lista curta sem repeticao",
);

// Toda frase existe e nao e vazia.
for (const message of Object.values(CUSTOMER_PASSWORD_WEAKNESS_MESSAGE)) {
  assert(message.length > 20, "frase vazia");
}

console.log("customer-password: ok");
