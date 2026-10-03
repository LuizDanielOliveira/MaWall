import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  React, act, input, loadComponent, mount,
} from '../../web/src/lib/test-support/component-harness.mjs';

const sealed = {
  token: 'local-test-token', paymentMethodId: 'visa', installments: 1,
};

async function preparedForm() {
  let preparations = 0;
  let mounts = 0;
  let destroys = 0;
  const { CardPaymentForm } = loadComponent(
    fileURLToPath(new URL('./components/CardPaymentForm.tsx', import.meta.url)),
    {
      '../state/card-tokenization': {
        loadCardSdk: async () => class LocalSdk {},
        createCardSdk: () => ({}),
        mountSecureFields: (_sdk, _placeholders, _onBin, onFeedback) => {
          for (const kind of ["cardNumber", "expirationDate", "securityCode"]) onFeedback?.(kind, { valid: true });
          mounts += 1;
          return { bin: () => '411111', destroy: () => { destroys += 1; } };
        },
        resolvePaymentMethod: async () => null,
        prepareCardPayment: () => {
          preparations += 1;
          return Promise.resolve({ ok: true, sealed });
        },
        SECURE_FIELD_IDS: {
          cardNumber: 'test-card-number', expirationDate: 'test-card-expiry',
          securityCode: 'test-card-security',
        },
      },
    },
  );
  const ref = React.createRef();
  const props = {
    ref, disabled: false, totalCents: 1000, currency: 'BRL', locale: 'pt-BR',
    policy: { offered: true, provider: 'mercadopago', publicKey: 'TEST-PUBLIC-KEY',
      maxInstallments: 1, minInstallmentCents: 0 },
  };
  const screen = await mount(CardPaymentForm, props);
  await input(screen.element.querySelector('input[autocomplete="cc-name"]'), 'Cliente Teste');
  await input(screen.element.querySelector('input[inputmode="numeric"]'), '11144477735');
  await screen.render({ ...props, disabled: true });
  await act(async () => {
    assert.deepEqual(await ref.current.seal(), sealed);
  });
  return { screen, props, counts: () => ({ preparations, mounts, destroys }) };
}

test('recusa do pedido remove o status de preparação ao liberar o formulário', async () => {
  const { screen, props, counts } = await preparedForm();
  try {
    assert.ok(screen.element.querySelector('.shop-cardpay__status'),
      'existe feedback enquanto o pai aguarda a resposta do pedido');
    // O checkout mantém o formulário montado e libera disabled no finally de
    // uma recusa HTTP 402. Nenhuma resposta financeira é inferida pelo cartão.
    await screen.render({ ...props, disabled: false });
    assert.equal(Boolean(screen.element.querySelector('.shop-cardpay__status')), false,
      'a recusa não pode conviver com um aviso antigo de confirmação/envio');
    const holder = screen.element.querySelector('input[autocomplete="cc-name"]') as HTMLInputElement;
    assert.equal(holder.disabled, false);
    assert.equal(holder.value, 'Cliente Teste');
    await input(holder, 'Cliente Corrigido');
    assert.equal(holder.value, 'Cliente Corrigido');
    assert.equal(Boolean(screen.element.querySelector('.shop-cardpay__status')), false);
    assert.deepEqual(counts(), { preparations: 1, mounts: 1, destroys: 0 },
      'desbloquear e editar não tokeniza novamente nem remonta os campos seguros');
  } finally {
    await screen.unmount();
  }
  assert.equal(counts().destroys, 1);
});

test('token preparado apresenta espera neutra, sem anunciar aprovação financeira', async () => {
  const { screen } = await preparedForm();
  try {
    const status = screen.element.querySelector('.shop-cardpay__status');
    assert.equal(status?.getAttribute('role'), 'status');
    assert.match(status?.textContent ?? '',
      /Dados do cartão preparados\. Aguardando confirmação do pagamento\./);
    assert.equal(status?.classList.contains('is-ok'), false);
    assert.equal((screen.element.querySelector('input[autocomplete="cc-name"]') as HTMLInputElement).disabled, true);
  } finally {
    await screen.unmount();
  }
});


test('card choices follow the header and precede the 3D form without remounting secure fields', async () => {
  const { screen, props, counts } = await preparedForm();
  const choices = React.createElement('div', { 'data-card-choices': true }, 'Visa ···· 4821');
  const footer = React.createElement('div', { 'data-card-footer': true }, 'Salvar cartão');
  try {
    await screen.render({ ...props, disabled: false, experience: true, cardPage: true, cardChoices: choices, cardFooter: footer });
    const nodes = [...screen.element.querySelector('.shop-cardpay').children];
    assert.ok(nodes.findIndex(node => node.matches('.shop-cardpay__page-head')) < nodes.findIndex(node => node.matches('[data-card-choices]')));
    assert.ok(nodes.findIndex(node => node.matches('[data-card-choices]')) < nodes.findIndex(node => node.matches('.shop-cardpay__editor')));
    const footerElement = screen.element.querySelector('[data-card-footer]');
    assert.ok(footerElement.compareDocumentPosition(screen.element.querySelector('.shop-cardpay__secure')) & window.Node.DOCUMENT_POSITION_FOLLOWING);
    assert.ok(screen.element.querySelector('.shop-cardpay__secure').compareDocumentPosition(screen.element.querySelector('.shop-cardpay__confirm')) & window.Node.DOCUMENT_POSITION_FOLLOWING);
    assert.equal(screen.element.querySelector('input[autocomplete="cc-name"]').value, 'Cliente Teste');
    await screen.render({ ...props, disabled: false, experience: true, cardPage: false, cardChoices: choices });
    assert.equal(screen.element.querySelector('[data-card-choices]'), null);
    assert.deepEqual(counts(), { preparations: 1, mounts: 1, destroys: 0 });
  } finally { await screen.unmount(); }
});


test('new card requires all provider fields; status projection and CVV focus never tokenize', async () => {
  let feedback; let binChanged; let preparations = 0; let mounts = 0; const ready: boolean[] = [];
  const { CardPaymentForm } = loadComponent(fileURLToPath(new URL('./components/CardPaymentForm.tsx', import.meta.url)), {
    '../state/card-tokenization': {
      loadCardSdk: async () => class {}, createCardSdk: () => ({}),
      mountSecureFields: (_sdk, _p, onBin, notify) => { binChanged = onBin; feedback = notify; mounts++; return { bin: () => '411111', destroy() {} }; },
      resolvePaymentMethod: async () => ({ paymentMethodId: 'master' }), prepareCardPayment: async () => { preparations++; return { ok: true, sealed }; },
      SECURE_FIELD_IDS: {cardNumber:'feedback-number',expirationDate:'feedback-expiry',securityCode:'feedback-cvv'},
    },
  });
  const props = { policy: {offered:true,provider:'mercadopago',publicKey:'TEST',maxInstallments:1,minInstallmentCents:0}, totalCents:1000,currency:'BRL',locale:'pt-BR',experience:true,cardPage:true,onPreparedChange:value=>ready.push(value),onCardPageChange() {} };
  const screen = await mount(CardPaymentForm, props);
  try {
    await input(screen.element.querySelector('input[autocomplete="cc-name"]'), 'Cliente Teste');
    await input(screen.element.querySelector('input[inputmode="numeric"]'), '11144477735');
    const confirm = screen.element.querySelector('.shop-cardpay__confirm') as HTMLButtonElement;
    assert.equal(confirm.disabled,true);
    await act(async () => { feedback('cardNumber',{valid:true}); feedback('expirationDate',{valid:true}); });
    assert.equal(confirm.disabled,true,'CVV still missing');
    await act(async () => { feedback('securityCode',{valid:true,focused:true}); });
    assert.equal(confirm.disabled,false); assert.equal(screen.element.querySelector('.shop-cardpay__preview-card').getAttribute('aria-pressed'),'true');
    assert.match(screen.element.querySelector('.shop-cardpay__preview-expiry').textContent,/••\/••/);
    const holder=screen.element.querySelector('input[autocomplete="cc-name"]');
    assert.equal(holder.getAttribute('inputmode'), 'text');
    assert.equal(screen.element.querySelector('input[inputmode="numeric"]').getAttribute('autocomplete'), 'off');
    assert.equal(screen.element.querySelector('input[type="email"]').getAttribute('inputmode'), 'email');
    assert.equal(screen.element.querySelector('input[type="email"]').hasAttribute('required'), false);
    await act(async () => { binChanged('411111'); });
    assert.ok(screen.element.querySelector('.shop-cardpay__preview-top [data-payment-brand="master"]'));
    assert.match(screen.element.querySelector('.shop-cardpay__preview-holder').textContent, /CLIENTE TESTE/);
    assert.equal(screen.element.querySelector('.shop-cardpay__preview-number').textContent, '•••• •••• •••• ••••');
    assert.ok(holder.compareDocumentPosition(screen.element.querySelector('#feedback-expiry')) & window.Node.DOCUMENT_POSITION_FOLLOWING);
    await act(async () => { confirm.click(); }); assert.equal(ready.at(-1),true);
    await act(async () => { feedback('cardNumber',{valid:false}); }); assert.equal(ready.at(-1),false);
    assert.equal(confirm.disabled,true); assert.equal(preparations,0); assert.equal(mounts,1);
    assert.equal(screen.element.textContent.includes('411111'),false);
  } finally { await screen.unmount(); }
});

test('m3: SDK em silencio (sem validityChange) libera o Confirmar 1,5 s depois da ultima edicao; um "invalido" explicito continua mandando', async () => {
  let feedback; let preparations = 0; const ready: boolean[] = [];
  const { CardPaymentForm } = loadComponent(fileURLToPath(new URL('./components/CardPaymentForm.tsx', import.meta.url)), {
    '../state/card-tokenization': {
      loadCardSdk: async () => class {}, createCardSdk: () => ({}),
      mountSecureFields: (_sdk, _p, _onBin, notify) => { feedback = notify; return { bin: () => '411111', destroy() {} }; },
      resolvePaymentMethod: async () => null, prepareCardPayment: async () => { preparations++; return { ok: true, sealed }; },
      SECURE_FIELD_IDS: {cardNumber:'silent-number',expirationDate:'silent-expiry',securityCode:'silent-cvv'},
    },
  });
  const props = { policy: {offered:true,provider:'mercadopago',publicKey:'TEST',maxInstallments:1,minInstallmentCents:0}, totalCents:1000,currency:'BRL',locale:'pt-BR',experience:true,cardPage:true,onPreparedChange:value=>ready.push(value),onCardPageChange() {} };
  const screen = await mount(CardPaymentForm, props);
  const wait = (ms: number) => act(async () => { await new Promise(done => setTimeout(done, ms)); });
  try {
    await input(screen.element.querySelector('input[autocomplete="cc-name"]'), 'Cliente Teste');
    await input(screen.element.querySelector('input[inputmode="numeric"]'), '11144477735');
    const confirm = screen.element.querySelector('.shop-cardpay__confirm') as HTMLButtonElement;
    // O SDK so diz "mudou" (change), nunca "valido" (validityChange).
    await act(async () => { feedback('cardNumber',{edited:true}); feedback('expirationDate',{edited:true}); });
    await wait(1_700);
    assert.equal(confirm.disabled, true, 'campo NAO editado continua faltando, mesmo em silencio');
    await act(async () => { feedback('securityCode',{edited:true}); });
    assert.equal(confirm.disabled, true, 'antes de 1,5 s da ultima tecla, ainda espera o veredito do SDK');
    await wait(1_700);
    assert.equal(confirm.disabled, false, 'silencio do SDK nao prende o cliente: quem julga e o createCardToken');
    assert.equal(screen.element.querySelector('.shop-field__error'), null, 'sem o aviso de campos incompletos');
    await act(async () => { confirm.click(); }); assert.equal(ready.at(-1), true);
    assert.equal(preparations, 0, 'Confirmar nunca tokeniza: o token sai no Pagar');
    // Um "nao" explicito do SDK vence o atalho.
    await act(async () => { feedback('expirationDate',{valid:false}); });
    assert.equal(confirm.disabled, true); assert.equal(ready.at(-1), false);
  } finally { await screen.unmount(); }
});

test('m-B (pagamento R1+R2): o SDK que JA emitiu validityChange nao ganha o atalho do silencio nos outros campos', async () => {
  let feedback; const ready: boolean[] = [];
  const { CardPaymentForm } = loadComponent(fileURLToPath(new URL('./components/CardPaymentForm.tsx', import.meta.url)), {
    '../state/card-tokenization': {
      loadCardSdk: async () => class {}, createCardSdk: () => ({}),
      mountSecureFields: (_sdk, _p, _onBin, notify) => { feedback = notify; return { bin: () => '411111', destroy() {} }; },
      resolvePaymentMethod: async () => null, prepareCardPayment: async () => ({ ok: true, sealed }),
      SECURE_FIELD_IDS: {cardNumber:'spoke-number',expirationDate:'spoke-expiry',securityCode:'spoke-cvv'},
    },
  });
  const props = { policy: {offered:true,provider:'mercadopago',publicKey:'TEST',maxInstallments:1,minInstallmentCents:0}, totalCents:1000,currency:'BRL',locale:'pt-BR',experience:true,cardPage:true,onPreparedChange:value=>ready.push(value),onCardPageChange() {} };
  const screen = await mount(CardPaymentForm, props);
  const wait = (ms: number) => act(async () => { await new Promise(done => setTimeout(done, ms)); });
  try {
    await input(screen.element.querySelector('input[autocomplete="cc-name"]'), 'Cliente Teste');
    await input(screen.element.querySelector('input[inputmode="numeric"]'), '11144477735');
    const confirm = screen.element.querySelector('.shop-cardpay__confirm') as HTMLButtonElement;
    // O SDK FALA: julgou a validade (o CVV valido). O numero e a validade foram
    // so editados — o numero pela metade, sem veredito ainda.
    await act(async () => { feedback('securityCode',{valid:true,edited:true}); feedback('cardNumber',{edited:true}); feedback('expirationDate',{edited:true}); });
    await wait(1_700);
    assert.equal(confirm.disabled, true, 'sem veredito de um SDK que valida = ainda nao valido, nunca "pronto"');
    assert.equal(ready.includes(true), false);
  } finally { await screen.unmount(); }
});
