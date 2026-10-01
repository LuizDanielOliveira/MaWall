import { useEffect, useRef, useState, type FormEvent } from 'react';
import { maskPhone } from '../format';
import { controllerIdentity, privacyNoticeLines } from '../privacy-notice';
import { useShopShell } from '../state/shop-shell';
import { deviceMobile, phoneEntryPatch } from '../state/device-profile';
import { tu } from '../strings-account';
import { Icon } from '../components/Icon';
import { Sheet } from '../components/Sheet';
import { CaptchaDialog } from '../components/CaptchaDialog';
import { apiCustomer, type CustomerSession } from '../api-customer';
import { ShopError } from '../api';
import { PRIVACY_NOTICE_VERSION } from '../privacy-notice';
import type { CustomerAction } from '../state/customer-action';
import { PasswordLogin } from './PasswordLogin';

export function LoginScreen({ action, onActionConsumed, onAuthenticated, allowVisitor = true, checkoutEntry = false }: { action?: CustomerAction | null; onActionConsumed?: () => void; onAuthenticated?: (session: CustomerSession) => void; allowVisitor?: boolean; checkoutEntry?: boolean }) {
  const shell = useShopShell();
  return shell.store?.capabilities.customerPasswordLogin ? <PasswordLogin action={action} onActionConsumed={onActionConsumed} onAuthenticated={onAuthenticated} allowVisitor={allowVisitor} checkoutEntry={checkoutEntry} /> : shell.store?.capabilities.customerLogin && shell.store.capabilities.customerOtpLogin !== false ? <VerifiedLogin onAuthenticated={onAuthenticated} allowVisitor={allowVisitor} /> : allowVisitor ? <DeviceProfileEntry /> : <main className="shop-entry" id="conteudo-principal"><section className="shop-entry__form"><h1>Conta indisponível</h1><p>Não foi possível abrir o acesso à conta nesta loja. Tente novamente em instantes.</p><button type="button" className="shop-entry__guest" onClick={shell.back}>Voltar para a sacola</button></section></main>;
}

function VerifiedLogin({ onAuthenticated, allowVisitor }: { onAuthenticated?: (session: CustomerSession) => void; allowVisitor: boolean }) {
  const shell = useShopShell();
  const blockedByPayment = shell.paymentOpen && !shell.accountRecovery;
  const [phone, setPhone] = useState(shell.customer.phone);
  const [challenge, setChallenge] = useState<{ challengeId: string; resendAt: number } | null>(null);
  const [code, setCode] = useState('');
  const [captchaOpen, setCaptchaOpen] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [privacyAccepted, setPrivacyAccepted] = useState(false);
  const [privacyRequired, setPrivacyRequired] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const alive = useRef(true);
  const title = useRef<HTMLHeadingElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  useEffect(() => { alive.current = true; title.current?.focus({ preventScroll: true }); return () => { alive.current = false; }; }, []);
  useEffect(() => { if (!challenge) return; codeRef.current?.focus(); const id = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(id); }, [challenge]);
  const remaining = challenge ? Math.max(0, Math.ceil((challenge.resendAt - now) / 1000)) : 0;
  const controller = controllerIdentity(shell.store);
  const openCaptcha = () => {
    if (busy || blockedByPayment || remaining > 0) return;
    if (!deviceMobile(phone)) { setError(tu.profile.invalidPhone); return; }
    if (!shell.store?.captcha || shell.store.captcha.provider !== 'turnstile') { setError(allowVisitor ? 'O login está sendo preparado. Você pode continuar pedindo sem entrar.' : 'O acesso à conta está indisponível agora. Tente novamente em instantes.'); return; }
    setError(null); setCaptchaOpen(true);
  };
  const requestCode = async (proof: string) => {
    setCaptchaOpen(false); if (!shell.store || busy) return;
    setBusy(true); setError(null);
    try { const response = await apiCustomer.requestOtp(shell.store.slug, deviceMobile(phone)!, proof); if (!alive.current) return;
      setCode(''); setNow(Date.now()); setChallenge({ challengeId: response.challengeId, resendAt: Date.now() + response.resendAfterSeconds * 1000 });
    } catch { if (alive.current) setError('Não foi possível solicitar o código. Tente novamente em instantes.'); }
    finally { if (alive.current) setBusy(false); }
  };
  const verify = async (event: FormEvent) => {
    event.preventDefault(); if (!challenge || !shell.store || busy || blockedByPayment) return;
    if (!/^\d{6}$/.test(code)) { setError('Digite os 6 números do SMS.'); return; }
    setBusy(true); setError(null);
    try {
      const session = await apiCustomer.verifyOtp(shell.store.slug, challenge.challengeId, code, privacyAccepted ? PRIVACY_NOTICE_VERSION : undefined, shell.account?.token);
      if (!alive.current) return;
      shell.setAccount(session);
      const contact = phoneEntryPatch(shell.customer, phone, shell.customer.remembered)!;
      shell.updateDeviceProfile({ ...contact, name: session.name ?? contact.name ?? shell.customer.name });
      try { const profile = await apiCustomer.me(shell.store.slug, session.token); if (!alive.current) return; shell.setAccount({ ...profile, token: session.token }); } catch { /* Login is already verified; the account screen can refresh its profile. */ }
      if (alive.current) {
        if (onAuthenticated) onAuthenticated(session);
        else shell.goTo({ step: shell.accountRecovery ? 'checkout' : 'account' }, { replace: true });
      }
    } catch (caught) {
      if (!alive.current) return;
      if (caught instanceof ShopError && caught.code === 'CUSTOMER_PRIVACY_NOTICE_REQUIRED') { setPrivacyRequired(true); setError('Leia e aceite o aviso de privacidade para criar sua conta.'); }
      else setError(caught instanceof ShopError && caught.status === 429 ? 'Muitas tentativas. Aguarde alguns minutos antes de tentar de novo.' : 'Código inválido ou expirado. Confira o SMS ou solicite outro código.');
    } finally { if (alive.current) setBusy(false); }
  };
  return <main className="shop-entry" id="conteudo-principal">
    <header className="shop-entry__hero"><button type="button" className="shop-entry__back" aria-label="Voltar" disabled={busy} onClick={() => challenge ? (setChallenge(null), setCode(''), setError(null)) : shell.back()}><Icon name="chevron-left" /></button>
      <span className="shop-entry__watermark" aria-hidden="true" data-letter={shell.store?.name.trim().charAt(0) ?? ''} /><span className="shop-entry__mark" aria-hidden="true">{shell.store?.name.trim().charAt(0)}</span>
      <h1 ref={title} data-step-title="login" tabIndex={-1}>{challenge ? 'Confirme seu celular' : 'Sua conta, sempre com você'}</h1><p>{shell.store?.network?.name ?? shell.store?.name}</p>
    </header>
    <form className="shop-entry__form" onSubmit={challenge ? event => void verify(event) : event => { event.preventDefault(); openCaptcha(); }}>
      <h2>{challenge ? 'Qual é o código?' : 'Qual seu celular?'}</h2><p>{challenge ? `Confira as mensagens de ${maskPhone(phone)}. Se recebeu o SMS, digite o código de 6 números.` : 'Receba um código por SMS para entrar ou criar sua conta. Seu histórico e seus endereços acompanham você.'}</p>
      {challenge ? <><label className="shop-field"><span className="shop-field__label">Código de verificação</span><input ref={codeRef} className="shop-entry__code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} disabled={busy} onChange={event => { setCode(event.target.value.replace(/\D/g, '').slice(0, 6)); setError(null); }} /></label>
        <button type="button" className="shop-entry__guest" disabled={busy || remaining > 0} onClick={openCaptcha}>{remaining > 0 ? `Reenviar em ${remaining}s` : 'Reenviar código'}</button>
        <label className="shop-check"><input type="checkbox" checked={privacyAccepted} aria-invalid={privacyRequired && !privacyAccepted || undefined} disabled={busy} onChange={event => setPrivacyAccepted(event.target.checked)} /><span>Li e aceito o aviso de privacidade para minha conta.</span></label>
      </> : <label className="shop-entry__phone"><span>+55</span><span className="shop-sr">Celular</span><input type="tel" inputMode="tel" autoComplete="tel-national" maxLength={22} value={maskPhone(phone)} disabled={busy} placeholder="(11) 90000-0000" onChange={event => { setPhone(event.target.value); setError(null); }} /></label>}
      {error ? <p role="alert" className="shop-field__error">{error}</p> : null}
      <button type="submit" className="shop-entry__submit" disabled={busy || blockedByPayment}>{busy ? 'Aguarde…' : challenge ? 'Entrar na minha conta' : 'Receber código por SMS'}</button>
      {allowVisitor ? <button type="button" className="shop-entry__guest" disabled={busy} onClick={() => shell.goTo({ step: 'menu' })}>Continuar sem entrar</button> : null}
      <button type="button" className="shop-entry__privacy" onClick={() => setPrivacyOpen(true)}>Seus dados e privacidade</button>
    </form>
    {captchaOpen && shell.store?.captcha ? <Sheet title="Confirme para receber o código" onClose={() => setCaptchaOpen(false)}><CaptchaDialog descriptor={shell.store.captcha} action="customer-login" onProof={proof => void requestCode(proof)} onCancel={() => setCaptchaOpen(false)} /></Sheet> : null}
    {privacyOpen ? <Sheet title="Seus dados e privacidade" onClose={() => setPrivacyOpen(false)}>{controller ? <ul className="shop-account__privacy">{privacyNoticeLines(controller).map(line => <li key={line}>{line}</li>)}</ul> : null}</Sheet> : null}
  </main>;
}

function DeviceProfileEntry() {
  const shell = useShopShell();
  const [phone, setPhone] = useState(shell.customer.phone);
  const [remember, setRemember] = useState(shell.customer.remembered);
  const [invalid, setInvalid] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { title.current?.focus({ preventScroll: true }); }, []);
  const controller = controllerIdentity(shell.store);
  const finish = () => {
    const patch = phoneEntryPatch(shell.customer, phone, remember);
    if (!patch || shell.paymentOpen) { setInvalid(true); return; }
    shell.updateDeviceProfile(patch);
    shell.goTo({ step: 'account' }, { replace: true });
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const next = deviceMobile(phone);
    if (!next) { setInvalid(true); return; }
    if (shell.customer.phone && deviceMobile(shell.customer.phone) !== next) setConfirm(true);
    else finish();
  };
  return <main className="shop-entry" id="conteudo-principal">
    <header className="shop-entry__hero">
      <button type="button" className="shop-entry__back" aria-label={tu.profile.back} onClick={shell.back}><Icon name="chevron-left" /></button>
      <span className="shop-entry__watermark" aria-hidden="true" data-letter={shell.store?.name.trim().charAt(0) ?? ''} />
      <span className="shop-entry__mark" aria-hidden="true">{shell.store?.name.trim().charAt(0)}</span>
      <h1 ref={title} data-step-title="login" tabIndex={-1}>{tu.login.title}</h1>
      <p>{shell.store?.name}{shell.store?.branchLabel ? ` · ${shell.store.branchLabel}` : ''}</p>
    </header>
    <form className="shop-entry__form" onSubmit={submit}>
      <h2>{tu.login.question}</h2><p>{tu.login.subtitle}</p>
      <label className="shop-entry__phone"><span>+55</span><span className="shop-sr">{tu.profile.phone}</span>
        <input type="tel" inputMode="tel" autoComplete="tel-national" maxLength={22} value={maskPhone(phone)}
          placeholder="(98) 90000-0000" aria-invalid={invalid || undefined} aria-describedby="entry-phone-hint"
          onChange={(event) => { setPhone(event.target.value); setInvalid(false); }} />
      </label>
      <p id="entry-phone-hint" role={invalid ? 'alert' : undefined}>{invalid ? tu.profile.invalidPhone : tu.profile.local}</p>
      <ul className="shop-entry__benefits"><li><Icon name="check" />{tu.login.address}</li><li><Icon name="check" />{tu.login.history}</li></ul>
      <label className="shop-check"><input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} /><span>{tu.profile.remember}</span></label>
      <p>{tu.profile.memory}</p>
      <button type="submit" className="shop-entry__submit" disabled={shell.paymentOpen}>{tu.login.enter}</button>
      <button type="button" className="shop-entry__guest" onClick={() => shell.goTo({ step: 'menu' })}>{tu.login.guest}</button>
      <button type="button" className="shop-entry__privacy" onClick={() => setPrivacy(true)}>{tu.login.privacy}</button>
    </form>
    {confirm ? <Sheet title={tu.login.changed} onClose={() => setConfirm(false)}><p>{tu.login.changedBody}</p><button type="button" className="shop-action" onClick={finish}>{tu.login.changedConfirm}</button></Sheet> : null}
    {privacy ? <Sheet title={tu.options.privacy} onClose={() => setPrivacy(false)}><p>{tu.profile.local}</p>{controller ? <ul className="shop-account__privacy">{privacyNoticeLines(controller).map((line) => <li key={line}>{line}</li>)}</ul> : null}</Sheet> : null}
  </main>;
}
