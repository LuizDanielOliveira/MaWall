/**
 * Alarme de pedido novo vindo do link público.
 *
 * O requisito é "impossível de ignorar". A parte difícil não é fazer barulho —
 * é o barulho FALHAR em silêncio.
 *
 * A ARMADILHA CENTRAL: navegadores rejeitam `play()` sem interação prévia do
 * usuário. O tablet do balcão fica ligado o dia inteiro numa aba que ninguém
 * tocou desde que abriu — exatamente o cenário em que o alerta mais importa é
 * exatamente onde o áudio é bloqueado. Por isso este módulo:
 *
 *   1. tenta destravar o áudio no PRIMEIRO gesto do usuário, qualquer um;
 *   2. REPORTA quando o som está bloqueado, para a interface mostrar algo
 *      visível no lugar — um alarme mudo que ninguém sabe que está mudo é pior
 *      que nenhum alarme;
 *   3. elege UM tocador entre as abas, senão três telas abertas viram três
 *      alarmes desencontrados.
 *
 * O som é sintetizado (osciladores), não um arquivo: nada a baixar, nada a
 * versionar em cache, e o padrão pode escalar sem precisar de outro asset.
 */

const CHANNEL = 'ros:public-order-alarm';
const LOCK = 'ros:public-order-alarm:leader';

export type AlarmState = {
  /** O som está tocando de fato neste dispositivo. */
  audible: boolean;
  /** O navegador recusou o áudio. A interface PRECISA compensar visualmente. */
  blocked: boolean;
};

type Listener = (state: AlarmState) => void;

let context: AudioContext | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let rounds = 0;
let leader = false;
let channel: BroadcastChannel | null = null;
let blocked = false;
const listeners = new Set<Listener>();

function emit() {
  const state: AlarmState = { audible: timer !== null && !blocked, blocked };
  for (const listener of listeners) listener(state);
}

export function onAlarmState(listener: Listener) {
  listeners.add(listener);
  listener({ audible: timer !== null && !blocked, blocked });
  return () => listeners.delete(listener);
}

function ensureContext() {
  if (context) return context;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!Ctor) return null;
  context = new Ctor();
  return context;
}

/**
 * Chamado no primeiro gesto do usuário. É o único momento em que o navegador
 * concede permissão de áudio, e ele não avisa quando ela expira — por isso
 * tentamos de novo a cada gesto, não só uma vez.
 */
export async function unlockAudio() {
  const ctx = ensureContext();
  if (!ctx) {
    blocked = true;
    emit();
    return;
  }
  try {
    if (ctx.state === 'suspended') await ctx.resume();
    blocked = ctx.state !== 'running';
  } catch {
    blocked = true;
  }
  emit();
}

/**
 * Duas notas curtas, subindo. Escala de volume e de frequência conforme o
 * pedido espera: começa notável, fica impossível de ignorar — sem virar sirene
 * no primeiro segundo, que é o que faz o operador desligar o som pra sempre.
 */
function beep(round: number) {
  const ctx = context;
  if (!ctx || ctx.state !== 'running') {
    blocked = true;
    emit();
    return;
  }

  const escalation = Math.min(round, 6);
  const gainPeak = 0.12 + escalation * 0.04;
  const base = 660 + escalation * 40;
  const now = ctx.currentTime;

  for (const [index, frequency] of [base, base * 1.5].entries()) {
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    oscillator.type = 'triangle';
    oscillator.frequency.value = frequency;

    const start = now + index * 0.18;
    // Envelope com ataque e queda: onda quadrada crua estala no alto-falante
    // barato de tablet e soa como defeito, não como aviso.
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(gainPeak, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.16);

    oscillator.connect(gain).connect(ctx.destination);
    oscillator.start(start);
    oscillator.stop(start + 0.18);
  }
}

/**
 * Elege um tocador entre as abas com a Web Locks API: quem segura o lock toca.
 * O lock é liberado pelo navegador quando a aba fecha ou trava, então a
 * eleição se corrige sozinha — diferente de um "eu sou o líder" no
 * localStorage, que sobrevive à aba que morreu e deixa todo mundo mudo.
 */
function claimLeadership() {
  const locks = navigator.locks;
  if (!locks) {
    // Sem Web Locks, cada aba toca por si. Barulho duplicado é ruim; silêncio
    // total é pior.
    leader = true;
    return;
  }
  void locks.request(LOCK, { mode: 'exclusive' }, () => {
    leader = true;
    // A promessa nunca resolve: o lock fica retido enquanto a aba viver.
    return new Promise<never>(() => undefined);
  });
}

function ensureChannel() {
  if (channel || typeof BroadcastChannel === 'undefined') return channel;
  channel = new BroadcastChannel(CHANNEL);
  channel.addEventListener('message', (event: MessageEvent<string>) => {
    // Silenciar em uma tela silencia em todas: o operador atendeu, e continuar
    // tocando nas outras é castigo.
    if (event.data === 'stop') stopLocal();
  });
  return channel;
}

function stopLocal() {
  if (timer) clearInterval(timer);
  timer = null;
  rounds = 0;
  emit();
}

export function startAlarm() {
  ensureChannel();
  claimLeadership();
  if (timer) return;

  rounds = 0;
  const tick = () => {
    rounds += 1;
    if (leader) beep(rounds);
  };
  tick();
  // 8s: perto o bastante para não deixar o cliente esperando, longe o bastante
  // para alguém conseguir falar ao telefone entre um e outro.
  timer = setInterval(tick, 8_000);
  emit();
}

/** Para em TODAS as abas. */
export function stopAlarm() {
  stopLocal();
  ensureChannel()?.postMessage('stop');
}

/**
 * Mantém a tela do balcão acesa enquanto houver pedido esperando. Sem isto o
 * tablet apaga, o alerta visual some, e sobra só o som — que pode estar
 * bloqueado.
 */
export async function holdScreenAwake(): Promise<() => void> {
  const wakeLock = navigator.wakeLock;
  if (!wakeLock) return () => undefined;
  try {
    const sentinel = await wakeLock.request('screen');
    return () => void sentinel.release().catch(() => undefined);
  } catch {
    return () => undefined;
  }
}
