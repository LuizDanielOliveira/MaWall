const SAFE_REFERENCE_ID =
  /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|[0-9a-hjkmnp-tv-z]{26}|[0-9a-f]{32,64})$/i;
const SAFE_ERROR_CODE = /^[a-z][a-z0-9_-]{2,79}$/i;

const CODE_COPY_KEYS = Object.freeze({
  ACCOUNT_ACTION_ALREADY_USED: "passwordResetInvalidLink",
  ACCOUNT_ACTION_TOKEN_EXPIRED: "passwordResetInvalidLink",
  ACCOUNT_ACTION_TOKEN_INVALID: "passwordResetInvalidLink",
  ACCOUNT_TEMPORARILY_LOCKED: "accountTemporarilyLocked",
  AUTH_SESSION_EXPIRED: "sessionExpired",
  AUTH_SESSION_REVOKED: "sessionRevoked",
  IMPERSONATION_ACCOUNT_SECURITY_FORBIDDEN: "impersonationSecurityForbidden",
  INVALID_CREDENTIALS: "invalidCredentials",
  MFA_ENROLLMENT_EXPIRED: "mfaEnrollmentExpired",
  MFA_ENROLLMENT_REQUIRED: "mfaEnrollmentRequired",
  MFA_FACTOR_INVALID: "mfaFactorInvalid",
  MFA_RECOVERY_CODE_INVALID: "mfaRecoveryCodeInvalid",
  MFA_STEP_UP_CANCELLED: "mfaStepUpCancelled",
  MFA_STEP_UP_REQUIRED: "mfaStepUpRequired",
  PASSWORD_RESET_EMAIL_UNAVAILABLE: "passwordResetEmailUnavailable",
  PRIVILEGED_PASSWORD_WEAK: "privilegedPasswordWeak",
  SUPPORT_SESSION_AUTHORIZATION_REQUIRED: "supportAuthorizationRequired",
  SUPPORT_SESSION_READ_ONLY: "supportReadOnly",
});

const TRANSPORT_COPY_KEYS = Object.freeze({
  empty_success_body: "invalidResponse",
  invalid_json: "invalidResponse",
  network_failure: "networkFailure",
  offline: "offline",
  request_aborted: "requestAborted",
  request_timeout: "requestTimeout",
  response_stream_failure: "responseStreamFailure",
  schema_mismatch: "invalidResponse",
  unexpected_content_type: "invalidResponse",
});

const UNAUTHORIZED_COPY_KEYS = Object.freeze({
  login: "invalidCredentials",
  "mfa-login": "mfaCodeInvalidOrExpired",
  "mfa-settings": "securityCredentialInvalid",
  "password-reset": "passwordResetInvalidLink",
  "step-up": "stepUpExpired",
  "step-up-status": "sessionRenewalRequired",
  "support-session": "supportSessionEnded",
});

const FORBIDDEN_COPY_KEYS = Object.freeze({
  login: "accessUnavailable",
  "mfa-login": "mfaAccessUnavailable",
  "mfa-settings": "mfaPermissionDenied",
  "password-reset": "passwordResetForbidden",
  "step-up": "stepUpForbidden",
  "step-up-status": "mfaStatusForbidden",
  "support-session": "supportActionForbidden",
});

const CONFLICT_COPY_KEYS = Object.freeze({
  login: "loginConflict",
  "mfa-login": "mfaChallengeConflict",
  "mfa-settings": "mfaSettingsConflict",
  "password-reset": "passwordResetInvalidLink",
  "step-up": "stepUpConflict",
  "step-up-status": "mfaStatusConflict",
  "support-session": "supportSessionConflict",
});

function asRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value
    : null;
}

function safeStatus(value) {
  return Number.isInteger(value) && value >= 0 && value <= 599 ? value : null;
}

function safeCode(value) {
  return typeof value === "string" && SAFE_ERROR_CODE.test(value)
    ? value
    : null;
}

function ownValue(record, key) {
  return Object.hasOwn(record, key) ? record[key] : null;
}

function nestedCode(payload) {
  const nestedError = asRecord(payload?.error);
  return (
    safeCode(payload?.code) ??
    safeCode(payload?.errorCode) ??
    safeCode(nestedError?.code)
  );
}

function safeReference(value) {
  if (typeof value !== "string") return null;
  const candidate = value.trim();
  return SAFE_REFERENCE_ID.test(candidate) ? candidate : null;
}

function referenceFrom(record, payload) {
  const nestedError = asRecord(payload?.error);
  return (
    safeReference(record.requestId) ??
    safeReference(payload?.requestId) ??
    safeReference(payload?.correlationId) ??
    safeReference(record.correlationId) ??
    safeReference(nestedError?.requestId) ??
    safeReference(nestedError?.correlationId)
  );
}

function remoteDescriptor(error) {
  const record = asRecord(error);
  if (!record) return null;
  const hasPayload = Object.hasOwn(record, "payload");
  const status = safeStatus(record.status);
  if (record.name !== "ApiError" && !(hasPayload && status !== null)) {
    return null;
  }

  const payload = asRecord(record.payload);
  return {
    code: nestedCode(payload) ?? safeCode(record.code),
    payload,
    record,
    status,
  };
}

function surfaceCopyKey(copies, surface) {
  const value = ownValue(copies, surface);
  return typeof value === "string" ? value : null;
}

function copyKeyForStatus(status, surface) {
  if (status === 0) return "networkFailure";
  if (status === 400 && surface === "password-reset") {
    return "passwordResetInvalidLink";
  }
  if (status === 401) {
    return surfaceCopyKey(UNAUTHORIZED_COPY_KEYS, surface);
  }
  if (status === 403) {
    return surfaceCopyKey(FORBIDDEN_COPY_KEYS, surface);
  }
  if ((status === 404 || status === 410) && surface === "password-reset") {
    return "passwordResetInvalidLink";
  }
  if (status === 409) {
    return surfaceCopyKey(CONFLICT_COPY_KEYS, surface);
  }
  if (status === 425) return "tooEarly";
  if (status === 429) return "rateLimited";
  return null;
}

/**
 * So o numero de segundos, se vier inteiro e positivo. E o unico campo do
 * payload alem de `code`/referencia que a copy usa — em minutos, arredondado
 * para cima, porque "bloqueada por 0 minutos" nao e frase.
 */
function retryAfterValues(payload) {
  const seconds = payload?.retryAfterSeconds;
  if (!Number.isInteger(seconds) || seconds <= 0 || seconds > 86_400) {
    return undefined;
  }
  return { retryAfterMinutes: Math.max(1, Math.ceil(seconds / 60)) };
}

function translatedCopy(options, key, values) {
  if (!key) return null;
  try {
    const copy = options.translate(key, values);
    return typeof copy === "string" && copy.trim().length > 0 ? copy : null;
  } catch {
    return null;
  }
}

function appendReference(message, referenceId, options) {
  if (!referenceId) return message;
  const reference = translatedCopy(options, "reference", { referenceId });
  return reference ? `${message} (${reference})` : message;
}

/**
 * Converte apenas descritores estruturados da API em copy controlada. O campo
 * `message` remoto nunca é lido. O catálogo é injetado pela UI para respeitar
 * o locale ativo; erro/código desconhecido usa o fallback local da operação.
 */
export function safeAuthErrorMessage(error, options) {
  const descriptor = remoteDescriptor(error);
  if (!descriptor) return options.fallback;

  const normalizedCode = descriptor.code?.toUpperCase() ?? null;
  const transportCode = descriptor.code?.toLowerCase() ?? null;
  const copyKey =
    (normalizedCode ? ownValue(CODE_COPY_KEYS, normalizedCode) : null) ??
    (transportCode ? ownValue(TRANSPORT_COPY_KEYS, transportCode) : null) ??
    copyKeyForStatus(descriptor.status, options.surface);
  const message =
    translatedCopy(options, copyKey, retryAfterValues(descriptor.payload)) ??
    options.fallback;

  return appendReference(
    message,
    referenceFrom(descriptor.record, descriptor.payload),
    options,
  );
}
