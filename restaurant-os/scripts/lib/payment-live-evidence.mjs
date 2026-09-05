/**
 * Payment evidence v2: live Pix/card money and controlled PSP certification.
 *
 * The expected release profile is supplied independently by the verifier.
 * Pix/card production captures and refunds are always required; Point is
 * conditional only on the reviewed manifest profile. Every case names its
 * actual environment and branch, so sandbox can never stand in for real money.
 *
 * The thirteen-case catalog includes two conditional Point cases. 3DS and
 * disputes require provider-state proofs; local validation binds their hashes
 * but does not authenticate remote evidence. The promotion collector must do
 * that separately. An empty problems list is NOT a GO or a signed receipt.
 *
 * Closed schemas, ID formats, chronological/amount/source references and
 * redaction rules are checked without network access or financial side effects.
 */

// v2 separates live money from deterministic provider certification and binds
// optional Point cases to an externally supplied, reviewed release profile.
export const PAYMENT_LIVE_EVIDENCE_SCHEMA_VERSION = 2;
export const PAYMENT_EVIDENCE_PROFILES = Object.freeze([
  "beta-online",
  "online-with-point",
]);

export function paymentEvidenceProfileFromManifest(manifest) {
  const flags = manifest?.betaProfile;
  if (
    flags?.PUBLIC_PIX_ONLINE !== "true" ||
    flags?.PUBLIC_CARD_ONLINE !== "true" ||
    !["true", "false"].includes(flags?.TERMINAL_PAYMENTS)
  ) {
    throw new Error("PAYMENT_EVIDENCE_RELEASE_PROFILE_INVALID");
  }
  return flags.TERMINAL_PAYMENTS === "true"
    ? "online-with-point"
    : "beta-online";
}

/** Tamanho maximo do arquivo: um pack real tem poucos KB; 512 KiB e teto de sanidade. */
export const PAYMENT_LIVE_EVIDENCE_MAX_BYTES = 512 * 1024;

export const PAYMENT_RAILS = Object.freeze(["pix", "card", "point"]);

export const RECEIPT_KINDS = Object.freeze([
  "provider-screenshot",
  "panel-screenshot",
  "storefront-screenshot",
  "terminal-photo",
  "api-response",
  "log-excerpt",
  "webhook-delivery",
  "bank-statement",
]);

/**
 * As cinco classes de `payment-attention.query.ts` (`ATTENTION_KINDS`).
 * `DISPUTE` cobre DISPUTED e CHARGED_BACK — a disputa aberta e o momento em
 * que ainda ha o que fazer. Espelho manual: se a lista de la mudar, esta
 * precisa mudar junto, e o pack antigo reprova ate o operador ler o porque.
 */
export const ATTENTION_KINDS = Object.freeze([
  "SETTLE_BLOCKED",
  "AMOUNT_UNVERIFIED",
  "REFUND_IN_FLIGHT",
  "REFUND_DEAD_LETTER",
  "DISPUTE",
]);

/**
 * Os tres alertas operacionais do dinheiro preso (`operational-alerts/alert.constants.ts`,
 * `payment-charges.service.ts`). O de disputa existe desde 02/09/2026 e ficou
 * fora desta lista ate 03/09 — o pack nao tinha como provar chargeback.
 */
export const PAYMENT_ALERT_TYPES = Object.freeze([
  "PAYMENT_CHARGE_STUCK",
  "PAYMENT_REFUND_DEAD_LETTER",
  "PAYMENT_CHARGE_DISPUTED",
]);

/** Categorias de recusa do classificador de `mercadopago-card.client.ts`. */
export const DECLINE_CATEGORIES = Object.freeze([
  "INSUFFICIENT_FUNDS",
  "CARD_DATA",
  "AUTHENTICATION",
  "ANTIFRAUD",
  "CALL_ISSUER",
  "GENERIC",
]);

/**
 * A MATRIZ OBRIGATORIA — a Fase D do Plano Unico, caso a caso.
 *
 * `requires` sao os campos que aquele caso PRECISA trazer alem dos comuns;
 * `forbids` os que nao podem existir (uma intencao cancelada na Point nao tem
 * pagamento); `sameChargeAs` amarra a cobranca a outro caso; `receiptKinds`
 * exige ao menos um comprovante daquele tipo (o webhook do Pix minimo precisa
 * da entrega registrada no painel do provedor, nao so de uma captura da loja).
 */
export const REQUIRED_CASES = Object.freeze([
  {
    id: "pix-minimo",
    rails: ["pix"],
    outcomes: ["settled"],
    requires: ["providerPaymentId"],
    receiptKinds: ["webhook-delivery"],
  },
  {
    id: "pix-replay",
    rails: ["pix"],
    outcomes: ["replayed-idempotent"],
    requires: ["providerPaymentId"],
    sameChargeAs: ["pix-minimo"],
    after: "pix-minimo",
  },
  {
    id: "pix-reconcile",
    rails: ["pix"],
    outcomes: ["reconciled"],
    requires: ["providerPaymentId"],
    sameChargeAs: ["pix-minimo"],
    after: "pix-replay",
  },
  {
    id: "pix-refund",
    rails: ["pix"],
    outcomes: ["refunded"],
    requires: [
      "providerPaymentId",
      "refundIntentId",
      "providerRefundId",
      "refundedCents",
    ],
    sameChargeAs: ["pix-minimo"],
    after: "pix-reconcile",
  },
  {
    id: "card-frictionless",
    rails: ["card"],
    outcomes: ["paid"],
    requires: ["providerPaymentId"],
  },
  {
    id: "card-challenge-3ds",
    rails: ["card"],
    outcomes: ["paid-after-challenge"],
    requires: ["providerPaymentId", "threeDSStatus", "providerProof"],
  },
  {
    id: "card-recusa",
    rails: ["card"],
    outcomes: ["declined"],
    requires: ["declineCategory"],
  },
  {
    id: "card-refund",
    rails: ["card"],
    outcomes: ["refunded"],
    requires: [
      "providerPaymentId",
      "refundIntentId",
      "providerRefundId",
      "refundedCents",
    ],
    sameChargeAs: ["card-frictionless"],
  },
  {
    id: "point-pagamento",
    rails: ["point"],
    outcomes: ["paid"],
    requires: ["providerPaymentId", "providerIntentId", "terminalPublicId"],
  },
  {
    id: "point-cancelamento",
    rails: ["point"],
    outcomes: ["cancelled"],
    requires: ["providerIntentId", "terminalPublicId"],
    forbids: ["providerPaymentId"],
  },
  {
    id: "reconcile-preso",
    rails: ["pix", "card", "point"],
    outcomes: ["stuck-resolved"],
    requires: ["providerPaymentId", "attentionKind", "alertType"],
    alertType: "PAYMENT_CHARGE_STUCK",
  },
  {
    id: "dlq-controlada",
    rails: ["pix", "card"],
    outcomes: ["dead-letter-redriven", "dead-letter-closed"],
    requires: ["refundIntentId", "alertType"],
    alertType: "PAYMENT_REFUND_DEAD_LETTER",
  },
  /*
   * A DISPUTA E A UNICA COISA QUE O CLIENTE FAZ SEM A LOJA. Os dois desfechos
   * do codigo (`chargeback-e-disputa.spec.ts`): a casa vence e a cobranca volta
   * a SETTLED com o alerta resolvido (`dispute-won`), ou vira chargeback com
   * estorno forcado no razao (`charged-back`). Aponta para uma cobranca de
   * cartao do ensaio controlado — NAO a usada em `card-refund`, porque uma cobranca
   * nao e devolvida e disputada ao mesmo tempo. Cartao apenas: e o trilho em
   * que o provedor abre mediacao; Pix contesta por outro caminho.
   */
  {
    id: "disputa-controlada",
    rails: ["card"],
    outcomes: ["dispute-won", "charged-back"],
    requires: [
      "providerPaymentId",
      "attentionKind",
      "alertType",
      "providerProof",
    ],
    sameChargeAs: ["card-challenge-3ds"],
    alertType: "PAYMENT_CHARGE_DISPUTED",
  },
]);

const CASE_BY_ID = new Map(REQUIRED_CASES.map((entry) => [entry.id, entry]));
const POINT_CASE_IDS = new Set(["point-pagamento", "point-cancelamento"]);
const CONTROLLED_CASE_IDS = new Set([
  "card-challenge-3ds",
  "card-recusa",
  "reconcile-preso",
  "dlq-controlada",
  "disputa-controlada",
]);
const PROVIDER_PROOF_KEYS = Object.freeze({
  required: ["source", "sha256", "observedStatus"],
  optional: [],
});

const SHA40 = /^[0-9a-f]{40}$/u;
const SHA256_HEX = /^[0-9a-f]{64}$/u;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
/**
 * Id numerico do Mercado Pago (`/v1/payments/{id}`, `/refunds/{id}`). O teto de
 * 12 digitos e deliberado: numero de cartao tem 13 a 19, e um campo que
 * aceitasse 16 digitos aceitaria um PAN com nome de id.
 */
const PROVIDER_NUMERIC_ID = /^[1-9][0-9]{5,11}$/u;
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/u;
const MAX_AMOUNT_CENTS = 100_000_000;
const MAX_NOTES_LENGTH = 600;
const MAX_LABEL_LENGTH = 120;

const TOP_LEVEL_KEYS = Object.freeze({
  required: [
    "schemaVersion",
    "releaseProfile",
    "candidateSha",
    "branchId",
    "environment",
    "executedAt",
    "cases",
  ],
  optional: ["tenantId", "accountPublicId", "notes"],
});

const CASE_KEYS = Object.freeze({
  required: [
    "id",
    "environment",
    "branchId",
    "rail",
    "outcome",
    "amountCents",
    "internalChargeId",
    "startedAt",
    "finishedAt",
    "receipts",
  ],
  optional: [
    "providerPaymentId",
    "providerIntentId",
    "providerRefundId",
    "refundIntentId",
    "refundedCents",
    "terminalPublicId",
    "publicOrderTicketId",
    "billId",
    "webhookRequestId",
    "attentionKind",
    "alertType",
    "declineCategory",
    "threeDSStatus",
    "providerProof",
    "notes",
  ],
});

const RECEIPT_KEYS = Object.freeze({
  required: ["kind", "sha256"],
  optional: ["label"],
});

/**
 * Chaves que NUNCA podem aparecer, em nenhum nivel. O schema fechado ja as
 * recusaria como desconhecidas; nomea-las torna a mensagem util ("isto e um
 * segredo") em vez de generica ("chave desconhecida").
 */
const FORBIDDEN_KEY_FRAGMENTS = Object.freeze([
  "token",
  "secret",
  "password",
  "senha",
  "authorization",
  "signature",
  "cvv",
  "cvc",
  "pan",
  "cardnumber",
  "card_number",
  "cpf",
  "email",
  "phone",
  "telefone",
  "holder",
  "publickey",
  "public_key",
]);

const SECRET_PATTERNS = Object.freeze([
  [/APP_USR-/iu, "credencial de producao do Mercado Pago (APP_USR-)"],
  [/\bTEST-[0-9a-f]{6,}/iu, "credencial de teste do Mercado Pago (TEST-)"],
  [/\bBearer\s+\S/iu, "cabecalho Authorization (Bearer)"],
  [/\bv1=[0-9a-f]{16,}/iu, "assinatura de webhook (x-signature v1=)"],
  [/\bts=\d{6,},/u, "assinatura de webhook (x-signature ts=)"],
  [/client_secret|access_token|refresh_token/iu, "nome de credencial OAuth"],
  [
    /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/u,
    "endereco de e-mail",
  ],
  [/\d{3}\.\d{3}\.\d{3}-\d{2}/u, "CPF formatado"],
]);

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function parseTimestamp(value) {
  if (typeof value !== "string" || !ISO_UTC.test(value)) return null;
  const epoch = Date.parse(value);
  if (!Number.isFinite(epoch)) return null;
  // Round-trip: `2026-02-30T...` passa no regex e o Date normaliza para marco.
  const normalized = new Date(epoch).toISOString();
  if (normalized.slice(0, 10) !== value.slice(0, 10)) return null;
  return epoch;
}

/** Digitos verificadores do CPF (modulo 11). Sequencias repetidas nao valem. */
export function looksLikeCpf(digits) {
  if (!/^\d{11}$/u.test(digits) || /^(\d)\1{10}$/u.test(digits)) return false;
  const check = (length) => {
    let sum = 0;
    for (let index = 0; index < length; index += 1) {
      sum += Number(digits[index]) * (length + 1 - index);
    }
    const rest = (sum * 10) % 11;
    return (rest === 10 ? 0 : rest) === Number(digits[length]);
  };
  return check(9) && check(10);
}

/** Luhn sobre 13..19 digitos: o formato de numero de cartao. */
export function looksLikeCardNumber(digits) {
  if (!/^\d{13,19}$/u.test(digits)) return false;
  let sum = 0;
  let double = false;
  for (let index = digits.length - 1; index >= 0; index -= 1) {
    let digit = Number(digits[index]);
    if (double) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    double = !double;
  }
  return sum % 10 === 0;
}

/**
 * O que uma string livre NAO pode conter. Devolve a descricao do achado ou
 * `null`. Roda sobre TODA string do documento, inclusive ids — um id com
 * formato certo nunca casa com nada daqui, entao nao ha falso positivo por
 * desenho: `providerPaymentId` tem no maximo 12 digitos e um PAN tem 13+.
 */
export function sensitiveContentProblem(text, { digitHeuristics = true } = {}) {
  for (const [pattern, description] of SECRET_PATTERNS) {
    if (pattern.test(text)) return description;
  }
  // As heuristicas de digitos (CPF por modulo 11, cartao por Luhn) so fazem
  // sentido em TEXTO LIVRE. Todo outro campo ja passou por um formato fechado
  // — UUID, id numerico de ate 12 digitos, SHA-256, ISO 8601 — e nesses um
  // digest com treze digitos seguidos ou um id de onze acertaria a heuristica
  // por acaso (medido: 2 dos 14 digests do fixture do teste), e um validador
  // que reprova um digest verdadeiro ensina a ignorar vermelho.
  if (!digitHeuristics) return null;
  // Sequencias de digitos com separadores opcionais (espaco, ponto, hifen):
  // e assim que numero de cartao e CPF aparecem em texto colado de tela.
  const groups = text.match(/(?:\d[ .-]?){11,25}/gu) ?? [];
  for (const group of groups) {
    const digits = group.replace(/[ .-]/gu, "");
    if (looksLikeCardNumber(digits)) return "numero de cartao (Luhn valido)";
    if (digits.length === 11 && looksLikeCpf(digits)) {
      return "CPF (digitos verificadores validos)";
    }
  }
  return null;
}

function scanKeysAndStrings(value, path, problems, options) {
  if (typeof value === "string") {
    const finding = sensitiveContentProblem(value, {
      digitHeuristics: options.isFreeText(path),
    });
    if (finding) problems.push(`${path}: contem ${finding}`);
    if (!options.digestPaths.has(path) && /\b[0-9a-f]{32,}\b/iu.test(value)) {
      problems.push(
        `${path}: contem sequencia hexadecimal longa fora de um campo sha256 (possivel segredo)`,
      );
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) =>
      scanKeysAndStrings(item, `${path}[${index}]`, problems, options),
    );
    return;
  }
  if (isPlainObject(value)) {
    for (const [key, child] of Object.entries(value)) {
      const lowered = key.toLowerCase();
      const fragment = FORBIDDEN_KEY_FRAGMENTS.find((needle) =>
        lowered.includes(needle),
      );
      if (fragment && !options.allowedKeys.has(key)) {
        problems.push(
          `${path}.${key}: chave proibida (parece segredo ou dado pessoal: "${fragment}")`,
        );
      }
      scanKeysAndStrings(child, `${path}.${key}`, problems, options);
    }
  }
}

function keyProblems(object, keys, path) {
  const problems = [];
  const present = new Set(Object.keys(object));
  for (const key of keys.required) {
    if (!present.has(key)) problems.push(`${path}: falta o campo "${key}"`);
  }
  const known = new Set([...keys.required, ...keys.optional]);
  for (const key of present) {
    if (!known.has(key)) {
      problems.push(`${path}: campo desconhecido "${key}"`);
    }
  }
  return problems;
}

function receiptProblems(receipts, path) {
  const problems = [];
  if (!Array.isArray(receipts) || receipts.length === 0) {
    problems.push(`${path}: precisa de ao menos um comprovante (sha256)`);
    return { problems, kinds: new Set() };
  }
  const kinds = new Set();
  const digests = new Set();
  receipts.forEach((receipt, index) => {
    const at = `${path}[${index}]`;
    if (!isPlainObject(receipt)) {
      problems.push(`${at}: comprovante precisa ser objeto`);
      return;
    }
    problems.push(...keyProblems(receipt, RECEIPT_KEYS, at));
    if (!RECEIPT_KINDS.includes(receipt.kind)) {
      problems.push(
        `${at}.kind: "${String(receipt.kind)}" nao e um tipo conhecido (${RECEIPT_KINDS.join(", ")})`,
      );
    } else {
      kinds.add(receipt.kind);
    }
    if (
      typeof receipt.sha256 !== "string" ||
      !SHA256_HEX.test(receipt.sha256)
    ) {
      problems.push(`${at}.sha256: precisa ser SHA-256 em 64 hex minusculos`);
    } else if (digests.has(receipt.sha256)) {
      problems.push(`${at}.sha256: comprovante repetido dentro do mesmo caso`);
    } else {
      digests.add(receipt.sha256);
    }
    if (receipt.label !== undefined) {
      if (
        !isNonEmptyString(receipt.label) ||
        receipt.label.length > MAX_LABEL_LENGTH
      ) {
        problems.push(
          `${at}.label: precisa ser texto de 1 a ${MAX_LABEL_LENGTH} caracteres`,
        );
      }
    }
  });
  return { problems, kinds };
}

function caseProblems(entry, index, context) {
  const path = `cases[${index}]`;
  const problems = [];
  if (!isPlainObject(entry)) {
    return [`${path}: caso precisa ser objeto`];
  }
  problems.push(...keyProblems(entry, CASE_KEYS, path));

  const definition =
    typeof entry.id === "string" ? CASE_BY_ID.get(entry.id) : undefined;
  if (!definition) {
    problems.push(
      `${path}.id: "${String(entry.id)}" nao esta na matriz obrigatoria (${REQUIRED_CASES.map((c) => c.id).join(", ")})`,
    );
    return problems;
  }
  const at = `cases[${definition.id}]`;
  if (
    (POINT_CASE_IDS.has(definition.id) || entry.rail === "point") &&
    context.expectedProfile !== "online-with-point"
  ) {
    problems.push(`${at}: Point nao pertence ao perfil de release esperado`);
  }
  if (!CONTROLLED_CASE_IDS.has(definition.id)) {
    if (entry.environment !== "production") {
      problems.push(
        `${at}.environment: dinheiro real exige production; sandbox nao substitui captura ou estorno`,
      );
    }
    if (entry.branchId !== context.branchId) {
      problems.push(
        `${at}.branchId: a prova financeira deve ser da filial esperada`,
      );
    }
  } else if (!["sandbox", "isolated-production"].includes(entry.environment)) {
    problems.push(
      `${at}.environment: cenario controlado exige sandbox ou isolated-production`,
    );
  } else if (entry.branchId === context.branchId) {
    problems.push(
      `${at}.branchId: cenario controlado nao pode interromper a filial comercial`,
    );
  }
  if (typeof entry.branchId !== "string" || !UUID.test(entry.branchId)) {
    problems.push(`${at}.branchId: precisa ser UUID minusculo`);
  }
  if (context.seen.has(definition.id)) {
    problems.push(`${at}: caso repetido`);
  }
  context.seen.add(definition.id);

  if (!definition.rails.includes(entry.rail)) {
    problems.push(
      `${at}.rail: "${String(entry.rail)}" nao vale para este caso (aceita ${definition.rails.join("|")})`,
    );
  }
  if (!definition.outcomes.includes(entry.outcome)) {
    problems.push(
      `${at}.outcome: "${String(entry.outcome)}" nao e o desfecho exigido (${definition.outcomes.join("|")})`,
    );
  }
  if (
    !Number.isInteger(entry.amountCents) ||
    entry.amountCents < 1 ||
    entry.amountCents > MAX_AMOUNT_CENTS
  ) {
    problems.push(
      `${at}.amountCents: inteiro em centavos, de 1 a ${MAX_AMOUNT_CENTS}`,
    );
  }
  for (const key of [
    "internalChargeId",
    "terminalPublicId",
    "refundIntentId",
    "publicOrderTicketId",
    "billId",
    "webhookRequestId",
    "providerIntentId",
  ]) {
    if (
      entry[key] !== undefined &&
      (typeof entry[key] !== "string" || !UUID.test(entry[key]))
    ) {
      problems.push(`${at}.${key}: precisa ser UUID minusculo`);
    }
  }
  for (const key of ["providerPaymentId", "providerRefundId"]) {
    if (
      entry[key] !== undefined &&
      (typeof entry[key] !== "string" || !PROVIDER_NUMERIC_ID.test(entry[key]))
    ) {
      problems.push(
        `${at}.${key}: id numerico do Mercado Pago (6 a 12 digitos, sem zero a esquerda)`,
      );
    }
  }
  for (const key of definition.requires) {
    if (entry[key] === undefined) {
      problems.push(`${at}: o caso "${definition.id}" exige o campo "${key}"`);
    }
  }
  for (const key of definition.forbids ?? []) {
    if (entry[key] !== undefined) {
      problems.push(
        `${at}: o caso "${definition.id}" nao pode ter "${key}" (nao houve pagamento)`,
      );
    }
  }
  if (entry.refundedCents !== undefined) {
    if (!Number.isInteger(entry.refundedCents) || entry.refundedCents < 1) {
      problems.push(`${at}.refundedCents: inteiro positivo em centavos`);
    } else if (
      Number.isInteger(entry.amountCents) &&
      entry.refundedCents > entry.amountCents
    ) {
      problems.push(`${at}.refundedCents: maior que amountCents`);
    }
  }
  if (
    entry.attentionKind !== undefined &&
    !ATTENTION_KINDS.includes(entry.attentionKind)
  ) {
    problems.push(
      `${at}.attentionKind: "${String(entry.attentionKind)}" nao e uma classe de dinheiro preso (${ATTENTION_KINDS.join("|")})`,
    );
  }
  if (entry.alertType !== undefined) {
    if (!PAYMENT_ALERT_TYPES.includes(entry.alertType)) {
      problems.push(
        `${at}.alertType: "${String(entry.alertType)}" nao e um alerta de pagamento (${PAYMENT_ALERT_TYPES.join("|")})`,
      );
    } else if (
      definition.alertType &&
      entry.alertType !== definition.alertType
    ) {
      problems.push(
        `${at}.alertType: o caso "${definition.id}" prova o alerta ${definition.alertType}`,
      );
    }
  }
  if (
    entry.declineCategory !== undefined &&
    !DECLINE_CATEGORIES.includes(entry.declineCategory)
  ) {
    problems.push(
      `${at}.declineCategory: "${String(entry.declineCategory)}" nao e categoria do classificador (${DECLINE_CATEGORIES.join("|")})`,
    );
  }
  if (
    entry.threeDSStatus !== undefined &&
    (!isNonEmptyString(entry.threeDSStatus) || entry.threeDSStatus.length > 40)
  ) {
    problems.push(`${at}.threeDSStatus: texto curto (ate 40 caracteres)`);
  }
  if (
    definition.id === "card-challenge-3ds" &&
    entry.threeDSStatus !== "authenticated"
  ) {
    problems.push(
      `${at}.threeDSStatus: exige authenticated observado no provedor`,
    );
  }
  if (
    definition.id === "disputa-controlada" &&
    entry.attentionKind !== "DISPUTE"
  ) {
    problems.push(`${at}.attentionKind: exige DISPUTE`);
  }
  if (entry.providerProof !== undefined) {
    const proof = entry.providerProof;
    if (!isPlainObject(proof)) {
      problems.push(`${at}.providerProof: precisa ser objeto`);
    } else {
      problems.push(
        ...keyProblems(proof, PROVIDER_PROOF_KEYS, `${at}.providerProof`),
      );
      if (!["SIGNED_WEBHOOK", "AUTHORITATIVE_REQUERY"].includes(proof.source)) {
        problems.push(
          `${at}.providerProof.source: exige SIGNED_WEBHOOK ou AUTHORITATIVE_REQUERY`,
        );
      }
      if (typeof proof.sha256 !== "string" || !SHA256_HEX.test(proof.sha256)) {
        problems.push(
          `${at}.providerProof.sha256: exige SHA-256 do comprovante do provedor`,
        );
      }
      const expectedStatus =
        definition.id === "card-challenge-3ds"
          ? "THREE_DS_AUTHENTICATED"
          : definition.id === "disputa-controlada"
            ? entry.outcome === "dispute-won"
              ? "DISPUTE_WON"
              : "CHARGED_BACK"
            : null;
      if (expectedStatus === null || proof.observedStatus !== expectedStatus) {
        problems.push(
          `${at}.providerProof.observedStatus: estado do provedor incompativel`,
        );
      }
      if (
        !Array.isArray(entry.receipts) ||
        !entry.receipts.some(
          (receipt) =>
            receipt?.sha256 === proof.sha256 &&
            ["api-response", "webhook-delivery"].includes(receipt.kind),
        )
      ) {
        problems.push(
          `${at}.providerProof: falta comprovante API/webhook com o mesmo digest`,
        );
      }
    }
  }
  if (
    entry.notes !== undefined &&
    (typeof entry.notes !== "string" || entry.notes.length > MAX_NOTES_LENGTH)
  ) {
    problems.push(`${at}.notes: texto de ate ${MAX_NOTES_LENGTH} caracteres`);
  }

  const startedAt = parseTimestamp(entry.startedAt);
  const finishedAt = parseTimestamp(entry.finishedAt);
  if (startedAt === null)
    problems.push(`${at}.startedAt: ISO 8601 em UTC (sufixo Z)`);
  if (finishedAt === null)
    problems.push(`${at}.finishedAt: ISO 8601 em UTC (sufixo Z)`);
  if (startedAt !== null && finishedAt !== null) {
    if (finishedAt < startedAt) {
      problems.push(`${at}: finishedAt anterior a startedAt`);
    }
    if (context.executedAt !== null && finishedAt > context.executedAt) {
      problems.push(`${at}: finishedAt posterior ao executedAt do pack`);
    }
  }

  const receipts = receiptProblems(entry.receipts, `${at}.receipts`);
  problems.push(...receipts.problems);
  for (const kind of definition.receiptKinds ?? []) {
    if (!receipts.kinds.has(kind)) {
      problems.push(
        `${at}.receipts: o caso "${definition.id}" exige um comprovante do tipo "${kind}"`,
      );
    }
  }

  context.byId.set(definition.id, { entry, startedAt, finishedAt });
  return problems;
}

function crossCaseProblems(byId) {
  const problems = [];
  for (const definition of REQUIRED_CASES) {
    const current = byId.get(definition.id);
    if (!current) continue;
    if (definition.sameChargeAs) {
      const anchors = definition.sameChargeAs
        .map((id) => byId.get(id))
        .filter(Boolean);
      if (anchors.length > 0) {
        const matchingAnchor = anchors.find(
          (anchor) =>
            anchor.entry.internalChargeId === current.entry.internalChargeId &&
            anchor.entry.providerPaymentId ===
              current.entry.providerPaymentId &&
            anchor.entry.environment === current.entry.environment &&
            anchor.entry.branchId === current.entry.branchId,
        );
        if (!matchingAnchor) {
          problems.push(
            `cases[${definition.id}]: precisa apontar para a MESMA cobranca (internalChargeId e providerPaymentId) de ${definition.sameChargeAs.join(" ou ")}`,
          );
        } else {
          if (matchingAnchor.entry.amountCents !== current.entry.amountCents) {
            problems.push(
              `cases[${definition.id}]: valor difere da cobranca de origem`,
            );
          }
          if (
            matchingAnchor.finishedAt !== null &&
            current.startedAt !== null &&
            current.startedAt < matchingAnchor.finishedAt
          ) {
            problems.push(
              `cases[${definition.id}]: comecou antes da cobranca de origem terminar`,
            );
          }
        }
      }
    }
    if (definition.after) {
      const previous = byId.get(definition.after);
      if (
        previous &&
        previous.finishedAt !== null &&
        current.startedAt !== null &&
        current.startedAt < previous.finishedAt
      ) {
        problems.push(
          `cases[${definition.id}]: comecou antes de ${definition.after} terminar; a cadeia do Pix e sequencial`,
        );
      }
    }
  }
  // Cobrancas que precisam ser DISTINTAS: cada uma prova um desfecho proprio.
  const distinct = [
    "card-frictionless",
    "card-challenge-3ds",
    "card-recusa",
    "point-pagamento",
    "point-cancelamento",
    "pix-minimo",
    "reconcile-preso",
    "dlq-controlada",
  ];
  const chargeOwners = new Map();
  for (const id of distinct) {
    const current = byId.get(id);
    if (!current || typeof current.entry.internalChargeId !== "string")
      continue;
    const owner = chargeOwners.get(current.entry.internalChargeId);
    if (owner) {
      problems.push(
        `cases[${id}]: reaproveita a cobranca de ${owner}; cada desfecho precisa da sua propria cobranca`,
      );
    } else {
      chargeOwners.set(current.entry.internalChargeId, id);
    }
  }
  const pointPaid = byId.get("point-pagamento");
  const pointCancelled = byId.get("point-cancelamento");
  if (
    pointPaid &&
    pointCancelled &&
    pointPaid.entry.providerIntentId !== undefined &&
    pointPaid.entry.providerIntentId === pointCancelled.entry.providerIntentId
  ) {
    problems.push(
      "cases[point-cancelamento]: a intencao cancelada e a mesma da paga; sao duas intencoes",
    );
  }
  const refunded = byId.get("card-refund")?.entry;
  const disputed = byId.get("disputa-controlada")?.entry;
  if (
    refunded &&
    disputed &&
    (refunded.internalChargeId === disputed.internalChargeId ||
      (refunded.providerPaymentId === disputed.providerPaymentId &&
        refunded.environment === disputed.environment))
  ) {
    problems.push(
      "cases[disputa-controlada]: a cobranca disputada nao pode ser a estornada em card-refund",
    );
  }
  return problems;
}

/**
 * Todos os problemas do documento. Lista vazia = estrutura e bindings validos,
 * nao comprovacao independente do PSP nem elegibilidade de promocao.
 *
 * `options.expectedSha` / `options.expectedBranchId` amarram o pack ao commit
 * publicado e a filial da prova. `expectedProfile` e externo e obrigatorio;
 * a CLI tambem exige SHA/filial e o digest revisado do manifesto.
 */
export function paymentLiveEvidenceProblems(document, options = {}) {
  const problems = [];
  if (!isPlainObject(document)) return ["documento precisa ser um objeto JSON"];
  problems.push(...keyProblems(document, TOP_LEVEL_KEYS, "pack"));
  if (!PAYMENT_EVIDENCE_PROFILES.includes(options.expectedProfile)) {
    problems.push(
      "options.expectedProfile: perfil externo da release obrigatorio",
    );
  } else if (document.releaseProfile !== options.expectedProfile) {
    problems.push("pack.releaseProfile: difere do perfil externo da release");
  }

  if (document.schemaVersion !== PAYMENT_LIVE_EVIDENCE_SCHEMA_VERSION) {
    problems.push(
      `pack.schemaVersion: esperado ${PAYMENT_LIVE_EVIDENCE_SCHEMA_VERSION}`,
    );
  }
  if (
    typeof document.candidateSha !== "string" ||
    !SHA40.test(document.candidateSha)
  ) {
    problems.push("pack.candidateSha: SHA completo (40 hex minusculos)");
  } else if (
    options.expectedSha !== undefined &&
    document.candidateSha !== String(options.expectedSha).toLowerCase()
  ) {
    problems.push(
      `pack.candidateSha: ${document.candidateSha} nao e o SHA esperado ${options.expectedSha}`,
    );
  }
  if (typeof document.branchId !== "string" || !UUID.test(document.branchId)) {
    problems.push("pack.branchId: UUID da filial (Branch.id)");
  } else if (
    options.expectedBranchId !== undefined &&
    document.branchId !== String(options.expectedBranchId).toLowerCase()
  ) {
    problems.push(
      `pack.branchId: ${document.branchId} nao e a filial esperada ${options.expectedBranchId}`,
    );
  }
  for (const key of ["tenantId", "accountPublicId"]) {
    if (
      document[key] !== undefined &&
      (typeof document[key] !== "string" || !UUID.test(document[key]))
    ) {
      problems.push(`pack.${key}: UUID minusculo`);
    }
  }
  if (document.environment !== "production") {
    problems.push(
      'pack.environment: a prova ao vivo e em "production" (token APP_USR-); sandbox nao prova dinheiro',
    );
  }
  const executedAt = parseTimestamp(document.executedAt);
  if (executedAt === null) {
    problems.push("pack.executedAt: ISO 8601 em UTC (sufixo Z)");
  }
  if (
    document.notes !== undefined &&
    (typeof document.notes !== "string" ||
      document.notes.length > MAX_NOTES_LENGTH)
  ) {
    problems.push(`pack.notes: texto de ate ${MAX_NOTES_LENGTH} caracteres`);
  }

  const context = {
    seen: new Set(),
    byId: new Map(),
    executedAt,
    expectedProfile: options.expectedProfile,
    branchId: document.branchId,
  };
  if (!Array.isArray(document.cases)) {
    problems.push("pack.cases: precisa ser uma lista");
  } else {
    document.cases.forEach((entry, index) => {
      problems.push(...caseProblems(entry, index, context));
    });
    for (const definition of REQUIRED_CASES) {
      if (
        POINT_CASE_IDS.has(definition.id) &&
        options.expectedProfile === "beta-online"
      )
        continue;
      if (!context.seen.has(definition.id)) {
        problems.push(
          `pack.cases: falta o caso obrigatorio "${definition.id}"`,
        );
      }
    }
    problems.push(...crossCaseProblems(context.byId));
  }

  // A varredura de segredo roda por ultimo e sobre TUDO, inclusive o que o
  // schema ja recusou: um pack malformado com token dentro precisa ouvir as
  // duas coisas.
  const digestPaths = new Set(["pack.candidateSha"]);
  if (Array.isArray(document.cases)) {
    document.cases.forEach((entry, caseIndex) => {
      if (isPlainObject(entry) && Array.isArray(entry.receipts)) {
        digestPaths.add(`pack.cases[${caseIndex}].providerProof.sha256`);
        entry.receipts.forEach((_, receiptIndex) => {
          digestPaths.add(
            `pack.cases[${caseIndex}].receipts[${receiptIndex}].sha256`,
          );
        });
      }
    });
  }
  const allowedKeys = new Set([
    ...TOP_LEVEL_KEYS.required,
    ...TOP_LEVEL_KEYS.optional,
    ...CASE_KEYS.required,
    ...CASE_KEYS.optional,
    ...RECEIPT_KEYS.required,
    ...RECEIPT_KEYS.optional,
    ...PROVIDER_PROOF_KEYS.required,
  ]);
  scanKeysAndStrings(document, "pack", problems, {
    digestPaths,
    allowedKeys,
    // Os unicos campos de texto livre do contrato. Chave desconhecida tambem
    // conta como texto livre: ela ja reprova pelo schema, e o segredo dentro
    // dela precisa ser apontado pelo nome.
    isFreeText: (path) =>
      /\.(?:notes|label)$/u.test(path) ||
      !/\.(?:candidateSha|branchId|tenantId|accountPublicId|environment|releaseProfile|source|observedStatus|executedAt|id|rail|outcome|internalChargeId|providerPaymentId|providerIntentId|providerRefundId|refundIntentId|terminalPublicId|publicOrderTicketId|billId|webhookRequestId|attentionKind|alertType|declineCategory|threeDSStatus|kind|sha256)$/u.test(
        path,
      ),
  });

  return problems;
}
