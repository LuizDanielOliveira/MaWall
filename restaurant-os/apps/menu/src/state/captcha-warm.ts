import { useSyncExternalStore } from 'react';
import { setCaptchaTaker } from './captcha-taker';
import { loadTurnstile, type CaptchaDescriptor } from './turnstile';

/*
 * A VERIFICACAO PREPARADA (pedido do dono, 19/11/2026: "tem que ser imperceptivel, apenas clicar em pedir").
 *
 * Antes, o script do Cloudflare so comecava a baixar DEPOIS do toque em "Fazer pedido", e a pessoa esperava
 * numa folha no pior momento. Agora, quando o pedido fica pronto para enviar, a prova e pedida em segundo
 * plano. No toque ela ja esta na mao e o pedido sai direto.
 *
 * Conferido na documentacao do Turnstile em 19/11/2026 (developers.cloudflare.com/turnstile):
 *  - `execution: render` (o padrao) roda o desafio em segundo plano logo depois do `render()`, "ensuring the
 *    token is ready when the visitor submits data"; a Cloudflare recomenda carregar o script cedo;
 *  - `appearance: interaction-only` so mostra o widget quando o visitante PRECISA interagir (modo Managed);
 *    no modo Invisible nada aparece nunca. O modo e escolhido no painel da Cloudflare, por chave;
 *  - a prova vale 300 s e uma vez so; vencida, o widget pede outra sozinho (`refresh-expired: auto`);
 *  - o `error-callback` pode disparar mais de uma vez enquanto o widget tenta de novo (`retry: auto`).
 *
 * Os caminhos, todos sem folha a menos que o Cloudflare exija um toque:
 *  - prova pronta no toque -> sai na hora;
 *  - toque antes de a prova chegar -> o envio espera por ela ate WAIT_MS, com o botao ja em "Enviando";
 *  - o Cloudflare pede interacao, falha, ou a espera estoura -> a folha do envio assume, como antes;
 *  - prova gasta num envio que nao deu certo -> outra e preparada sozinha para a proxima tentativa.
 *
 * O que NAO muda: a prova continua transitoria (nunca vai para rascunho nem diario) e o envio continua
 * pedindo-a pela mesma porta (`requestCaptcha`). Este modulo mora no pedaco do fechamento: quem nao chega
 * ao fechamento com o pedido pronto nao fala com o Cloudflare.
 */
export type CaptchaWarmth = 'idle' | 'wait' | 'ready' | 'ask';
/** Uma prova vale 300 s; a folga cobre o caminho ate o servidor. */
const FRESH_MS = 240_000;
/** Quanto o envio espera por uma prova que ja esta a caminho antes de abrir a folha. */
const WAIT_MS = 5_000;
/** Depois de uma falha (rede, script), uma nova tentativa silenciosa; a segunda falha deixa para a folha. */
const RETRY_MS = 3_000;

let armed: CaptchaDescriptor | null = null;
let key = '';
let token: string | null = null;
let at = 0;
let state: CaptchaWarmth = 'idle';
let failures = 0;
let dispose: (() => void) | null = null;
let again: number | undefined;
const listeners = new Set<() => void>();
const publish = (next: CaptchaWarmth) => { state = next; [...listeners].forEach((listener) => listener()); };
const fresh = () => state === 'ready' && token !== null && Date.now() - at < FRESH_MS;

function clear(): void {
  window.clearTimeout(again); again = undefined;
  dispose?.(); dispose = null; token = null; key = '';
  if (state !== 'idle') publish('idle');
}

function start(descriptor: CaptchaDescriptor): void {
  if (key === descriptor.siteKey && (state === 'wait' || state === 'ask' || fresh())) return;
  clear();
  const mine = descriptor.siteKey;
  key = mine; publish('wait');
  const fail = () => {
    if (key !== mine) return;
    clear(); failures += 1;
    if (failures < 2 && armed?.siteKey === mine) again = window.setTimeout(() => { if (armed?.siteKey === mine) start(armed); }, RETRY_MS);
  };
  void loadTurnstile().then((api) => {
    if (key !== mine || state !== 'wait') return;
    // Um hospedeiro de verdade (com o tamanho do widget), so que transparente e fora do toque: a
    // documentacao nao diz o que acontece com `display: none` ou tamanho zero, entao nao arriscamos.
    const host = document.createElement('div');
    host.setAttribute('aria-hidden', 'true');
    const style = host.style;
    style.position = 'fixed'; style.insetInlineStart = '0'; style.insetBlockEnd = '0'; style.zIndex = '-1';
    style.inlineSize = '300px'; style.blockSize = '65px'; style.opacity = '0'; style.pointerEvents = 'none';
    document.body.append(host);
    const id = api.render(host, {
      sitekey: mine, action: 'checkout', theme: 'auto', size: 'flexible', 'response-field': false,
      appearance: 'interaction-only',
      callback: (proof) => {
        // Depois de pedir um toque (`ask`) o widget ja foi removido: uma resposta atrasada dele nao vira prova.
        if (key !== mine || state === 'ask') return;
        if (!proof || proof.length > 2048) return fail();
        failures = 0; token = proof; at = Date.now(); publish('ready');
      },
      // Pediu um toque: quem mostra o desafio e a folha do envio, no lugar certo e com explicacao.
      'before-interactive-callback': () => { if (key !== mine) return; dispose?.(); dispose = null; token = null; publish('ask'); },
      'error-callback': fail, 'timeout-callback': fail,
      // Vencida, o Turnstile pede outra sozinho; ate ela chegar, nao ha prova pronta.
      'expired-callback': () => { if (key === mine && state === 'ready') { token = null; publish('wait'); } },
    });
    dispose = () => { try { api.remove(id); } catch { /* o widget ja saiu */ } host.remove(); };
  }).catch(fail);
}

/**
 * O fechamento diz quando o pedido esta pronto para enviar (com a chave da loja) e quando deixou de estar
 * (`null`: falta dado, a tela fechou). So ha conversa com o Cloudflare enquanto estiver armado.
 */
export function armCaptcha(descriptor: CaptchaDescriptor | null | undefined): void {
  const next = descriptor && descriptor.provider === 'turnstile' ? descriptor : null;
  if (!next) { armed = null; failures = 0; clear(); return; }
  if (armed?.siteKey !== next.siteKey) failures = 0;
  armed = next;
  if (failures < 2) start(next);
}

/** A prova pronta, UMA vez; se o pedido continua armado, a proxima ja comeca a ser preparada. */
function spend(): string {
  const proof = token!;
  clear();
  if (armed) { const next = armed; again = window.setTimeout(() => { if (armed?.siteKey === next.siteKey) start(next); }, RETRY_MS); }
  return proof;
}

function take(descriptor: CaptchaDescriptor): string | Promise<string | null> | null {
  if (key !== descriptor.siteKey) return null;
  if (fresh()) return spend();
  if (state !== 'wait') return null;
  // A prova esta a caminho: o envio espera por ela em vez de abrir a folha.
  return new Promise((resolve) => {
    // `leave` sai da escuta ANTES de gastar a prova: gastar publica "idle", e essa mesma escuta, ainda
    // inscrita, responderia `null` na frente da prova.
    const leave = () => { window.clearTimeout(timer); listeners.delete(check); };
    const done = (value: string | null) => { leave(); resolve(value); };
    const check = () => { if (key !== descriptor.siteKey) done(null); else if (fresh()) { leave(); resolve(spend()); } else if (state !== 'wait') done(null); };
    const timer = window.setTimeout(() => done(null), WAIT_MS);
    listeners.add(check);
  });
}
setCaptchaTaker(take);

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export function useCaptchaWarmth(): CaptchaWarmth { return useSyncExternalStore(subscribe, () => state, () => 'idle'); }
