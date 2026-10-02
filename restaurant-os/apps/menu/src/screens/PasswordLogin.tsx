import { useEffect, useRef, useState, type FormEvent } from 'react';
import { apiCustomer, type CustomerSession } from '../api-customer';
import { ShopError } from '../api';
import { maskPhone } from '../format';
import { CaptchaDialog } from '../components/CaptchaDialog';
import { Icon } from '../components/Icon';
import { Sheet } from '../components/Sheet';
import { controllerIdentity, privacyNoticeLines, PRIVACY_NOTICE_VERSION } from '../privacy-notice';
import { deviceMobile } from '../state/device-profile';
import type { CustomerAction } from '../state/customer-action';
import { useShopShell } from '../state/shop-shell';

type Mode = 'login' | 'register' | 'forgot' | 'reset-password' | 'verify-email';
type PendingProfile = { session: CustomerSession; registered: boolean; previousToken: string | undefined; slug: string };
export function PasswordLogin({ action, onActionConsumed, onAuthenticated, allowVisitor = true, checkoutEntry = false }: { action?: CustomerAction | null; onActionConsumed?: () => void; onAuthenticated?: (session: CustomerSession) => void; allowVisitor?: boolean; checkoutEntry?: boolean }) {
  const shell = useShopShell(); const store = shell.store!;
  const [mode, setMode] = useState<Mode>(action?.kind ?? 'login');
  const [phone, setPhone] = useState(shell.customer.phone);
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [marketing, setMarketing] = useState(false);
  const [noticeOpen, setNoticeOpen] = useState(false);
  const [captchaOpen, setCaptchaOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [emailConfirmed, setEmailConfirmed] = useState(false);
  const [pendingProfile, setPendingProfile] = useState<PendingProfile | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const alive = useRef(true); const running = useRef(false);
  const currentToken = useRef(shell.account?.token); currentToken.current = shell.account?.token;
  const currentSlug = useRef(store.slug); currentSlug.current = store.slug;
  useEffect(() => { alive.current = true; title.current?.focus({ preventScroll: true }); return () => { alive.current = false; }; }, []);
  const changeMode = (next: Mode) => { if (next === 'login') onActionConsumed?.(); setMode(next); setPendingProfile(null); setEmailConfirmed(false); setError(null); setFeedback(null); setPassword(''); setConfirmation(''); };
  const blocked = shell.paymentOpen && !shell.accountRecovery;
  const controller = controllerIdentity(store);
  const heading = pendingProfile ? 'Sua conta' : mode === 'register' ? 'Crie sua conta' : mode === 'forgot' ? 'Recupere sua senha' : mode === 'reset-password' ? 'Escolha uma nova senha' : mode === 'verify-email' ? 'Confirme seu e-mail' : 'Entre na sua conta';
  const loadProfile = async (pending: PendingProfile) => {
    const valid = () => alive.current && currentToken.current === pending.previousToken && currentSlug.current === pending.slug;
    if (!valid()) return;
    try {
      const profile = await apiCustomer.me(pending.slug, pending.session.token);
      if (!valid()) return;
      if (profile.customerContextRef !== pending.session.customerContextRef || !profile.phone || !deviceMobile(profile.phone)) throw new Error('Incomplete account profile');
      const authenticated = { ...pending.session, ...profile };
      setPendingProfile(null);
      shell.setAccount(authenticated);
      // A pessoa JA esta conectada (revisao de UX da onda R0, m1): "use seu
      // telefone e sua senha para entrar" mandava entrar quem acabou de entrar.
      // Com cupom escolhido, o que ela teme e perde-lo — a frase diz que nao.
      if (pending.registered) shell.toast('ok', shell.couponCode ? `Conta criada. Seu cupom ${shell.couponCode} continua no pedido.` : 'Conta criada. Você já está conectado.');
      if (onAuthenticated) onAuthenticated(authenticated);
      else shell.goTo({ step: shell.accountRecovery ? 'checkout' : 'account' }, { replace: true });
    } catch (caught) {
      if (!valid()) return;
      if (caught instanceof ShopError && (caught.status === 401 || caught.status === 403)) {
        changeMode('login'); setError('Seu acesso expirou. Entre novamente com seu telefone e sua senha.');
      } else {
        setError('Seu acesso foi confirmado, mas não conseguimos carregar os dados da conta. Tente carregar novamente. Sua sacola continua guardada.');
      }
    }
  };
  const retryProfile = async () => {
    if (!pendingProfile || running.current || blocked) return;
    running.current = true; setBusy(true); setError(null);
    try { await loadProfile(pendingProfile); }
    finally { running.current = false; if (alive.current) setBusy(false); }
  };
  const validate = () => {
    if (mode === 'verify-email') return action?.token ? null : 'Este link é inválido. Solicite outro na sua conta.';
    if (mode !== 'reset-password' && !deviceMobile(phone)) return 'Informe seu celular com DDD e 11 dígitos.';
    if (mode === 'forgot') return null;
    if (mode === 'reset-password' && !action?.token) return 'Este link é inválido. Solicite outro para recuperar sua senha.';
    const passwordLength = Array.from(password).length;
    if (passwordLength < 5 || passwordLength > 128) return 'Use uma senha com 5 a 128 caracteres.';
    if (mode === 'reset-password' && password !== confirmation) return 'As duas senhas precisam ser iguais.';
    return null;
  };
  const run = async (captchaToken = '') => {
    if (running.current || blocked) return;
    running.current = true; setBusy(true); setError(null); setCaptchaOpen(false);
    const previousToken = currentToken.current;
    const requestedSlug = store.slug;
    const valid = () => alive.current && currentToken.current === previousToken && currentSlug.current === requestedSlug;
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
          if (previousToken) { const profile = await apiCustomer.me(store.slug, previousToken).catch(() => null); if (valid() && profile && profile.customerContextRef === shell.account?.customerContextRef) shell.setAccount({ ...shell.account, ...profile, token: previousToken }); }
        }
      } else {
        const session = mode === 'register'
          ? await apiCustomer.registerPassword(store.slug, { phone: deviceMobile(phone)!, password, privacyNoticePresentedVersion: PRIVACY_NOTICE_VERSION, marketingOptIn: marketing, captchaToken })
          : await apiCustomer.loginPassword(store.slug, deviceMobile(phone)!, password, captchaToken);
        if (!valid()) return;
        setPassword(''); setConfirmation('');
        const pending = { session, registered: mode === 'register', previousToken, slug: requestedSlug };
        setPendingProfile(pending);
        await loadProfile(pending);
      }
    } catch (caught) {
      if (!valid()) return;
      const unavailable = caught instanceof ShopError && (caught.status === 503 || caught.status === 404);
      setError(unavailable ? allowVisitor ? 'Este serviço está indisponível agora. Você pode continuar pedindo como visitante.' : 'Este serviço está indisponível agora. Tente novamente em instantes. Sua sacola continua guardada.' : caught instanceof ShopError && caught.status === 429 ? 'Muitas tentativas. Aguarde alguns minutos e tente de novo.' : mode === 'login' ? 'Telefone ou senha não conferem. Tente novamente ou recupere o acesso.' : mode === 'register' ? 'Não foi possível criar a conta. Confira os dados ou entre para recuperar seu acesso.' : 'Não foi possível concluir. O link pode ter expirado; solicite outro.');
    } finally { running.current = false; if (alive.current) setBusy(false); }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault(); if (busy || blocked) return;
    if (pendingProfile) { void retryProfile(); return; }
    const invalid = validate(); if (invalid) { setError(invalid); return; }
    if (mode === 'reset-password' || mode === 'verify-email') { void run(); return; }
    if (!store.captcha || store.captcha.provider !== 'turnstile') { setError('A verificação de acesso está indisponível. Tente novamente em instantes.'); return; }
    setError(null); setCaptchaOpen(true);
  };
  return <main className="shop-entry" id="conteudo-principal">
    <header className="shop-entry__hero"><button type="button" className="shop-entry__back" aria-label="Voltar" disabled={busy} onClick={() => pendingProfile || mode === 'login' ? shell.back() : changeMode('login')}><Icon name="chevron-left" /></button><span className="shop-entry__watermark" aria-hidden="true" data-letter={store.name.trim().charAt(0)} /><span className="shop-entry__mark" aria-hidden="true">{store.name.trim().charAt(0)}</span><h1 ref={title} data-step-title="login" tabIndex={-1}>{heading}</h1><p>{store.network?.name ?? store.name}</p></header>
    <form className="shop-entry__form" onSubmit={submit}>
      {pendingProfile ? <p role="status">Acesso confirmado. {busy ? 'Carregando os dados da sua conta…' : 'Carregue sua conta para continuar de onde parou.'}</p> : <>
      <p>{mode === 'register' ? 'Seu histórico, endereços e pontos acompanham você nesta rede. Use o telefone e a senha para entrar em qualquer aparelho.' : mode === 'forgot' ? 'Informe seu telefone. A recuperação será enviada ao e-mail que você confirmou na conta.' : mode === 'verify-email' ? 'Confirme para usar este e-mail na recuperação da sua conta.' : mode === 'reset-password' ? 'As sessões antigas serão encerradas após a troca.' : checkoutEntry ? shell.couponCode ? `Entre ou crie sua conta para concluir o pedido. Sua sacola e o cupom ${shell.couponCode} continuam aqui. Primeira vez? Toque em Criar uma conta.` : 'Entre ou crie sua conta para concluir o pedido. Sua sacola continua aqui.' : 'Entre com seu telefone e sua senha.'}</p>
      {mode !== 'verify-email' && mode !== 'reset-password' ? <label className="shop-field"><span className="shop-field__label">Celular com DDD</span><input type="tel" autoComplete="tel-national" inputMode="tel" maxLength={22} required disabled={busy} value={maskPhone(phone)} onChange={event => setPhone(event.target.value)} /></label> : null}
      {mode !== 'forgot' && mode !== 'verify-email' ? <label className="shop-field"><span className="shop-field__label">{mode === 'reset-password' ? 'Nova senha' : 'Senha'}</span><input type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required disabled={busy} value={password} onChange={event => setPassword(event.target.value)} /><small>Mínimo de 5 caracteres.</small></label> : null}
      {mode === 'reset-password' ? <label className="shop-field"><span className="shop-field__label">Repita a senha</span><input type="password" autoComplete="new-password" required disabled={busy} value={confirmation} onChange={event => setConfirmation(event.target.value)} /></label> : null}
      {mode === 'register' ? <><p>Usamos seus dados para manter sua conta e atender seus pedidos. Consulte o aviso de privacidade abaixo.</p><label className="shop-check"><input type="checkbox" checked={marketing} disabled={busy} onChange={event => setMarketing(event.target.checked)} /><span>Quero receber novidades e promoções desta rede. Opcional.</span></label></> : null}
      </>}
      {error ? <p role="alert" className="shop-field__error">{error}</p> : null}{feedback ? <p role="status">{feedback}</p> : null}
      {!emailConfirmed ? <button type="submit" className="shop-entry__submit" disabled={busy || blocked}>{busy ? 'Aguarde…' : pendingProfile ? 'Carregar minha conta' : mode === 'login' ? 'Entrar' : mode === 'register' ? 'Criar minha conta' : mode === 'forgot' ? 'Recuperar acesso' : mode === 'reset-password' ? 'Salvar nova senha' : 'Confirmar e-mail'}</button> : <button type="button" className="shop-entry__submit" onClick={() => shell.account ? shell.goTo({ step: 'account' }) : changeMode('login')}>Continuar</button>}
      {mode === 'login' && !pendingProfile ? <><button type="button" className="shop-entry__guest" disabled={busy} onClick={() => changeMode('register')}>Criar uma conta</button><button type="button" className="shop-entry__guest" disabled={busy} onClick={() => changeMode('forgot')}>Esqueci minha senha</button></> : null}
      {allowVisitor && !pendingProfile ? <button type="button" className="shop-entry__guest" disabled={busy || shell.paymentOpen} onClick={() => { shell.setAccount(null); shell.goTo({ step: 'menu' }); }}>Continuar como visitante</button> : null}<button type="button" className="shop-entry__privacy" onClick={() => setNoticeOpen(true)}>Seus dados e privacidade</button>
    </form>
    {captchaOpen && store.captcha ? <Sheet title="Confirme para continuar" onClose={() => setCaptchaOpen(false)}><CaptchaDialog descriptor={store.captcha} action="customer-login" onProof={proof => void run(proof)} onCancel={() => setCaptchaOpen(false)} /></Sheet> : null}
    {noticeOpen ? <Sheet title="Seus dados e privacidade" onClose={() => setNoticeOpen(false)}>{controller ? <ul className="shop-account__privacy">{privacyNoticeLines(controller).map(line => <li key={line}>{line}</li>)}</ul> : null}</Sheet> : null}
  </main>;
}
