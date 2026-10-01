import { useEffect, useRef, useState, type FormEvent } from 'react';
import { apiCustomer } from '../api-customer';
import { ShopError } from '../api';
import { maskPhone } from '../format';
import { CaptchaDialog } from '../components/CaptchaDialog';
import { Icon } from '../components/Icon';
import { Sheet } from '../components/Sheet';
import { controllerIdentity, privacyNoticeLines, PRIVACY_NOTICE_VERSION } from '../privacy-notice';
import { deviceMobile, phoneEntryPatch } from '../state/device-profile';
import type { CustomerAction } from '../state/customer-action';
import { useShopShell } from '../state/shop-shell';

type Mode = 'login' | 'register' | 'forgot' | 'reset-password' | 'verify-email';
export function PasswordLogin({ action, onActionConsumed }: { action?: CustomerAction | null; onActionConsumed?: () => void }) {
  const shell = useShopShell(); const store = shell.store!;
  const [mode, setMode] = useState<Mode>(action?.kind ?? 'login');
  const [phone, setPhone] = useState(shell.customer.phone);
  const [name, setName] = useState(shell.customer.name);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [privacy, setPrivacy] = useState(false);
  const [marketing, setMarketing] = useState(false);
  const [noticeOpen, setNoticeOpen] = useState(false);
  const [captchaOpen, setCaptchaOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [emailConfirmed, setEmailConfirmed] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const alive = useRef(true); const running = useRef(false);
  const currentToken = useRef(shell.account?.token); currentToken.current = shell.account?.token;
  useEffect(() => { alive.current = true; title.current?.focus({ preventScroll: true }); return () => { alive.current = false; }; }, []);
  const changeMode = (next: Mode) => { if (next === 'login') onActionConsumed?.(); setMode(next); setEmailConfirmed(false); setError(null); setFeedback(null); setPassword(''); setConfirmation(''); };
  const blocked = shell.paymentOpen && !shell.accountRecovery;
  const controller = controllerIdentity(store);
  const heading = mode === 'register' ? 'Crie sua conta' : mode === 'forgot' ? 'Recupere sua senha' : mode === 'reset-password' ? 'Escolha uma nova senha' : mode === 'verify-email' ? 'Confirme seu e-mail' : 'Entre na sua conta';
  const validate = () => {
    if (mode === 'verify-email') return action?.token ? null : 'Este link é inválido. Solicite outro na sua conta.';
    if (mode !== 'reset-password' && !deviceMobile(phone)) return 'Informe seu celular com DDD e 11 dígitos.';
    if (mode === 'forgot') return null;
    if (mode === 'reset-password' && !action?.token) return 'Este link é inválido. Solicite outro para recuperar sua senha.';
    if (password.length < 12 || password.length > 128) return 'Use uma senha com 12 a 128 caracteres.';
    if ((mode === 'register' || mode === 'reset-password') && password !== confirmation) return 'As duas senhas precisam ser iguais.';
    if (mode === 'register' && (!name.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) return 'Informe seu nome e um e-mail válido para recuperar o acesso.';
    if (mode === 'register' && !privacy) return 'Leia e aceite o aviso de privacidade para criar sua conta.';
    return null;
  };
  const run = async (captchaToken = '') => {
    if (running.current || blocked) return;
    running.current = true; setBusy(true); setError(null); setCaptchaOpen(false);
    const previousToken = currentToken.current;
    const valid = () => alive.current && currentToken.current === previousToken;
    try {
      if (mode === 'forgot') {
        await apiCustomer.forgotPassword(store.slug, deviceMobile(phone)!, captchaToken);
        if (valid()) setFeedback('Se existe uma conta com este telefone e e-mail confirmado, enviaremos um link para recuperar o acesso.');
      } else if (mode === 'reset-password') {
        await apiCustomer.resetPassword(store.slug, action!.token!, password);
        if (valid()) { changeMode('login'); setFeedback('Senha atualizada. Entre com seu telefone e sua nova senha.'); }
      } else if (mode === 'verify-email') {
        await apiCustomer.verifyEmail(store.slug, action!.token!);
        if (valid()) {
          onActionConsumed?.();
          setEmailConfirmed(true); setFeedback('E-mail confirmado. Você já pode usá-lo para recuperar seu acesso.');
          if (previousToken) { const profile = await apiCustomer.me(store.slug, previousToken).catch(() => null); if (valid() && profile) shell.setAccount({ ...profile, token: previousToken }); }
        }
      } else {
        const session = mode === 'register'
          ? await apiCustomer.registerPassword(store.slug, { name: name.trim(), phone: deviceMobile(phone)!, email: email.trim(), password, privacyNoticeVersion: PRIVACY_NOTICE_VERSION, marketingOptIn: marketing, captchaToken })
          : await apiCustomer.loginPassword(store.slug, deviceMobile(phone)!, password, captchaToken);
        const profile = await apiCustomer.me(store.slug, session.token).catch(() => null);
        if (!valid()) return;
        if (profile && profile.customerContextRef !== session.customerContextRef) throw new Error('Account identity mismatch');
        setPassword(''); setConfirmation('');
        shell.setAccount(profile ? { ...session, ...profile } : session);
        const contact = phoneEntryPatch(shell.customer, phone, shell.customer.remembered)!;
        shell.updateDeviceProfile({ ...contact, name: session.name ?? contact.name ?? shell.customer.name });
        if (mode === 'register') shell.toast('ok', session.recoveryEmailDelivery === 'SENT' ? 'Conta criada. Confira o e-mail para proteger a recuperação do acesso.' : 'Conta criada. O e-mail de confirmação ainda não foi enviado; tente novamente na Conta.');
        shell.goTo({ step: shell.accountRecovery ? 'checkout' : 'account' }, { replace: true });
      }
    } catch (caught) {
      if (!valid()) return;
      const unavailable = caught instanceof ShopError && (caught.status === 503 || caught.status === 404);
      setError(unavailable ? 'Este serviço está indisponível agora. Você pode continuar pedindo como visitante.' : caught instanceof ShopError && caught.status === 429 ? 'Muitas tentativas. Aguarde alguns minutos e tente de novo.' : mode === 'login' ? 'Telefone ou senha não conferem. Tente novamente ou recupere o acesso.' : mode === 'register' ? 'Não foi possível criar a conta. Confira os dados ou entre para recuperar seu acesso.' : 'Não foi possível concluir. O link pode ter expirado; solicite outro.');
    } finally { running.current = false; if (alive.current) setBusy(false); }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault(); if (busy || blocked) return;
    const invalid = validate(); if (invalid) { setError(invalid); return; }
    if (mode === 'reset-password' || mode === 'verify-email') { void run(); return; }
    if (!store.captcha || store.captcha.provider !== 'turnstile') { setError('A verificação de acesso está indisponível. Tente novamente em instantes.'); return; }
    setError(null); setCaptchaOpen(true);
  };
  return <main className="shop-entry" id="conteudo-principal">
    <header className="shop-entry__hero"><button type="button" className="shop-entry__back" aria-label="Voltar" disabled={busy} onClick={() => mode === 'login' ? shell.back() : changeMode('login')}><Icon name="chevron-left" /></button><span className="shop-entry__watermark" aria-hidden="true" data-letter={store.name.trim().charAt(0)} /><span className="shop-entry__mark" aria-hidden="true">{store.name.trim().charAt(0)}</span><h1 ref={title} data-step-title="login" tabIndex={-1}>{heading}</h1><p>{store.network?.name ?? store.name}</p></header>
    <form className="shop-entry__form" onSubmit={submit}>
      <p>{mode === 'register' ? 'Seu histórico, endereços e pontos acompanham você nesta rede. Use o telefone e a senha para entrar em qualquer aparelho.' : mode === 'forgot' ? 'Informe seu telefone. A recuperação será enviada ao e-mail que você confirmou na conta.' : mode === 'verify-email' ? 'Confirme para usar este e-mail na recuperação da sua conta.' : mode === 'reset-password' ? 'As sessões antigas serão encerradas após a troca.' : 'Entre com seu telefone e sua senha.'}</p>
      {mode === 'register' ? <><label className="shop-field"><span className="shop-field__label">Seu nome</span><input autoComplete="name" maxLength={60} required disabled={busy} value={name} onChange={event => setName(event.target.value)} /></label><label className="shop-field"><span className="shop-field__label">E-mail de recuperação</span><input type="email" autoComplete="email" maxLength={254} required disabled={busy} value={email} onChange={event => setEmail(event.target.value)} /></label></> : null}
      {mode !== 'verify-email' && mode !== 'reset-password' ? <label className="shop-field"><span className="shop-field__label">Celular com DDD</span><input type="tel" autoComplete="tel-national" inputMode="tel" maxLength={22} required disabled={busy} value={maskPhone(phone)} onChange={event => setPhone(event.target.value)} /></label> : null}
      {mode !== 'forgot' && mode !== 'verify-email' ? <label className="shop-field"><span className="shop-field__label">{mode === 'reset-password' ? 'Nova senha' : 'Senha'}</span><input type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={12} maxLength={128} required disabled={busy} value={password} onChange={event => setPassword(event.target.value)} /><small>De 12 a 128 caracteres.</small></label> : null}
      {mode === 'register' || mode === 'reset-password' ? <label className="shop-field"><span className="shop-field__label">Repita a senha</span><input type="password" autoComplete="new-password" minLength={12} maxLength={128} required disabled={busy} value={confirmation} onChange={event => setConfirmation(event.target.value)} /></label> : null}
      {mode === 'register' ? <><label className="shop-check"><input type="checkbox" checked={privacy} disabled={busy} onChange={event => setPrivacy(event.target.checked)} /><span>Li e aceito o aviso de privacidade para minha conta.</span></label><label className="shop-check"><input type="checkbox" checked={marketing} disabled={busy} onChange={event => setMarketing(event.target.checked)} /><span>Quero receber novidades e promoções desta rede. Opcional.</span></label></> : null}
      {error ? <p role="alert" className="shop-field__error">{error}</p> : null}{feedback ? <p role="status">{feedback}</p> : null}
      {!emailConfirmed ? <button type="submit" className="shop-entry__submit" disabled={busy || blocked}>{busy ? 'Aguarde…' : mode === 'login' ? 'Entrar' : mode === 'register' ? 'Criar minha conta' : mode === 'forgot' ? 'Recuperar acesso' : mode === 'reset-password' ? 'Salvar nova senha' : 'Confirmar e-mail'}</button> : <button type="button" className="shop-entry__submit" onClick={() => shell.account ? shell.goTo({ step: 'account' }) : changeMode('login')}>Continuar</button>}
      {mode === 'login' ? <><button type="button" className="shop-entry__guest" disabled={busy} onClick={() => changeMode('register')}>Criar uma conta</button><button type="button" className="shop-entry__guest" disabled={busy} onClick={() => changeMode('forgot')}>Esqueci minha senha</button></> : null}
      <button type="button" className="shop-entry__guest" disabled={busy || shell.paymentOpen} onClick={() => { shell.setAccount(null); shell.goTo({ step: 'menu' }); }}>Continuar como visitante</button><button type="button" className="shop-entry__privacy" onClick={() => setNoticeOpen(true)}>Seus dados e privacidade</button>
    </form>
    {captchaOpen && store.captcha ? <Sheet title="Confirme para continuar" onClose={() => setCaptchaOpen(false)}><CaptchaDialog descriptor={store.captcha} action="customer-login" onProof={proof => void run(proof)} onCancel={() => setCaptchaOpen(false)} /></Sheet> : null}
    {noticeOpen ? <Sheet title="Seus dados e privacidade" onClose={() => setNoticeOpen(false)}>{controller ? <ul className="shop-account__privacy">{privacyNoticeLines(controller).map(line => <li key={line}>{line}</li>)}</ul> : null}</Sheet> : null}
  </main>;
}
