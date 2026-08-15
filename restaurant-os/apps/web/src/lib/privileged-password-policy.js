/**
 * O QUE O SERVIDOR VAI EXIGIR — DITO ANTES DO SUBMIT.
 *
 * O incidente: o dono do tenant novo abriu o link de convite, leu "Use pelo
 * menos 8 caracteres", digitou 8 caracteres e levou 400 duas vezes seguidas. A
 * tela prometia uma política e o servidor aplicava outra —
 * `identity-action.service.ts` exige `zxcvbn >= 3` para cargo privilegiado
 * (dono/admin/gerente) e ainda penaliza o e-mail e o nome da própria conta.
 *
 * A REGRA DESTE ARQUIVO: **nunca prometer aprovação**. O juiz continua sendo o
 * servidor, que conhece o e-mail e o nome do usuário — esta tela não conhece.
 * Então aqui não existe "senha aprovada": existe "o que o servidor exige",
 * "o que dá para verificar daqui" e, explicitamente, "o que só o servidor
 * consegue verificar". Um medidor que dissesse "forte" e depois tomasse 400
 * seria a mesma mentira do texto antigo, com mais pixels.
 *
 * Por isso a separação entre `REQUIRED` e `GUIDE`:
 *  - `REQUIRED` é regra dura do servidor (8..128) e PODE bloquear o submit;
 *  - `GUIDE` é o caminho conhecido para passar no estimador. Ele NUNCA bloqueia
 *    o envio: uma senha aleatória de 10 caracteres pode marcar 4 no zxcvbn e
 *    reprovar nesta heurística, e barrar o operador por causa disso seria
 *    inventar uma política mais dura que a real.
 *
 * Os números (4 palavras, 14 caracteres) são os MESMOS que o servidor cita na
 * mensagem de recusa — `services/api/src/auth/password-policy.ts`. O contrato
 * em `privileged-password-policy.test.mjs` falha se os dois lados divergirem.
 */

/** Regra dura, espelhada de `identity-action.service.ts`. */
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

/** Caminho conhecido para passar no estimador de adivinhação do servidor. */
export const PRIVILEGED_MIN_WORDS = 4;
export const PRIVILEGED_COMFORT_LENGTH = 14;

/** Código que o servidor devolve no corpo do 400 da conta privilegiada. */
export const PRIVILEGED_REJECTION_CODE = "PRIVILEGED_PASSWORD_WEAK";

/** Sequências que o estimador do servidor também considera baratas. */
const STRAIGHT_RUNS = [
  "abcdefghijklmnopqrstuvwxyz",
  "0123456789",
  "qwertyuiop",
  "asdfghjkl",
  "zxcvbnm",
];

/**
 * Fragmentos que só acusam quando dominam a senha. `admin123` é o fragmento
 * inteiro; uma frase de 25 caracteres que por acaso contém "senha" não é
 * adivinhável por isso — e marcá-la de vermelha seria assustar sem motivo.
 */
const COMMON_FRAGMENTS = [
  "password",
  "senha",
  "admin",
  "qwerty",
  "123456",
  "iloveyou",
  "restaurante",
  "master",
  "abc123",
  "letmein",
];

function hasStraightRun(lower) {
  for (const run of STRAIGHT_RUNS) {
    for (let start = 0; start + 4 <= run.length; start += 1) {
      const forward = run.slice(start, start + 4);
      const backward = [...forward].reverse().join("");
      if (lower.includes(forward) || lower.includes(backward)) return true;
    }
  }
  return false;
}

/** Palavras de verdade: separadas por qualquer coisa que não seja letra/número. */
export function countWords(password) {
  return password
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length >= 2).length;
}

export function countCharacterClasses(password) {
  let classes = 0;
  if (/[a-z]/.test(password)) classes += 1;
  if (/[A-Z]/.test(password)) classes += 1;
  if (/[0-9]/.test(password)) classes += 1;
  if (/[^A-Za-z0-9]/.test(password)) classes += 1;
  return classes;
}

/**
 * Só devolve `true` quando dá para afirmar. Na dúvida a resposta é `false` e
 * quem decide é o servidor — errar para o lado de "não sei" mantém a tela
 * honesta.
 */
export function isGuessablePattern(password) {
  if (password.length === 0) return false;
  const lower = password.toLowerCase();
  if (/^\d+$/.test(password)) return true;
  if (/(.)\1{2,}/.test(lower)) return true;
  if (hasStraightRun(lower)) return true;
  return COMMON_FRAGMENTS.some(
    (fragment) =>
      lower.includes(fragment) && fragment.length * 2 >= password.length,
  );
}

/** Passos do medidor. Três, e o terceiro NÃO significa "aprovada". */
export const STRENGTH_STEPS = 3;

function filledStepsFor(level) {
  if (level === "risky") return 1;
  if (level === "uncertain") return 2;
  if (level === "likelyStrong" || level === "ok") return STRENGTH_STEPS;
  return 0;
}

/**
 * @param {string} password
 * @param {{ privileged?: boolean }} [options]
 */
export function evaluatePassword(password, options = {}) {
  const privileged = Boolean(options.privileged);
  const length = password.length;
  const withinLength =
    length >= PASSWORD_MIN_LENGTH && length <= PASSWORD_MAX_LENGTH;
  const phraseShaped =
    countWords(password) >= PRIVILEGED_MIN_WORDS ||
    (length >= PRIVILEGED_COMFORT_LENGTH &&
      countCharacterClasses(password) >= 2);
  const patterned = isGuessablePattern(password);

  const checks = [
    { id: "length", kind: "REQUIRED", status: withinLength ? "MET" : "UNMET" },
  ];

  if (privileged) {
    checks.push({
      id: "phrase",
      kind: "GUIDE",
      status: length > 0 && phraseShaped ? "MET" : "UNMET",
    });
    checks.push({
      id: "noPattern",
      kind: "GUIDE",
      status: length > 0 && !patterned ? "MET" : "UNMET",
    });
    // Esta tela recebe um token opaco: não sabe o e-mail nem o nome da conta,
    // e o servidor penaliza os dois. Fingir um "ok" aqui seria a mentira que
    // este arquivo existe para não repetir.
    checks.push({ id: "noIdentity", kind: "GUIDE", status: "UNVERIFIABLE" });
  }

  const level = (() => {
    if (length === 0) return "empty";
    if (length < PASSWORD_MIN_LENGTH) return "short";
    if (length > PASSWORD_MAX_LENGTH) return "long";
    // Conta comum: 8..128 é TUDO o que o servidor cobra neste endpoint.
    if (!privileged) return "ok";
    const met = [phraseShaped, !patterned].filter(Boolean).length;
    if (met === 2) return "likelyStrong";
    if (met === 1) return "uncertain";
    return "risky";
  })();

  return {
    level,
    checks,
    /** Só a regra dura decide o submit. Guias avisam, nunca barram. */
    canSubmit: withinLength,
    filledSteps: filledStepsFor(level),
    totalSteps: STRENGTH_STEPS,
  };
}

/**
 * Lê o CÓDIGO do corpo do 400, nunca a frase da mensagem: um link de
 * recuperação de admin/gerente também é conta privilegiada, e é assim que a
 * tela descobre — sem chutar pelo texto, que muda de redação.
 */
export function isPrivilegedPasswordRejection(error) {
  const payload = error && typeof error === "object" ? error.payload : null;
  return Boolean(
    payload &&
      typeof payload === "object" &&
      payload.code === PRIVILEGED_REJECTION_CODE,
  );
}
