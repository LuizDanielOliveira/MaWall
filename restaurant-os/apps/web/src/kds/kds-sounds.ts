/**
 * Engine de som do KDS (Web Audio, sem arquivos). Cada evento operacional tem
 * uma assinatura sonora própria para ser reconhecida sem olhar para a tela:
 *
 *  - newTicket : dois bipes médios          (pedido novo)
 *  - priority  : três bipes ascendentes     (pedido prioritário)
 *  - nearLate  : warble grave→agudo         (próximo do atraso)
 *  - complete  : arpejo curto descendente   (pedido completo no passe)
 *  - error     : zumbido grave              (falha de sincronização)
 *
 * Regras: navegadores bloqueiam áudio até um gesto (primeKdsAudio no primeiro
 * toque); nenhum alerta repete continuamente (throttle por evento).
 */

export type KdsCue = "newTicket" | "priority" | "nearLate" | "complete" | "error";

export type KdsSoundSettings = {
  volume: number; // 0..1
  muted: boolean;
  /** Silêncio temporário: epoch ms até quando os sons ficam suspensos. */
  mutedUntil: number | null;
};

const STORAGE_KEY = "kds-sound-v1";
const CUE_THROTTLE_MS: Record<KdsCue, number> = {
  newTicket: 1_500,
  priority: 1_500,
  nearLate: 8_000,
  complete: 1_200,
  error: 10_000,
};

let audioCtx: AudioContext | null = null;
let unlocked = false;
const lastPlayed = new Map<KdsCue, number>();
const listeners = new Set<() => void>();

let settings: KdsSoundSettings = loadSettings();

function loadSettings(): KdsSoundSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<KdsSoundSettings>;
      return {
        volume:
          typeof parsed.volume === "number"
            ? Math.min(1, Math.max(0, parsed.volume))
            : 0.7,
        muted: Boolean(parsed.muted),
        mutedUntil:
          typeof parsed.mutedUntil === "number" ? parsed.mutedUntil : null,
      };
    }
  } catch {
    /* localStorage indisponível */
  }
  return { volume: 0.7, muted: false, mutedUntil: null };
}

function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    /* melhor esforço */
  }
  listeners.forEach((listener) => listener());
}

export function getKdsSoundSettings(): KdsSoundSettings {
  return settings;
}

export function subscribeKdsSound(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setKdsVolume(volume: number) {
  settings = { ...settings, volume: Math.min(1, Math.max(0, volume)) };
  persist();
}

export function setKdsMuted(muted: boolean) {
  settings = { ...settings, muted, mutedUntil: null };
  persist();
}

/** Silencia por N minutos (ex.: durante uma limpeza de bancada). */
export function muteKdsFor(minutes: number) {
  settings = { ...settings, mutedUntil: Date.now() + minutes * 60_000 };
  persist();
}

export function isKdsSilenced(now = Date.now()): boolean {
  if (settings.muted) return true;
  if (settings.mutedUntil && now < settings.mutedUntil) return true;
  if (settings.mutedUntil && now >= settings.mutedUntil) {
    settings = { ...settings, mutedUntil: null };
    persist();
  }
  return false;
}

function getCtx(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) audioCtx = new Ctor();
  return audioCtx;
}

/** Libera o áudio no primeiro gesto do usuário (autoplay policy). */
export function primeKdsAudio(): void {
  const ctx = getCtx();
  if (!ctx) return;
  if (ctx.state === "suspended") void ctx.resume();
  unlocked = true;
  listeners.forEach((listener) => listener());
}

/** true quando o navegador ainda não liberou o áudio (mostrar aviso). */
export function isKdsAudioBlocked(): boolean {
  const ctx = getCtx();
  if (!ctx) return true;
  return !unlocked && ctx.state === "suspended";
}

type Note = { freq: number; at: number; dur: number; type?: OscillatorType };

const CUE_NOTES: Record<KdsCue, Note[]> = {
  newTicket: [
    { freq: 660, at: 0, dur: 0.14 },
    { freq: 880, at: 0.18, dur: 0.16 },
  ],
  priority: [
    { freq: 660, at: 0, dur: 0.12 },
    { freq: 880, at: 0.15, dur: 0.12 },
    { freq: 1100, at: 0.3, dur: 0.2 },
  ],
  nearLate: [
    { freq: 520, at: 0, dur: 0.16 },
    { freq: 780, at: 0.2, dur: 0.24 },
  ],
  complete: [
    { freq: 990, at: 0, dur: 0.12 },
    { freq: 780, at: 0.14, dur: 0.12 },
    { freq: 660, at: 0.28, dur: 0.2 },
  ],
  error: [{ freq: 220, at: 0, dur: 0.4, type: "square" }],
};

export function playKdsCue(cue: KdsCue, now = Date.now()): boolean {
  if (isKdsSilenced(now) || settings.volume <= 0) return false;

  const last = lastPlayed.get(cue) ?? 0;
  if (now - last < CUE_THROTTLE_MS[cue]) return false;
  lastPlayed.set(cue, now);

  try {
    const ctx = getCtx();
    if (!ctx) return false;
    if (ctx.state === "suspended") void ctx.resume();
    const start = ctx.currentTime;
    const peak = 0.28 * settings.volume;

    for (const note of CUE_NOTES[cue]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.type = note.type ?? "sine";
      osc.frequency.value = note.freq;
      const at = start + note.at;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(Math.max(peak, 0.001), at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + note.dur);
      osc.start(at);
      osc.stop(at + note.dur + 0.03);
    }
    return true;
  } catch {
    return false;
  }
}

/** Toca a assinatura de teste (usada pelo botão "Testar som"). */
export function playKdsTest(): boolean {
  lastPlayed.delete("newTicket");
  return playKdsCue("newTicket");
}
