import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { apiCustomer, type CustomerSession } from '../api-customer';
import { newClientRequestId } from '../api';
import { StoreContact } from '../components/StoreContact';
import { Icon } from '../components/Icon';
import { Sheet } from '../components/Sheet';
import { BranchSwitcher } from '../components/BranchSwitcher';
import { useShopShell } from '../state/shop-shell';
import { deviceInitials } from '../state/device-profile';
import { controllerIdentity, privacyNoticeLines } from '../privacy-notice';
import { AccountLoyalty } from '../components/AccountLoyalty';
import { AccountAddressManager } from '../components/AccountAddressManager';

const AccountWallet = lazy(() => import("../components/AccountWallet").then(module => ({ default: module.AccountWallet })));

export function VerifiedAccountScreen({ account }: { account: CustomerSession }) {
  const shell = useShopShell(); const store = shell.store!;
  const [panel, setPanel] = useState<'profile' | 'addresses' | 'privacy' | 'branch' | 'logout' | 'recovery' | 'wallet' | 'marketing' | 'help' | null>(null);
  const [marketing, setMarketing] = useState(account.marketingOptIn === true);
  const marketingCommand = useRef<{ value: boolean; key: string } | null>(null);
  const [mailFeedback, setMailFeedback] = useState<string | null>(null);
  const [emailEntryOpen, setEmailEntryOpen] = useState(false);
  const [email, setEmail] = useState(''); const [emailPassword, setEmailPassword] = useState('');
  const [returnToWallet, setReturnToWallet] = useState(false);
  const [name, setName] = useState(account.name ?? '');
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const alive = useRef(true);
  const session = useRef(account.token); session.current = account.token;
  const valid = () => alive.current && session.current === account.token;
  useEffect(() => { title.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const run = async (work: () => Promise<void>) => { if (busy || shell.paymentOpen) return; setBusy(true); setError(null); try { await work(); } catch { if (valid()) setError('Não foi possível concluir. Tente novamente.'); } finally { if (valid()) setBusy(false); } };
  const refresh = async () => { const profile = await apiCustomer.me(store.slug, account.token); if (valid()) shell.setAccount({ ...profile, token: account.token }); };
  const controller = controllerIdentity(store);
  const hasRecoveryEmail = Boolean(account.recoveryEmailMasked);
  const openRecovery = (wallet = false) => { setMailFeedback(null); setError(null); setEmailEntryOpen(false); setEmail(''); setEmailPassword(''); setReturnToWallet(wallet); setPanel('recovery'); };
  const closeRecovery = () => { if (busy) return; setEmailPassword(''); setEmailEntryOpen(false); setPanel(returnToWallet ? 'wallet' : null); };
  return <main className="shop-account" id="conteudo-principal">
    <header className="shop-account__identity"><span className="shop-account__avatar" aria-hidden="true">{deviceInitials(account.name ?? '')}</span><div>
      <h1 ref={title} data-step-title="account" tabIndex={-1}>{account.name || 'Sua conta'}</h1><p>{account.phoneMasked} · Cliente desde {new Intl.DateTimeFormat(store.locale, { year: 'numeric', timeZone: store.timezone }).format(new Date(account.since))}</p>
    </div></header>
    <AccountLoyalty key={`${store.slug}:${account.token}`} account={account} />
    <section className="shop-account__rows" aria-label="Minha conta">
      <button type="button" className="shop-account__row" onClick={() => { setPanel('addresses'); void run(refresh); }}><span><strong>Meus endereços</strong><small>{account.addresses.length ? account.addresses.map(address => address.label).join(', ') : 'Adicione Casa, Trabalho ou outro endereço'}</small></span><Icon name="chevron-right" /></button>
      <button type="button" className="shop-account__row" onClick={() => setPanel('wallet')}><span><strong>Formas de pagamento</strong><small>Consulte a disponibilidade de cartões salvos</small></span><Icon name="chevron-right" /></button>
      <button type="button" className="shop-account__row" onClick={() => { setMarketing(account.marketingOptIn === true); setPanel('marketing'); }}><span><strong>Notificações e novidades</strong><small>{account.marketingOptIn ? 'Você aceitou receber ofertas' : 'Escolha o que quer receber'}</small></span><Icon name="chevron-right" /></button>
      {store.capabilities.branches ? <button type="button" className="shop-account__row" onClick={() => setPanel('branch')}><span><strong>Filial preferida</strong><small>{account.preferredBranchSlug ?? 'Escolher filial'}</small></span><Icon name="chevron-right" /></button> : null}
      <button type="button" className="shop-account__row" onClick={() => shell.goTo({ step: 'orders' })}><span><strong>Meus pedidos</strong><small>Seu histórico nesta rede</small></span><Icon name="chevron-right" /></button>
      <button type="button" className="shop-account__row" onClick={() => { setName(account.name ?? ''); setPanel('profile'); }}><span><strong>Editar meu nome</strong><small>Como você quer ser chamado</small></span><Icon name="chevron-right" /></button>
      {store.capabilities.customerPasswordLogin ? <button type="button" className="shop-account__row" onClick={() => openRecovery()}><span><strong>Acesso e recuperação</strong><small>{hasRecoveryEmail ? account.recoveryEmailVerified ? 'E-mail confirmado para recuperar sua senha' : 'Confirme seu e-mail para proteger o acesso' : 'Entre com seu telefone e sua senha'}</small></span><Icon name="chevron-right" /></button> : null}
      <button type="button" className="shop-account__row" onClick={() => setPanel('help')}><span><strong>Ajuda e contato</strong><small>Fale com a loja sobre seu pedido</small></span><Icon name="chevron-right" /></button>
      <button type="button" className="shop-account__row" onClick={() => setPanel('privacy')}><span><strong>Seus dados e privacidade</strong><small>Uso dos dados e contato da loja</small></span><Icon name="chevron-right" /></button>
    </section>
    {error ? <p className="shop-error" role="alert">{error}</p> : null}
    <button type="button" className="shop-account__logout" disabled={busy || shell.paymentOpen} onClick={() => setPanel('logout')}>Sair da conta</button>
    {panel === 'profile' ? <Sheet title="Seu nome" onClose={() => setPanel(null)}><form className="shop-account__form" onSubmit={event => { event.preventDefault(); void run(async () => { const profile = await apiCustomer.update(store.slug, account.token, { name: name.trim() }, newClientRequestId()); if (!valid()) return; shell.setAccount({ ...profile, token: account.token }); shell.updateCustomer({ name: profile.name ?? '', phone: profile.phone ?? '' }); setPanel(null); }); }}><label className="shop-field"><span className="shop-field__label">Como você quer ser chamado?</span><input autoComplete="name" maxLength={60} value={name} disabled={busy} onChange={event => setName(event.target.value)} /></label><button className="shop-action" type="submit" disabled={busy}>{busy ? 'Salvando…' : 'Salvar na minha conta'}</button>{error ? <p role="alert">{error}</p> : null}</form></Sheet> : null}
    {panel === 'wallet' ? <Suspense fallback={<p role="status">Carregando cartões…</p>}><AccountWallet key={account.token} account={account} onClose={() => setPanel(null)} onAddRecoveryEmail={store.capabilities.customerPasswordLogin ? () => openRecovery(true) : undefined} /></Suspense> : null}
    {panel === 'addresses' ? <AccountAddressManager account={account} onClose={() => setPanel(null)} /> : null}
    {panel === 'branch' ? <BranchSwitcher preferredSlug={account.preferredBranchSlug ?? undefined} onPreferred={branch => void run(async () => { const profile = await apiCustomer.update(store.slug, account.token, { preferredBranchSlug: branch.slug }, newClientRequestId()); if (!valid()) return; shell.setAccount({ ...profile, token: account.token }); shell.toast('ok', 'Filial preferida salva na sua conta.'); })} onClose={() => setPanel(null)} /> : null}
    {panel === 'help' ? <Sheet title="Ajuda e contato" onClose={() => setPanel(null)}><p>{store.name}</p><StoreContact store={store} /><button type="button" className="shop-account__edit" onClick={() => shell.goTo({ step: 'orders' })}>Ver meus pedidos</button></Sheet> : null}
    {panel === 'marketing' ? <Sheet title="Notificações e novidades" onClose={() => setPanel(null)}><label className="shop-check"><input type="checkbox" checked={shell.notificationsEnabled} onChange={event => shell.setNotificationsEnabled(event.target.checked)} /><span>Mostrar atualizações do pedido enquanto esta loja estiver aberta neste aparelho.</span></label><label className="shop-check"><input type="checkbox" checked={marketing} disabled={busy} onChange={event => setMarketing(event.target.checked)} /><span>Quero receber ofertas e novidades desta loja.</span></label><p>É opcional. Você pode desmarcar e salvar a qualquer momento.</p><button type="button" className="shop-action" disabled={busy} onClick={() => void run(async () => { if (!marketingCommand.current || marketingCommand.current.value !== marketing) marketingCommand.current = { value: marketing, key: newClientRequestId() }; const profile = await apiCustomer.update(store.slug, account.token, { marketingOptIn: marketing }, marketingCommand.current.key); if (!valid()) return; marketingCommand.current = null; shell.setAccount({ ...profile, token: account.token }); setPanel(null); })}>{busy ? 'Salvando…' : 'Salvar preferências'}</button>{error ? <p role="alert">{error}</p> : null}</Sheet> : null}
    {panel === 'privacy' ? <Sheet title="Seus dados e privacidade" onClose={() => setPanel(null)}>{controller ? <ul className="shop-account__privacy">{privacyNoticeLines(controller).map(line => <li key={line}>{line}</li>)}</ul> : null}</Sheet> : null}
    {panel === 'recovery' ? <Sheet title="Acesso e recuperação" onClose={closeRecovery}><p>Entre com seu telefone e sua senha.</p>{hasRecoveryEmail ? <><p>O e-mail permite recuperar o acesso se você esquecer a senha.</p><p><strong>{account.recoveryEmailMasked}</strong> · {account.recoveryEmailVerified ? 'Confirmado' : 'Aguardando confirmação'}</p>{!account.recoveryEmailVerified ? <button type="button" className="shop-action" disabled={busy} onClick={() => void run(async () => { const result = await apiCustomer.resendEmail(store.slug, account.token); if (valid()) setMailFeedback(result.delivery === 'SENT' ? 'Enviamos o link. Abra seu e-mail para confirmar.' : 'Não foi possível enviar o e-mail agora. Tente novamente mais tarde.'); })}>{busy ? 'Enviando…' : 'Enviar link de confirmação'}</button> : null}</> : <><p>Esta conta não tem e-mail de recuperação. Você pode adicionar um se quiser recuperar a senha ou salvar cartões, quando a loja oferecer essa opção.</p>{emailEntryOpen ? <form className="shop-account__form" onSubmit={event => { event.preventDefault(); const passwordLength = Array.from(emailPassword).length; if (passwordLength < 5 || passwordLength > 128) { setError('Use uma senha com 5 a 128 caracteres.'); return; } void run(async () => {
        try {
          const result = await apiCustomer.addRecoveryEmail(store.slug, account.token, email.trim(), emailPassword);
          if (!valid()) return;
          setMailFeedback(result.delivery === 'SENT' ? 'Enviamos o link. Abra seu e-mail para confirmar.' : result.delivery ? 'E-mail adicionado, mas não foi possível enviar a confirmação agora. Atualize a conta e tente reenviar.' : 'Confira abaixo a confirmação do seu e-mail.');
          await refresh();
        } finally { if (valid()) setEmailPassword(''); }
      }); }}><label className="shop-field"><span className="shop-field__label">E-mail opcional</span><input type="email" autoComplete="email" maxLength={254} required disabled={busy} value={email} onChange={event => setEmail(event.target.value)} /></label><label className="shop-field"><span className="shop-field__label">Sua senha atual</span><input type="password" autoComplete="current-password" required disabled={busy} value={emailPassword} onChange={event => setEmailPassword(event.target.value)} /></label><p>Confirme sua senha para proteger essa alteração. Adicionar e-mail não autoriza o envio de promoções.</p><button type="submit" className="shop-action" disabled={busy}>{busy ? 'Salvando…' : 'Adicionar e enviar confirmação'}</button></form> : <button type="button" className="shop-action" disabled={busy} onClick={() => setEmailEntryOpen(true)}>Adicionar e-mail opcional</button>}</>}{mailFeedback ? <p role="status">{mailFeedback}</p> : null}{error ? <p role="alert">{error}</p> : null}{returnToWallet ? <button type="button" className="shop-account__edit" disabled={busy} onClick={closeRecovery}>Voltar aos cartões</button> : null}</Sheet> : null}
    {panel === 'logout' ? <Sheet title="Sair da conta?" onClose={() => setPanel(null)}><p>Você poderá entrar novamente {store.capabilities.customerPasswordLogin ? 'com seu telefone e senha' : 'com um código por SMS'}. Seu histórico continua na conta.</p><button type="button" className="shop-action" disabled={busy} onClick={() => void run(async () => { await shell.logoutAccount?.(); if (valid()) setPanel(null); })}>{busy ? 'Saindo…' : 'Sair'}</button>{error ? <p role="alert">{error}</p> : null}</Sheet> : null}
  </main>;
}
