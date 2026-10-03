import { useEffect, useRef, useState, type FormEvent, type RefObject } from 'react';
import { apiCustomer, type CustomerSession } from '../api-customer';
import { ShopError, type Store } from '../api';
import { maskPhone } from '../format';
import { CaptchaDialog } from '../components/CaptchaDialog';
import { Icon } from '../components/Icon';
import { Sheet } from '../components/Sheet';
import { StoreContact } from '../components/StoreContact';
import { StoreMark } from '../components/StoreIdentity';
import { PrivacyNotice } from '../components/PrivacyNotice';
import { controllerIdentity, PRIVACY_NOTICE_VERSION } from '../privacy-notice';
import { deviceMobile } from '../state/device-profile';
import { isPasswordTooCommonCode, passwordTooCommon, PASSWORD_TOO_COMMON_MESSAGE } from '../state/password-rules';
import type { CustomerAction } from '../state/customer-action';
import { useShopShell } from '../state/shop-shell';
import { tu } from '../strings-account';

type Mode = 'login' | 'register' | 'forgot' | 'reset-password' | 'verify-email';
type PendingProfile = { session: CustomerSession; registered: boolean; previousToken: string | undefined; slug: string; reset?: boolean };

/**
 * O WHATSAPP DA LOJA, so quando o telefone publicado e um CELULAR.
 *
 * O perfil publico tem um telefone so (`contactPhone`). Celular brasileiro
 * (DDD + 9 + oito digitos) quase sempre e o WhatsApp do restaurante; fixo
 * nunca e — um link `wa.me` para um fixo abre uma conversa que ninguem le.
 * A mensagem ja vai escrita (a pessoa confere antes de enviar) e diz o que a
 * loja precisa para ajudar: que e esquecimento de senha (ou o link que venceu),
 * sem e-mail, e o celular da conta, para o atendente achar a conta no painel e
 * gerar o link de "redefinir acesso".
 */
function whatsappHref(store: Store, phone: string, expired: boolean): string | null {
  const digits = (store.contactPhone ?? '').replace(/\D/g, '').replace(/^55(?=\d{11}$)/, '');
  if (!/^[1-9]\d9\d{8}$/.test(digits)) return null;
  const mine = deviceMobile(phone);
  const text = `Olá! ${expired ? 'O link para criar a senha nova da minha conta' : 'Esqueci a senha da minha conta'} na loja online da ${store.name} ${expired ? 'expirou' : 'e não tenho e-mail cadastrado'}.${mine ? ` Meu celular é ${maskPhone(mine)}.` : ''} Pode me enviar ${expired ? 'outro' : 'um link para criar uma senha nova'}?`;
  return `https://wa.me/55${digits}?text=${encodeURIComponent(text)}`;
}

/**
 * O TOPO DA ENTRADA, igual para as duas portas (senha e perfil neste aparelho).
 *
 * A lei (L:901-906) desenha o LOGO da loja num circulo branco de 60 px sobre o
 * degrade da marca, e embaixo "Rede · Filial". A entrada desenhava a inicial
 * propria e so o nome da rede (m29): quem tem duas filiais nao sabia em qual
 * estava entrando. Agora e a mesma `StoreMark` da home (logo, ou as iniciais no
 * campo de cor quando a loja nao tem logo) e o rotulo da filial que o dono
 * preenche na aba Loja publica.
 */
export function EntryHero({ store, heading, titleRef, backLabel, backDisabled, onBack }: { store: Store; heading: string; titleRef: RefObject<HTMLHeadingElement | null>; backLabel: string; backDisabled?: boolean; onBack: () => void }) {
  return <header className="shop-entry__hero"><button type="button" className="shop-entry__back" aria-label={backLabel} disabled={backDisabled} onClick={onBack}><Icon name="chevron-left" /></button><span className="shop-entry__watermark" aria-hidden="true" data-letter={store.name.trim().charAt(0)} /><StoreMark store={store} /><h1 ref={titleRef} data-step-title="login" tabIndex={-1}>{heading}</h1><p>{(store.network?.name ?? store.name) + (store.branchLabel ? ` · ${store.branchLabel}` : '')}</p></header>;
}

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
  /** O erro e da SENHA: sai colado ao campo, que fica marcado (UX da R1, m2). */
  const [passwordError, setPasswordError] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [emailConfirmed, setEmailConfirmed] = useState(false);
  const [pendingProfile, setPendingProfile] = useState<PendingProfile | null>(null);
  /** O servidor disse que o link de senha nova nao vale mais (vencido ou usado). */
  const [linkRefused, setLinkRefused] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const message = useRef<HTMLParagraphElement>(null);
  const passwordField = useRef<HTMLInputElement>(null);
  const alive = useRef(true); const running = useRef(false);
  const currentToken = useRef(shell.account?.token); currentToken.current = shell.account?.token;
  const currentSlug = useRef(store.slug); currentSlug.current = store.slug;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  /*
   * O FOCO NUNCA CAI NO <body> (revisao de UX da R1, m1). Cada troca de modo
   * ("Esqueci minha senha", voltar ao "Entrar") leva o foco ao titulo novo, que
   * o leitor de tela anuncia; uma recusa da senha leva o foco ao campo dela; e
   * qualquer outra frase que chega depois de um botao sumir (o CAPTCHA fechou,
   * o "Enviar" desmontou) resgata o foco que ficou solto.
   */
  useEffect(() => { title.current?.focus({ preventScroll: true }); }, [mode]);
  useEffect(() => { if (passwordError) passwordField.current?.focus(); else if (document.activeElement === document.body) message.current?.focus({ preventScroll: true }); }, [error, feedback, passwordError]);
  const changeMode = (next: Mode) => { if (next === 'login') onActionConsumed?.(); setMode(next); setPendingProfile(null); setEmailConfirmed(false); setError(null); setPasswordError(false); setFeedback(null); setPassword(''); setConfirmation(''); };
  const blocked = shell.paymentOpen && !shell.accountRecovery;
  const controller = controllerIdentity(store);
  const captchaReady = store.captcha?.provider === 'turnstile';
  /*
   * O LINK DE SENHA NOVA QUE NAO VALE MAIS (revisao de UX da R1, M4). Dura 30
   * minutos e serve uma vez: quem pede ajuda a noite e abre de manha cai aqui —
   * e o caminho provavel, nao o raro. Antes era beco: a frase mandava pedir
   * "pelo e-mail" a quem, por definicao, nao tem e-mail, e o botao principal
   * continuava "Salvar nova senha", que falhava de novo. Agora a tela diz o que
   * houve e oferece a saida certa para a origem do link: o da LOJA leva ao
   * WhatsApp/telefone da loja com a mensagem pronta; o do E-MAIL pede outro
   * pelo "Esqueci minha senha". O link truncado e reconhecido ja na chegada.
   */
  const deadLink = mode === 'reset-password' && (!action?.token || linkRefused);
  const heading = pendingProfile ? 'Sua conta' : mode === 'register' ? 'Crie sua conta' : mode === 'forgot' ? 'Recupere sua senha' : deadLink ? 'Este link não vale mais' : mode === 'reset-password' ? 'Escolha uma nova senha' : mode === 'verify-email' ? 'Confirme seu e-mail' : 'Entre na sua conta';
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
      // Senha nova pelo link (X9): a pessoa nao precisa "entrar de novo" —
      // ela ja entrou, e os pontos e pedidos continuam na conta.
      if (pending.reset) shell.toast('ok', 'Senha nova salva. Você já está conectado e seus pontos continuam na conta.');
      if (onAuthenticated) onAuthenticated(authenticated);
      else shell.goTo({ step: shell.accountRecovery ? 'checkout' : 'account' }, { replace: true });
    } catch (caught) {
      if (!valid()) return;
      if (caught instanceof ShopError && (caught.status === 401 || caught.status === 403)) {
        changeMode('login'); setError('Seu acesso expirou. Entre novamente com seu telefone e sua senha.');
      } else {
        setError('Acesso confirmado, mas a conta não carregou. Tente de novo.');
      }
    }
  };
  const retryProfile = async () => {
    if (!pendingProfile || running.current || blocked) return;
    running.current = true; setBusy(true); setError(null);
    try { await loadProfile(pendingProfile); }
    finally { running.current = false; if (alive.current) setBusy(false); }
  };
  /** A recusa local: a frase e, quando o problema e a senha, a marca no campo. */
  const validate = (): [string, boolean] | null => {
    if (mode === 'verify-email') return action?.token ? null : ['Este link é inválido. Solicite outro na sua conta.', false];
    if (!deviceMobile(phone)) return ['Informe seu celular com DDD e 11 dígitos.', false];
    if (mode === 'forgot') return null;
    const passwordLength = Array.from(password).length;
    if (passwordLength < 5 || passwordLength > 128) return ['Use uma senha com 5 a 128 caracteres.', true];
    // X7: so senha NOVA passa pelo espelho da regra — quem entra com uma
    // senha antiga fraca precisa conseguir entrar para troca-la.
    if (mode !== 'login' && passwordTooCommon(password, phone)) return [PASSWORD_TOO_COMMON_MESSAGE, true];
    if (mode === 'reset-password' && password !== confirmation) return ['As duas senhas precisam ser iguais.', false];
    return null;
  };
  const run = async (captchaToken = '') => {
    if (running.current || blocked) return;
    running.current = true; setBusy(true); setError(null); setPasswordError(false); setCaptchaOpen(false);
    const previousToken = currentToken.current;
    const requestedSlug = store.slug;
    const valid = () => alive.current && currentToken.current === previousToken && currentSlug.current === requestedSlug;
    let resetDone = false;
    try {
      if (mode === 'forgot') {
        await apiCustomer.forgotPassword(store.slug, deviceMobile(phone)!, captchaToken);
        if (valid()) setFeedback('Se houver e-mail confirmado, enviamos um link. Não chegou? Fale com a loja.');
      } else if (mode === 'verify-email') {
        await apiCustomer.verifyEmail(store.slug, action!.token!);
        if (valid()) {
          onActionConsumed?.();
          setEmailConfirmed(true); setFeedback('E-mail confirmado. Você já pode usá-lo para recuperar seu acesso.');
          if (previousToken) { const profile = await apiCustomer.me(store.slug, previousToken).catch(() => null); if (valid() && profile && profile.customerContextRef === shell.account?.customerContextRef) shell.setAccount({ ...shell.account, ...profile, token: previousToken }); }
        }
      } else {
        /*
         * SENHA NOVA PELO LINK (#redefinir= da loja, ou o do e-mail) E JA
         * ENTRA (X9, 02/10/2026). O link e de uso unico e so serve a rota de
         * troca; entrar e outra porta (a ponte do cookie, com CAPTCHA), entao
         * a tela faz as duas em sequencia com o MESMO toque: troca a senha e,
         * com o telefone e a senha que a pessoa acabou de digitar, entra. Sem
         * CAPTCHA configurado, so troca e devolve o "Entrar" preenchido.
         */
        if (mode === 'reset-password') {
          await apiCustomer.resetPassword(store.slug, action!.token!, password);
          resetDone = true; onActionConsumed?.();
          if (!captchaToken) { if (valid()) { const kept = phone; changeMode('login'); setPhone(kept); setFeedback('Senha atualizada. Entre com seu telefone e sua nova senha.'); } return; }
        }
        const session = mode === 'register'
          ? await apiCustomer.registerPassword(store.slug, { phone: deviceMobile(phone)!, password, privacyNoticePresentedVersion: PRIVACY_NOTICE_VERSION, marketingOptIn: marketing, captchaToken })
          : await apiCustomer.loginPassword(store.slug, deviceMobile(phone)!, password, captchaToken);
        if (!valid()) return;
        setPassword(''); setConfirmation('');
        const pending = { session, registered: mode === 'register', previousToken, slug: requestedSlug, reset: resetDone };
        setPendingProfile(pending);
        await loadProfile(pending);
      }
    } catch (caught) {
      if (!valid()) return;
      if (resetDone) {
        // A senha JA mudou; so a entrada falhou (telefone diferente do da
        // conta, CAPTCHA, rede). O link morreu — mandar pedir outro seria
        // mentira. A pessoa entra com a senha nova pelo "Entrar" de sempre.
        const kept = phone; changeMode('login'); setPhone(kept);
        setFeedback('Senha atualizada. Confira o telefone da conta e entre com a senha nova.');
        return;
      }
      const tooCommon = caught instanceof ShopError && isPasswordTooCommonCode(caught.code);
      // O link venceu ou ja foi usado (400 da rota de troca que nao e a senha
      // fraca — `CUSTOMER_AUTH_TOKEN_INVALID`): a tela troca para a saida certa (M4).
      if (mode === 'reset-password' && caught instanceof ShopError && caught.status === 400 && !tooCommon) { setLinkRefused(true); return; }
      const unavailable = caught instanceof ShopError && (caught.status === 503 || caught.status === 404);
      setPasswordError(tooCommon);
      setError(tooCommon && caught instanceof ShopError ? caught.userMessage ?? PASSWORD_TOO_COMMON_MESSAGE
        : unavailable ? allowVisitor ? 'Serviço indisponível. Você pode pedir como visitante.' : 'Serviço indisponível. Tente em instantes; a sacola continua guardada.'
        : caught instanceof ShopError && caught.status === 429 ? 'Muitas tentativas. Aguarde alguns minutos e tente de novo.'
        : mode === 'login' ? 'Telefone ou senha não conferem. Tente novamente ou recupere o acesso.'
        : mode === 'register' ? 'Não deu para criar a conta. Confira os dados ou entre para recuperar o acesso.'
        : mode === 'reset-password' ? 'Não foi possível salvar a senha agora. Tente de novo em instantes.'
        : 'Não foi possível concluir. O link pode ter expirado; solicite outro.');
    } finally { running.current = false; if (alive.current) setBusy(false); }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault(); if (busy || blocked || deadLink) return;
    if (pendingProfile) { void retryProfile(); return; }
    const invalid = validate(); if (invalid) { setError(invalid[0]); setPasswordError(invalid[1]); return; }
    if (mode === 'verify-email' || mode === 'reset-password' && !captchaReady) { void run(); return; }
    if (!captchaReady) { setError('A verificação de acesso está indisponível. Tente novamente em instantes.'); return; }
    setError(null); setPasswordError(false); setCaptchaOpen(true);
  };
  const helpOpen = mode === 'forgot' || deadLink && action?.store === true;
  const whatsapp = helpOpen ? whatsappHref(store, phone, deadLink) : null;
  const general = error && !passwordError ? error : null;
  return <main className="shop-entry" id="conteudo-principal">
    {/* Na troca de senha pelo link, "Voltar" leva ao cardapio SEM gastar o link
        (UX da R1, m11): o fragmento ja saiu da barra, e consumir a acao aqui
        obrigava a pessoa a reabrir a conversa para achar o link de novo. */}
    <EntryHero store={store} heading={heading} titleRef={title} backLabel={tu.profile.back} backDisabled={busy} onBack={() => pendingProfile || mode === 'login' ? shell.back() : mode === 'reset-password' ? shell.goTo({ step: 'menu' }) : changeMode('login')} />
    <form className="shop-entry__form" onSubmit={submit}>
      {pendingProfile ? <p role="status">Acesso confirmado. {busy ? 'Carregando os dados da sua conta…' : 'Carregue sua conta para continuar de onde parou.'}</p> : deadLink ? <p role="alert" className="shop-field__error" ref={message} tabIndex={-1}>{`O link dura 30 minutos e só pode ser usado uma vez. ${action?.store ? 'Peça um novo à loja.' : 'Peça outro em “Esqueci minha senha”.'}`}</p> : <>
      <p>{mode === 'register' ? 'Seu histórico, endereços e pontos acompanham você nesta rede. Use o telefone e a senha para entrar em qualquer aparelho.' : mode === 'forgot' ? 'Confirmou um e-mail na sua conta? Informe o celular e enviamos para ele um link para criar uma senha nova.' : mode === 'verify-email' ? 'Confirme para usar este e-mail na recuperação da sua conta.' : mode === 'reset-password' ? 'Seus pontos, pedidos e endereços continuam na conta. Ao salvar, você entra neste aparelho e os outros aparelhos saem da conta.' : checkoutEntry ? shell.couponCode ? `Entre ou crie sua conta para concluir o pedido. Sua sacola e o cupom ${shell.couponCode} continuam aqui.` : 'Entre ou crie sua conta para concluir o pedido. Sua sacola continua aqui.' : 'Entre com seu telefone e sua senha.'}</p>
      {mode !== 'verify-email' ? <label className="shop-field"><span className="shop-field__label">{mode === 'reset-password' ? 'Celular da conta, com DDD' : 'Celular com DDD'}</span><input type="tel" autoComplete="tel-national" inputMode="tel" maxLength={22} required disabled={busy} value={maskPhone(phone)} onChange={event => setPhone(event.target.value)} /></label> : null}
      {mode !== 'forgot' && mode !== 'verify-email' ? <label className="shop-field"><span className="shop-field__label">{mode === 'reset-password' ? 'Nova senha' : 'Senha'}</span><input ref={passwordField} type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required disabled={busy} aria-invalid={passwordError || undefined} aria-describedby={passwordError ? 'entry-password-error' : undefined} value={password} onChange={event => setPassword(event.target.value)} /><small>{mode === 'login' ? 'Mínimo de 5 caracteres.' : 'Mínimo de 5 caracteres. Evite 12345 e o seu telefone.'}</small></label> : null}
      {passwordError ? <p id="entry-password-error" role="alert" className="shop-field__error">{error}</p> : null}
      {mode === 'reset-password' ? <label className="shop-field"><span className="shop-field__label">Repita a senha</span><input type="password" autoComplete="new-password" required disabled={busy} value={confirmation} onChange={event => setConfirmation(event.target.value)} /></label> : null}
      {mode === 'register' ? <><p>Usamos seus dados para manter sua conta e atender seus pedidos, como explica “Seus dados e privacidade”, logo abaixo.</p><label className="shop-check"><input type="checkbox" checked={marketing} disabled={busy} onChange={event => setMarketing(event.target.checked)} /><span>Quero receber novidades e promoções desta loja. É opcional e dá para desmarcar quando quiser, em Conta → Privacidade.</span></label></> : null}
      </>}
      {general ? <p role="alert" className="shop-field__error" ref={message} tabIndex={-1}>{general}</p> : null}{feedback ? <p role="status" ref={general ? undefined : message} tabIndex={-1}>{feedback}</p> : null}
      {deadLink ? action?.store ? null : <button type="button" className="shop-entry__submit" onClick={() => changeMode('forgot')}>Pedir outro link por e-mail</button> : !emailConfirmed ? <button type="submit" className="shop-entry__submit" disabled={busy || blocked}>{busy ? 'Aguarde…' : pendingProfile ? 'Carregar minha conta' : mode === 'login' ? 'Entrar' : mode === 'register' ? 'Criar minha conta' : mode === 'forgot' ? 'Enviar link para o e-mail' : mode === 'reset-password' ? 'Salvar nova senha' : 'Confirmar e-mail'}</button> : <button type="button" className="shop-entry__submit" onClick={() => shell.account ? shell.goTo({ step: 'account' }) : changeMode('login')}>Continuar</button>}
      {helpOpen ? <section className="shop-entry__help" aria-labelledby="entry-help-title">
        <strong id="entry-help-title">{deadLink ? 'Peça um link novo à loja' : 'Não tem e-mail na conta?'}</strong>
        <p>{deadLink ? 'A loja confere e envia outro link; pontos, pedidos e endereços continuam na conta.' : 'A loja confere e envia o link; pontos, pedidos e endereços continuam na conta.'}</p>
        {/* "Ligar para a loja", e nao "Falar com a loja" (UX da R1, m3): ao lado
            do WhatsApp, os dois pareciam a mesma coisa. */}
        <div className="shop-entry__help-actions">{whatsapp ? <a href={whatsapp} target="_blank" rel="noopener noreferrer"><Icon name="whatsapp" />Chamar no WhatsApp</a> : null}<StoreContact store={store} className="shop-entry__help-call" icon="phone" label="Ligar para a loja" /></div>
        {!whatsapp && !(store.contactPhone ?? '').replace(/\D/g, '') ? <p>{store.addressLabel ? `Fale com a loja no balcão: ${store.addressLabel}.` : 'Procure o atendimento no balcão da loja.'}</p> : null}
      </section> : null}
      {mode === 'login' && !pendingProfile ? <><button type="button" className="shop-entry__guest" disabled={busy} onClick={() => changeMode('register')}>Criar uma conta</button><button type="button" className="shop-entry__guest" disabled={busy} onClick={() => changeMode('forgot')}>Esqueci minha senha</button></> : null}
      {allowVisitor && !pendingProfile ? <button type="button" className="shop-entry__guest" disabled={busy || shell.paymentOpen} onClick={() => { shell.setAccount(null); shell.goTo({ step: 'menu' }); }}>Continuar como visitante</button> : null}<button type="button" className="shop-entry__privacy" onClick={() => setNoticeOpen(true)}>{tu.login.privacy}</button>
    </form>
    {captchaOpen && store.captcha ? <Sheet title="Confirme para continuar" onClose={() => setCaptchaOpen(false)}><CaptchaDialog descriptor={store.captcha} action="customer-login" onProof={proof => void run(proof)} onCancel={() => setCaptchaOpen(false)} /></Sheet> : null}
    {noticeOpen ? <Sheet title={tu.login.privacy} onClose={() => setNoticeOpen(false)}>{controller ? <PrivacyNotice controller={controller} /> : null}</Sheet> : null}
  </main>;
}
