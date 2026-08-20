export type AuthErrorSurface =
  | "login"
  | "mfa-login"
  | "mfa-settings"
  | "password-reset"
  | "step-up"
  | "step-up-status"
  | "support-session";

export type AuthErrorCopyKey =
  | "accessUnavailable"
  | "impersonationSecurityForbidden"
  | "invalidCredentials"
  | "invalidResponse"
  | "loginConflict"
  | "mfaAccessUnavailable"
  | "mfaChallengeConflict"
  | "mfaCodeInvalidOrExpired"
  | "mfaEnrollmentRequired"
  | "mfaPermissionDenied"
  | "mfaSettingsConflict"
  | "mfaStatusConflict"
  | "mfaStatusForbidden"
  | "mfaStepUpCancelled"
  | "mfaStepUpRequired"
  | "networkFailure"
  | "offline"
  | "passwordResetEmailUnavailable"
  | "passwordResetForbidden"
  | "passwordResetInvalidLink"
  | "privilegedPasswordWeak"
  | "rateLimited"
  | "reference"
  | "requestAborted"
  | "requestTimeout"
  | "responseStreamFailure"
  | "securityCredentialInvalid"
  | "sessionExpired"
  | "sessionRenewalRequired"
  | "sessionRevoked"
  | "stepUpConflict"
  | "stepUpExpired"
  | "stepUpForbidden"
  | "supportActionForbidden"
  | "supportAuthorizationRequired"
  | "supportReadOnly"
  | "supportSessionConflict"
  | "supportSessionEnded"
  | "tooEarly";

export type AuthErrorCopyValues = Readonly<Record<string, string>>;

export type SafeAuthErrorMessageOptions = Readonly<{
  /** Contexto funcional usado para escolher copy segura por status HTTP. */
  surface: AuthErrorSurface;
  /** Copy local confiável; nunca passe `error.message` remoto neste campo. */
  fallback: string;
  /** Resolve a chave no locale ativo; o mapper não contém texto de produto. */
  translate: (key: AuthErrorCopyKey, values?: AuthErrorCopyValues) => string;
}>;

export function safeAuthErrorMessage(
  error: unknown,
  options: SafeAuthErrorMessageOptions,
): string;
