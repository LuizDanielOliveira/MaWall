import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

/**
 * O `security.js` NASCE NO FECHAMENTO, COM O NONCE DA PROPRIA RESPOSTA (m5,
 * 02/10/2026). Antes o `serve.mjs` o punha no `<head>` de toda pagina; agora
 * `loadDeviceSession` cria a tag quando o checkout de uma loja com cartao
 * online abre. Estes testes rodam o modulo num DOM de verdade (jsdom, o mesmo
 * do admin) e provam: a tag sai com o nonce lido da politica DESTA resposta e
 * os atributos de antes; sai uma vez so; e sem nonce na politica (preview, dev,
 * politica de outra forma) nada e carregado.
 */
const { JSDOM } = createRequire(new URL('../../web/package.json', import.meta.url))('jsdom');

async function withDocument(csp: string | null, run: (document: Document, load: () => void) => void | Promise<void>) {
  const head = csp === null ? '' : `<meta http-equiv="Content-Security-Policy" content="${csp}">`;
  const dom = new JSDOM(`<!doctype html><html><head>${head}</head><body></body></html>`, { url: 'https://pedir.mawall.com.br/pedir/design/fechar' });
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, writable: true, value: dom.window.document });
  try {
    // Modulo novo a cada caso: o "uma vez por pagina" e estado do modulo.
    const { loadDeviceSession } = await import(`./state/device-session.ts?case=${Math.random()}`);
    await run(dom.window.document, loadDeviceSession);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else Reflect.deleteProperty(globalThis, 'document');
    dom.window.close();
  }
}

const SERVED = "default-src 'self'; script-src 'nonce-q1W2e3R4t5Y6u7I8o9P0aA==' 'self' https://sdk.mercadopago.com https://www.mercadopago.com https://challenges.cloudflare.com; base-uri 'none'";

test('a tag do provedor nasce com o nonce desta resposta e os mesmos atributos de antes', async () => {
  await withDocument(SERVED, (document, load) => {
    load();
    const scripts = [...document.querySelectorAll('script')];
    assert.equal(scripts.length, 1);
    const [script] = scripts;
    assert.equal(script.getAttribute('src'), 'https://www.mercadopago.com/v2/security.js');
    assert.equal(script.nonce, 'q1W2e3R4t5Y6u7I8o9P0aA==');
    assert.equal(script.async, true);
    assert.equal(script.getAttribute('view'), 'checkout');
    assert.equal(script.getAttribute('output'), 'deviceId');
    assert.equal(script.parentElement, document.head);
  });
});

test('uma vez por pagina: reabrir o fechamento nao duplica a coleta', async () => {
  await withDocument(SERVED, (document, load) => {
    load(); load(); load();
    assert.equal(document.querySelectorAll('script').length, 1);
  });
});

test('sem nonce na politica (preview, dev, outra forma) nada e carregado — cobranca sem perfil, como sem o servidor', async () => {
  for (const csp of [null, "default-src 'self'; script-src 'self' https://sdk.mercadopago.com https://challenges.cloudflare.com", "script-src 'nonce-q1W2e3R4t5Y6u7I8o9P0aA==' 'self'"]) {
    await withDocument(csp, (document, load) => {
      load();
      assert.equal(document.querySelectorAll('script').length, 0, String(csp));
    });
  }
});

test('politica reescrita por antivirus (origens na frente do script-src) ainda acha o nonce', async () => {
  // Medido em 02/10/2026 na maquina do gate: o Kaspersky poe as origens dele
  // no comeco do `script-src` do documento. O nonce continua la, so que depois.
  const rewritten = "default-src 'self'; script-src http://gc.kis.v2.scr.kaspersky-labs.com ws://gc.kis.v2.scr.kaspersky-labs.com 'nonce-uodDgzs1cmxIk/Ej3v1OYA==' 'self' https://sdk.mercadopago.com https://www.mercadopago.com https://challenges.cloudflare.com; connect-src 'self'";
  await withDocument(rewritten, (document, load) => {
    load();
    const [script] = [...document.querySelectorAll('script')];
    assert.equal(script?.nonce, 'uodDgzs1cmxIk/Ej3v1OYA==');
  });
  // O nonce de OUTRA diretiva nunca serve: so o do script-src com a origem do provedor.
  await withDocument("script-src 'self' https://sdk.mercadopago.com; style-src 'nonce-q1W2e3R4t5Y6u7I8o9P0aA==' https://www.mercadopago.com", (document, load) => {
    load();
    assert.equal(document.querySelectorAll('script').length, 0);
  });
});
