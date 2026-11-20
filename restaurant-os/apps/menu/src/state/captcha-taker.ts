import type { CaptchaDescriptor } from './turnstile';

/**
 * O ponto de encontro entre quem PREPARA a prova antes do toque (`captcha-warm.ts`, no pedaco do fechamento)
 * e quem a PEDE no envio (`checkout-captcha.tsx`, na entrada). Sem dependencias, para nenhum dos dois puxar
 * o outro: sem ninguem registrado, o envio abre a folha como sempre.
 *
 * A resposta: a prova pronta (texto), uma promessa quando ela ja esta a caminho (resolve com a prova, ou
 * `null` se nao veio), ou `null` quando nao ha nada preparado.
 */
export type PreparedCaptcha = string | Promise<string | null> | null;
let taker: ((descriptor: CaptchaDescriptor) => PreparedCaptcha) | null = null;
export function setCaptchaTaker(next: typeof taker): void { taker = next; }
export function takePreparedCaptcha(descriptor: CaptchaDescriptor): PreparedCaptcha { return taker ? taker(descriptor) : null; }
