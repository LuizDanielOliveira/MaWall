/**
 * Som de alerta operacional via Web Audio API (sem depender de arquivo de
 * audio). Tocado quando um novo alerta entra e "Ativar som nos alertas" esta
 * ligado nas Configuracoes. Navegadores bloqueiam audio ate um gesto do
 * usuario; por isso retomamos o AudioContext no primeiro clique/tecla.
 */

let audioCtx: AudioContext | null = null;
let unlocked = false;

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

/** Libera o audio no primeiro gesto do usuario (autoplay policy). */
export function primeAlertSound(): void {
  if (unlocked) return;
  const ctx = getCtx();
  if (!ctx) return;
  if (ctx.state === "suspended") void ctx.resume();
  unlocked = true;
}

function beep(ctx: AudioContext, freq: number, start: number, duration: number) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.type = "sine";
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(0.25, start + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  osc.start(start);
  osc.stop(start + duration + 0.02);
}

/** Toca o som de alerta. `critical` faz um bipe duplo mais agudo. */
export function playAlertSound(critical = false): void {
  try {
    const ctx = getCtx();
    if (!ctx) return;
    if (ctx.state === "suspended") void ctx.resume();
    const now = ctx.currentTime;
    if (critical) {
      beep(ctx, 880, now, 0.18);
      beep(ctx, 880, now + 0.24, 0.22);
    } else {
      beep(ctx, 660, now, 0.3);
    }
  } catch {
    /* audio indisponivel — ignora silenciosamente */
  }
}
