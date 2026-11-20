import { useEffect, useRef, useState } from 'react';
import { loadTurnstile, type CaptchaDescriptor } from '../state/turnstile';
import { tcap } from '../strings-captcha';
import { Icon } from './Icon';

/** Transient proof. Closing, expiry and a failed script never authorize a command. */
export function CaptchaDialog({ descriptor, onProof, onCancel, action = 'checkout' }: {
  descriptor: CaptchaDescriptor; onProof: (token: string) => void; onCancel: () => void;
  action?: 'checkout' | 'customer-login';
}) {
  const host = useRef<HTMLDivElement>(null);
  const proof = useRef(onProof); proof.current = onProof;
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  useEffect(() => {
    if (descriptor.provider !== 'turnstile') return;
    let active = true;
    let dispose: (() => void) | undefined;
    setStatus('loading');
    void loadTurnstile().then(api => {
      if (!active || !host.current) return;
      const fail = () => { if (active) setStatus('failed'); };
      const id = api.render(host.current, {
        sitekey: descriptor.siteKey, action, theme: 'auto', size: 'flexible', 'response-field': false,
        callback: token => {
          if (!active) return;
          if (!token || token.length > 2048) return fail();
          active = false; proof.current(token);
        },
        'error-callback': fail, 'expired-callback': fail, 'timeout-callback': fail,
      });
      dispose = () => { api.remove(id); };
      if (active) setStatus('ready');
    }).catch(() => { if (active) setStatus('failed'); });
    return () => { active = false; dispose?.(); };
  }, [descriptor.provider, descriptor.siteKey, attempt, action]);
  const bad = status === 'failed' || descriptor.provider !== 'turnstile';
  return <div className={`shop-info__block shop-captcha${bad ? ' is-bad' : ''}`} data-status={status}>
      <span className="shop-captcha__mark" aria-hidden="true"><Icon name={bad ? 'alert' : 'shield'} /></span>
      <p className="shop-captcha__hint">{descriptor.provider === 'turnstile' ? action === 'customer-login' ? 'Confirme para continuar com segurança.' : tcap.hint : tcap.unsupported}</p>
      {descriptor.provider === 'turnstile' ? <>
        <div ref={host} className="shop-captcha__frame" aria-label={tcap.frame} />
        {status === 'loading' ? <p className="shop-captcha__wait" role="status">{tcap.loading}</p> : null}
        {status === 'failed' ? <><p className="shop-captcha__fail" role="alert">{tcap.failed}</p><button type="button" className="shop-btn shop-btn--primary" onClick={() => setAttempt(value => value + 1)}>{tcap.retry}</button></> : null}
      </> : null}
      <button type="button" className="shop-btn shop-btn--ghost" onClick={onCancel}>{action === 'customer-login' ? 'Voltar ao login' : tcap.cancel}</button>
    </div>;
}
