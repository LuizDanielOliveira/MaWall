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
        mountSecureFields: () => {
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
