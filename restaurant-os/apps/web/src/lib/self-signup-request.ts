/**
 * O PEDIDO DE CONTA NOVA, DO LADO DE QUEM AINDA NAO TEM CONTA.
 *
 * O servidor sabe criar conta sozinho desde hoje: `POST /public/v1/signup`
 * (`services/api/src/onboarding/self-signup.controller.ts`) registra a
 * tentativa, provisiona por handoff idempotente e manda o convite de ativacao
 * para o proprio e-mail. O que faltava era a PORTA — nao existia uma unica
 * tela de cadastro em `apps/web`, entao a unica forma de virar cliente era
 * pedir a alguem com acesso de super-admin.
 *
 * OS DOIS CAMINHOS NAO SAO O MESMO, e a diferenca importa para nao inventar
 * campo:
 *
 *  - SUPER-ADMIN (`POST /platform/tenants`, console `/platform`): quem
 *    provisiona ja e de dentro, escolhe nome da filial, e recebe o LINK de
 *    ativacao na propria resposta para entregar ao cliente.
 *  - AUTOATENDIMENTO (esta tela): quem pede esta do lado de fora. A resposta
 *    e um recibo 202 e NADA de segredo — o convite vai por e-mail, porque o
 *    e-mail e justamente o que precisa ser provado. Plano, cargos, filial e
 *    prazo de teste NAO vem do formulario: aceita-los aqui viraria vetor de
 *    escalada (teste de dez anos, cargo de dono arbitrario). Ver o cabecalho
 *    de `SelfSignupRequestDto`.
 *
 * Tres campos, e so tres, porque e o que o DTO pede.
 */

/** Limites copiados de `SelfSignupRequestDto` — mudou la, muda aqui. */
export const SIGNUP_NAME_MIN = 2;
export const SIGNUP_NAME_MAX = 80;
export const SIGNUP_EMAIL_MAX = 254;

export const SIGNUP_REQUEST_STORAGE_KEY = "mawall.signup.client-request";

export type SelfSignupForm = {
  restaurantName: string;
  ownerName: string;
  email: string;
};

export type SelfSignupFieldError =
  | "restaurantName"
  | "ownerName"
  | "email";

export type SelfSignupRequestRecord = {
  clientRequestId: string;
  fingerprint: string;
};

export type SelfSignupStorage = Pick<
  Storage,
  "getItem" | "setItem" | "removeItem"
>;

/**
 * A MESMA validacao do servidor, adiantada — nunca no lugar dela.
 *
 * O `ValidationPipe` global continua sendo a autoridade; isto existe para que
 * um nome de duas letras vire um aviso ao lado do campo em vez de um 400 cru
 * depois de uma ida a rede. O e-mail usa a checagem mais frouxa que ainda pega
 * o erro de digitacao real (falta de `@`, falta de dominio, espaco no meio):
 * uma expressao "completa" de RFC recusaria enderecos validos e mandaria
 * embora um cliente de verdade.
 */
export function selfSignupFieldErrors(
  form: SelfSignupForm,
): SelfSignupFieldError[] {
  const errors: SelfSignupFieldError[] = [];
  const restaurantName = form.restaurantName.trim();
  const ownerName = form.ownerName.trim();
  const email = form.email.trim();

  if (
    restaurantName.length < SIGNUP_NAME_MIN ||
    restaurantName.length > SIGNUP_NAME_MAX
  ) {
    errors.push("restaurantName");
  }
  if (ownerName.length < SIGNUP_NAME_MIN || ownerName.length > SIGNUP_NAME_MAX) {
    errors.push("ownerName");
  }
  if (
    email.length > SIGNUP_EMAIL_MAX ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  ) {
    errors.push("email");
  }
  return errors;
}

/**
 * Identidade do conteudo, normalizada COMO O SERVIDOR NORMALIZA antes de
 * calcular o `operationFingerprint` (`trim`, e-mail em minusculas). Se as duas
 * normalizacoes divergirem, uma retentativa identica aos olhos de quem digitou
 * viraria chave nova aqui — e conta duplicada la.
 */
export function selfSignupFingerprint(form: SelfSignupForm): string {
  return JSON.stringify([
    "self-signup-v1",
    form.restaurantName.trim(),
    form.ownerName.trim(),
    form.email.trim().toLowerCase(),
  ]);
}

/** `clientRequestId` tem de caber em 8..64 caracteres (`@MinLength`/`@MaxLength`). */
function randomRequestId(): string {
  const uuid =
    typeof globalThis.crypto?.randomUUID === "function"
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  return `signup-${uuid}`.slice(0, 64);
}

function readRecord(
  storage: SelfSignupStorage | null | undefined,
): SelfSignupRequestRecord | null {
  if (!storage) return null;
  let raw: string | null;
  try {
    raw = storage.getItem(SIGNUP_REQUEST_STORAGE_KEY);
  } catch {
    // Modo privado / storage bloqueado: sem persistencia, sem quebrar a tela.
    return null;
  }
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed === "object" &&
      typeof (parsed as SelfSignupRequestRecord).clientRequestId === "string" &&
      typeof (parsed as SelfSignupRequestRecord).fingerprint === "string" &&
      (parsed as SelfSignupRequestRecord).clientRequestId.length >= 8
    ) {
      return parsed as SelfSignupRequestRecord;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * A chave desta tentativa: a MESMA quando o formulario nao mudou (duplo toque
 * e replay, converge para um tenant so), uma NOVA quando mudou.
 *
 * A segunda metade nao e detalhe: `claimAttempt` responde 409
 * `SIGNUP_IDEMPOTENCY_KEY_REUSED` se a mesma chave voltar com payload
 * diferente. Quem corrigiu o e-mail digitado errado esta fazendo outra
 * tentativa, e ela merece chave nova — senao a correcao vira erro.
 */
export function resolveSelfSignupRequestKey(
  storage: SelfSignupStorage | null | undefined,
  form: SelfSignupForm,
): SelfSignupRequestRecord {
  const fingerprint = selfSignupFingerprint(form);
  const stored = readRecord(storage);
  if (stored && stored.fingerprint === fingerprint) return stored;

  const record: SelfSignupRequestRecord = {
    clientRequestId: randomRequestId(),
    fingerprint,
  };
  try {
    storage?.setItem(SIGNUP_REQUEST_STORAGE_KEY, JSON.stringify(record));
  } catch {
    // Idem: sem persistencia a chave ainda vale para esta tentativa.
  }
  return record;
}

export function clearSelfSignupRequestKey(
  storage: SelfSignupStorage | null | undefined,
): void {
  try {
    storage?.removeItem(SIGNUP_REQUEST_STORAGE_KEY);
  } catch {
    // Nada a fazer: a proxima chave nasce por divergencia de impressao digital.
  }
}

/**
 * O DESFECHO EM PORTUGUES, INCLUSIVE O DESFECHO "ESTA PORTA ESTA FECHADA".
 *
 * `SELF_SIGNUP_ENABLED` nasce `false` e o `env.schema` recusa liga-lo em
 * producao, entao o 404 do `SelfSignupGuard` e o estado NORMAL de hoje, nao
 * uma falha. Uma tela que traduzisse esse 404 por "pagina nao encontrada"
 * mentiria duas vezes: a pagina existe, e o cadastro e que ainda nao abriu.
 *
 * O 429 do teto de 5 por 10 minutos por IP tambem merece frase propria: quem
 * bate nele e, quase sempre, uma pessoa real corrigindo o proprio formulario
 * pela sexta vez.
 */
export function selfSignupErrorKey(error: unknown): string {
  const failure = error as { status?: unknown; payload?: unknown } | null;
  const status = typeof failure?.status === "number" ? failure.status : null;
  const payload = failure?.payload;
  const code =
    payload !== null && typeof payload === "object" && "code" in payload
      ? String((payload as { code: unknown }).code)
      : null;

  if (status === 404) return "signup.errors.closed";
  if (status === 429) return "signup.errors.tooMany";
  if (code === "SIGNUP_IDEMPOTENCY_KEY_REUSED") {
    return "signup.errors.keyReused";
  }
  if (code === "SIGNUP_RACE_DETECTED") return "signup.errors.race";
  if (status === 400) return "signup.errors.invalid";
  return "signup.errors.unexpected";
}
