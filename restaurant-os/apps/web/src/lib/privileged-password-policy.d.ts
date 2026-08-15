/** Regra dura do servidor em POST /auth/account-action/complete. */
export const PASSWORD_MIN_LENGTH: number;
export const PASSWORD_MAX_LENGTH: number;

/** Caminho conhecido para passar no estimador de contas privilegiadas. */
export const PRIVILEGED_MIN_WORDS: number;
export const PRIVILEGED_COMFORT_LENGTH: number;

/** Código no corpo do 400 quando a política de conta privilegiada recusa. */
export const PRIVILEGED_REJECTION_CODE: "PRIVILEGED_PASSWORD_WEAK";

export const STRENGTH_STEPS: number;

/**
 * `REQUIRED` é regra do servidor e pode bloquear o submit.
 * `GUIDE` é orientação: avisa, nunca barra.
 */
export type PasswordCheckKind = "REQUIRED" | "GUIDE";

/**
 * `UNVERIFIABLE` não é um estado de enfeite: é a única resposta honesta para
 * "não use seu nome/e-mail", que só o servidor consegue conferir.
 */
export type PasswordCheckStatus = "MET" | "UNMET" | "UNVERIFIABLE";

export type PasswordCheck = {
  id: "length" | "phrase" | "noPattern" | "noIdentity";
  kind: PasswordCheckKind;
  status: PasswordCheckStatus;
};

/**
 * `likelyStrong` é o teto de propósito: "provavelmente passa", nunca
 * "aprovada". Quem aprova é o servidor.
 */
export type PasswordStrengthLevel =
  | "empty"
  | "short"
  | "long"
  | "risky"
  | "uncertain"
  | "likelyStrong"
  | "ok";

export type PasswordEvaluation = {
  level: PasswordStrengthLevel;
  checks: PasswordCheck[];
  /** Verdadeiro quando a regra DURA passa — guias não entram nesta conta. */
  canSubmit: boolean;
  filledSteps: number;
  totalSteps: number;
};

export function countWords(password: string): number;
export function countCharacterClasses(password: string): number;
export function isGuessablePattern(password: string): boolean;

export function evaluatePassword(
  password: string,
  options?: { privileged?: boolean },
): PasswordEvaluation;

export function isPrivilegedPasswordRejection(error: unknown): boolean;
