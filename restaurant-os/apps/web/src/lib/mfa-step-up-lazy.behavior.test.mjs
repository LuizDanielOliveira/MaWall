import assert from 'node:assert/strict';
import test from 'node:test';
import { React, act, input, loadComponent, mount, waitFor } from './test-support/component-harness.mjs';

function fixture() {
  let request, loads = 0;
  const submissions = [];
  class ApiError extends Error { constructor(message, status, detail) { super(message); this.status = status; this.code = detail.code; } }
  const Modal = ({ children, onClose }) => React.createElement('section', { role: 'dialog' }, children, React.createElement('button', { 'data-close': true, onClick: onClose }, 'Close'));
  const shared = {
    'react-i18next': { useTranslation: () => ({ t: key => key }) },
    '../i18n': { __esModule: true, default: { t: key => key } },
    '../lib/authorization-session': { readAuthenticationTransition: () => [0, 'operator', 1] },
    '../lib/async-auth-error-message': { safeAuthErrorMessage: async () => 'safe error' },
    '../lib/api': { ApiError, api: { mfaStatus: async () => ({ enabled: true }), mfaStepUp: async (...args) => { submissions.push(args); } }, registerMfaStepUpHandler: handler => { request = handler; return () => {}; } },
    '../ui/components': {
      Modal,
      Button: ({ children, variant, ...props }) => React.createElement('button', props, children),
    },
    // O provider importa o Modal do arquivo (fora do barril); o dialogo, do barril.
    '../ui/components/Modal': { Modal },
  };
  const { MfaStepUpProvider } = loadComponent('auth/MfaStepUpProvider.tsx', {
    ...shared,
    get './MfaStepUpDialog'() { loads++; return loadComponent('auth/MfaStepUpDialog.tsx', shared); },
  });
  return { Component: MfaStepUpProvider, request: () => request(), loads: () => loads, submissions };
}

test('step-up carrega UI somente ao abrir, compartilha promessa e confirma o mesmo codigo', async () => {
  const f = fixture();
  const app = await mount(f.Component, { children: 'application' });
  try {
    assert.equal(f.loads(), 0);
    let pending, same;
    await act(async () => { pending = f.request(); same = f.request(); });
    assert.equal(pending, same);
    await waitFor(() => app.element.querySelector('#mfa-step-code'));
    assert.equal(f.loads(), 1);
    await input(app.element.querySelector('#mfa-step-code'), '123456');
    await act(async () => { app.element.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await pending; });
    assert.deepEqual(f.submissions, [['totp', '123456']]);
    await waitFor(() => !app.element.querySelector('[role="dialog"]'));
    assert.equal(app.element.textContent, 'application');
  } finally { await app.unmount(); }
});

test('cancelar e desmontar rejeitam a chamada pendente; reabrir limpa o codigo', async () => {
  const f = fixture();
  const app = await mount(f.Component);
  let rejection;
  await act(async () => { void f.request().catch(error => { rejection = error; }); });
  await waitFor(() => app.element.querySelector('#mfa-step-code'));
  await input(app.element.querySelector('#mfa-step-code'), '123456');
  await act(async () => app.element.querySelector('[data-close]').click());
  assert.equal(rejection.code, 'MFA_STEP_UP_CANCELLED');
  rejection = undefined;
  await act(async () => { void f.request().catch(error => { rejection = error; }); });
  await waitFor(() => app.element.querySelector('#mfa-step-code'));
  assert.equal(app.element.querySelector('#mfa-step-code').value, '');
  await app.unmount();
  assert.equal(rejection.code, 'MFA_STEP_UP_CANCELLED');
  assert.deepEqual(f.submissions, []);
});
