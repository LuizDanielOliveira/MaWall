import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { recoverableLazy } from './lazy-recovery';
import type { CaptchaDescriptor } from './turnstile';
import { PublicErrorBoundary } from '../components/PublicErrorBoundary';
import { Sheet } from '../components/Sheet';
import { tcap } from '../strings-captcha';

const CaptchaDialog = recoverableLazy(() => import('../components/CaptchaDialog'), module => module.CaptchaDialog, 'CaptchaDialog');
/**
 * O CAPTCHA DO ENVIO VEM JUNTO COM A SACOLA (revisao de UX da R1, M7). Era o
 * unico pedaco do envio que ninguem pre-carregava: um deploy no meio do
 * fechamento fazia o "Fazer pedido" cair num 404 do proprio CAPTCHA. Quem
 * chama e o mesmo efeito que pre-carrega o fechamento, so quando a loja pede
 * CAPTCHA. Falha aqui nao e falha: o `recoverableLazy` refaz na montagem.
 */
export function prefetchCaptcha(): void { void import('../components/CaptchaDialog').catch(() => {}); }
export class CaptchaCancelled extends Error { constructor() { super('captcha_cancelled'); } }
type Pending = { id: number; descriptor: CaptchaDescriptor; resolve: (token: string) => void; reject: (error: Error) => void };

/** The existing order coordinator calls this BEFORE markAttempt; no token reaches storage. */
export function useCheckoutCaptcha() {
  const active = useRef<Pending | null>(null);
  const sequence = useRef(0);
  const [pending, setPending] = useState<Pending | null>(null);
  const cancel = useCallback((expected?: Pending) => {
    if (expected && active.current !== expected) return;
    const request = active.current; active.current = null; setPending(null);
    request?.reject(new CaptchaCancelled());
  }, []);
  const request = useCallback((descriptor: CaptchaDescriptor | null | undefined): Promise<string | null> => {
    if (!descriptor) return Promise.resolve(null);
    if (active.current) return Promise.reject(new CaptchaCancelled());
    return new Promise((resolve, reject) => {
      const value = { id: ++sequence.current, descriptor, resolve, reject }; active.current = value; setPending(value);
    });
  }, []);
  useEffect(() => () => { active.current?.reject(new CaptchaCancelled()); active.current = null; }, []);
  const accept = useCallback((expected: Pending, token: string) => {
    if (active.current !== expected) return;
    active.current = null; setPending(null); expected.resolve(token);
  }, []);
  return {
    request, cancel, pending: pending !== null,
    dialog: pending ? <Sheet key={pending.id} title={tcap.title} onClose={() => cancel(pending)}>
      <PublicErrorBoundary surface="public-captcha" resetKey={String(pending.id)}>
      <Suspense fallback={<p role="status">{tcap.loading}</p>}>
        <CaptchaDialog key={pending.id} descriptor={pending.descriptor} onProof={token => accept(pending, token)} onCancel={() => cancel(pending)} />
      </Suspense>
    </PublicErrorBoundary></Sheet> : null,
  };
}
