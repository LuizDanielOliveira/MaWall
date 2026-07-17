/**
 * Feedback tatil (vibracao) do app do garcom via navigator.vibrate.
 * Mesma filosofia do alert-sound: melhora progressiva, nunca lanca excecao
 * e respeita um toggle do usuario (localStorage `ros-haptics`, ligado por
 * padrao). Em navegadores sem suporte (iOS Safari, desktop) vira no-op.
 */

export type HapticKind = "confirm" | "success" | "warning" | "error";

const PATTERNS: Record<HapticKind, number | number[]> = {
  confirm: 10,
  success: [12, 40, 18],
  warning: [30, 60, 30],
  error: [60, 80, 60],
};

const STORAGE_KEY = "ros-haptics";

function supportsHaptics(): boolean {
  return typeof navigator !== "undefined" && "vibrate" in navigator;
}

/** Preferencia do usuario — default LIGADO (qualquer valor exceto "off"). */
export function hapticsEnabled(): boolean {
  try {
    if (typeof localStorage === "undefined") return true;
    return localStorage.getItem(STORAGE_KEY) !== "off";
  } catch {
    return true;
  }
}

export function setHapticsEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY, enabled ? "on" : "off");
  } catch {
    /* armazenamento indisponivel — preferencia fica so na sessao */
  }
}

/** Dispara o padrao de vibracao do momento operacional. Nunca lanca. */
export function haptic(kind: HapticKind): void {
  try {
    if (!supportsHaptics()) return;
    if (!hapticsEnabled()) return;
    navigator.vibrate(PATTERNS[kind]);
  } catch {
    /* vibracao indisponivel — ignora silenciosamente */
  }
}
