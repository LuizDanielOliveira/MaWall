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
  // Bloco, nao expressao: `Set.delete` devolve boolean, e um cleanup de
  // `useEffect` que devolve valor e erro de tipo no React.
  return () => {
    listeners.delete(listener);
  };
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
 * Cria o contexto ANTES do primeiro gesto, na tela ociosa (StorefrontAlert
 * chama na montagem). Devolve o cancelamento.
 *
 * CRIAR e o passo caro: no Chromium o primeiro `AudioContext` sobe o servico
 * de audio, 46 a 107 ms medidos por trace DENTRO do `pointerdown`
 * (29/09/2026). Esse toque era o confirmar do despacho na Central, e o quadro
 * do "Despachando" esperava o audio (V3-PER01).
 *
 * O destravar NAO sai do gesto. Criado aqui, o contexto nasce suspenso (sem
 * gesto ainda), e o primeiro gesto so faz o `resume()` dentro dele, que e
 * barato e e o que todo navegador aceita, Safari incluido. Se o gesto chegar
 * antes da tela ociosa, `unlockAudio` cria ali mesmo, como sempre: o
 * "destrava no PRIMEIRO gesto" do topo deste arquivo nao depende de a
 * preparacao ter rodado.
 */
export function prepareAudio(): () => void {
  if (context) return () => {};
  const create = () => {
    try {
      ensureContext();
    } catch {
      // Sem contexto agora, o gesto tenta de novo (e reporta o bloqueio).
    }
  };
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(create, { timeout: 2000 });
    return () => window.cancelIdleCallback(id);
  }
  const id = setTimeout(create, 0);
  return () => clearTimeout(id);
}

/** Duração de um toque e do intervalo entre eles, dentro de um ciclo. */
const BURST_SECONDS = 0.9;
const BURST_GAP_SECONDS = 0.26;

/**
 * UM toque — o "brrriiing", não um bipe.
 *
 * O que separa os dois é o TRÊMULO. Um par de senoides paradas soa como
 * eletrodoméstico avisando que terminou; a campainha de telefone tem a
 * batida rápida do martelo no sino, e é ela que o ouvido reconhece como
 * "alguém está chamando AGORA". Aqui isso é um LFO de ~20 Hz modulando o
 * ganho — o mesmo truque, sem arquivo de áudio para versionar.
 *
 * As duas frequências são propositalmente dissonantes (razão 1,28: algo entre
 * terça e quarta). Consonância soa agradável, e agradável é o oposto do que
 * este som precisa ser.
 */
function ringBurst(startAt: number, gainPeak: number, base: number) {
  const ctx = context;
  if (!ctx) return;

  const tremolo = ctx.createGain();
  // Envelope da rajada. Ataque curto mas NÃO instantâneo: corte seco estala no
  // alto-falante barato de tablet e soa como defeito, não como aviso.
  tremolo.gain.setValueAtTime(0.0001, startAt);
  tremolo.gain.exponentialRampToValueAtTime(gainPeak, startAt + 0.03);
  tremolo.gain.setValueAtTime(gainPeak, startAt + BURST_SECONDS - 0.06);
  tremolo.gain.exponentialRampToValueAtTime(0.0001, startAt + BURST_SECONDS);
  tremolo.connect(ctx.destination);

  // O LFO ataca o MESMO parâmetro de ganho que o envelope acima: os dois se
  // somam, então o trêmulo balança em torno do envelope em vez de brigar com
  // ele.
  const lfo = ctx.createOscillator();
  const lfoDepth = ctx.createGain();
  lfo.type = 'sine';
  lfo.frequency.value = 20;
  lfoDepth.gain.value = gainPeak * 0.55;
  lfo.connect(lfoDepth).connect(tremolo.gain);
  lfo.start(startAt);
  lfo.stop(startAt + BURST_SECONDS);

  for (const frequency of [base, base * 1.28]) {
    const oscillator = ctx.createOscillator();
    oscillator.type = 'triangle';
    oscillator.frequency.value = frequency;
    oscillator.connect(tremolo);
    oscillator.start(startAt);
    oscillator.stop(startAt + BURST_SECONDS);
  }
}

/**
 * Um ciclo de chamada: duas rajadas, pausa, e o ciclo se repete até alguém
 * decidir. É insistente por requisito — um pedido parado é um cliente
 * esperando na outra ponta.
 *
 * A escalada existe para resolver a tensão entre "não pode ser ignorado" e
 * "não pode fazer o operador desligar o som pra sempre no primeiro dia". Começa
 * audível e sobe até o teto em ~6 ciclos; a partir do quarto entra uma terceira
 * rajada, que é como o ouvido percebe pressa sem que o volume precise doer.
 */
function ring(round: number) {
  const ctx = context;
  if (!ctx || ctx.state !== 'running') {
    blocked = true;
    emit();
    return;
  }

  const escalation = Math.min(round, 6);
  const gainPeak = 0.14 + escalation * 0.035;
  const base = 470 + escalation * 18;
  const bursts = round >= 4 ? 3 : 2;
  const now = ctx.currentTime;

  for (let index = 0; index < bursts; index += 1) {
    ringBurst(
      now + index * (BURST_SECONDS + BURST_GAP_SECONDS),
      gainPeak,
      base,
    );
  }

  buzz(bursts);
}

/**
 * Vibração no aparelho de mão, no mesmo compasso das rajadas.
 *
 * É o único canal que sobrevive ao celular no bolso com o som no mudo — e o
 * gerente que sai do balcão para a cozinha leva o celular, não o tablet.
 * Desktop simplesmente não tem a API, e a ausência não é erro.
 */
function buzz(bursts: number) {
  if (typeof navigator.vibrate !== 'function') return;
  const pattern: number[] = [];
  for (let index = 0; index < bursts; index += 1) {
    pattern.push(BURST_SECONDS * 1000, BURST_GAP_SECONDS * 1000);
  }
  try {
    navigator.vibrate(pattern);
  } catch {
    /* alguns navegadores recusam sem gesto recente; o som ja cobre */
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
  const wasRinging = timer !== null;
  if (timer) clearInterval(timer);
  timer = null;
  rounds = 0;
  // A vibração é agendada em pattern e continuaria sozinha depois do último
  // ciclo: sem este corte, o aparelho segue tremendo na mão de quem já aceitou.
  // So corta o que ESTA aba agendou: chamar `vibrate(0)` sem alarme tocando
  // (toda tela que monta com a fila vazia) e recusado pelo navegador antes do
  // primeiro toque e enchia o console com "Blocked call to navigator.vibrate".
  if (wasRinging && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(0);
    } catch {
      /* ignora: nada a cancelar */
    }
  }
  emit();
}

export function startAlarm() {
  ensureChannel();
  claimLeadership();
  if (timer) return;

  rounds = 0;
  const tick = () => {
    rounds += 1;
    if (leader) ring(rounds);
  };
  tick();
  // Cadência de telefone, não de notificação: o ciclo de rajadas ocupa ~2,3s e
  // o próximo entra 1,4s depois. Os 8s da versão anterior davam tempo de sobra
  // para alguém achar que já tinha resolvido e voltar para o que fazia.
  timer = setInterval(tick, 3_700);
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
