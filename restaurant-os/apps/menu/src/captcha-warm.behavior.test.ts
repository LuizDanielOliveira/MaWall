import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { loadComponent } from '../../web/src/lib/test-support/component-harness.mjs';

/*
 * A VERIFICACAO PREPARADA ANTES DO TOQUE (state/captcha-warm.ts). O que estes testes travam:
 *  - nada e pedido ao Cloudflare enquanto o pedido nao esta pronto (ninguem armou);
 *  - o widget e sempre o "interaction-only" (nada na tela a menos que o Cloudflare exija um toque);
 *  - a prova pronta sai UMA vez; a caminho, o envio espera por ela; pedido de toque, falha ou chave
 *    diferente devolvem `null`, e ai a folha do envio assume como antes.
 */
type Options = {
  sitekey: string; appearance?: string; action: string; 'response-field': boolean;
  callback: (token: string) => void; 'before-interactive-callback'?: () => void;
  'error-callback': () => void; 'expired-callback': () => void;
};
type Prepared = string | Promise<string | null> | null;
let options: Options[] = [];
let removed: string[] = [];
let loads = 0;
let taker: ((descriptor: { provider: string; siteKey: string }) => Prepared) | null = null;
const { armCaptcha } = loadComponent(fileURLToPath(new URL('./state/captcha-warm.ts', import.meta.url)), {
  './turnstile': { loadTurnstile: async () => { loads += 1; return { render: (_host: unknown, input: Options) => { options.push(input); return `id-${options.length}`; }, remove: (id: string) => removed.push(id) }; } },
  './captcha-taker': { setCaptchaTaker: (next: typeof taker) => { taker = next; } },
});
const store = { provider: 'turnstile', siteKey: 'chave-publica' };
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const reset = async () => { armCaptcha(null); await tick(); options = []; removed = []; loads = 0; };

test('nada fala com o Cloudflare antes de o pedido ficar pronto; armado, o widget e o que so aparece se exigir toque', async () => {
  await reset();
  assert.equal(loads, 0);
  assert.equal(taker!(store), null);
  armCaptcha(store); await tick();
  assert.equal(loads, 1); assert.equal(options.length, 1);
  assert.equal(options[0].appearance, 'interaction-only');
  assert.equal(options[0].sitekey, 'chave-publica'); assert.equal(options[0].action, 'checkout'); assert.equal(options[0]['response-field'], false);
  // armar de novo com a mesma chave nao pede um segundo widget
  armCaptcha(store); await tick();
  assert.equal(options.length, 1);
  await reset();
});

test('a prova pronta sai na hora, uma vez so, e o widget que a gerou e removido', async () => {
  await reset();
  armCaptcha(store); await tick();
  options[0].callback('prova-1');
  assert.equal(taker!({ provider: 'turnstile', siteKey: 'outra-chave' }), null, 'chave diferente nao leva a prova');
  assert.equal(taker!(store), 'prova-1');
  assert.deepEqual(removed, ['id-1']);
  assert.equal(taker!(store), null, 'a mesma prova nao sai duas vezes');
  await reset();
});

test('toque antes de a prova chegar: o envio espera por ela em vez de abrir a folha', async () => {
  await reset();
  armCaptcha(store); await tick();
  const waiting = taker!(store);
  assert.ok(waiting instanceof Promise);
  let result: string | null | undefined;
  void (waiting as Promise<string | null>).then((value) => { result = value; });
  await tick();
  assert.equal(result, undefined, 'ainda esperando');
  options[0].callback('prova-que-chegou');
  await tick();
  assert.equal(result, 'prova-que-chegou');
  await reset();
});

test('o Cloudflare pediu um toque, deu erro ou o pedido deixou de estar pronto: nao ha prova, a folha assume', async () => {
  await reset();
  armCaptcha(store); await tick();
  const waiting = taker!(store) as Promise<string | null>;
  options[0]['before-interactive-callback']!();
  assert.equal(await waiting, null, 'quem esperava e liberado para a folha');
  assert.deepEqual(removed, ['id-1'], 'o widget escondido sai: quem mostra o desafio e a folha');
  assert.equal(taker!(store), null);
  options[0].callback('prova-atrasada');
  assert.equal(taker!(store), null, 'uma resposta do widget removido nao vira prova');

  await reset();
  armCaptcha(store); await tick();
  options[0]['error-callback']();
  assert.equal(taker!(store), null);

  await reset();
  armCaptcha(store); await tick();
  options[0].callback('prova-pronta');
  armCaptcha(null);
  assert.equal(taker!(store), null, 'desarmado, a prova pronta e descartada');
  assert.deepEqual(removed, ['id-1']);
  await reset();
});
