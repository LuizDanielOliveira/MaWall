import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { apiCustomer, type CustomerSession } from '../api-customer';
import { newClientRequestId } from '../api';
import { StoreContact } from '../components/StoreContact';
import { Icon } from '../components/Icon';
import { Sheet } from '../components/Sheet';
import { BranchSwitcher } from '../components/BranchSwitcher';
import { useShopShell } from '../state/shop-shell';
import { deviceInitials } from '../state/device-profile';
import { controllerIdentity } from '../privacy-notice';
import { PrivacyNotice } from '../components/PrivacyNotice';
import { ShopError } from '../api';
import { AccountLoyalty } from '../components/AccountLoyalty';
import { AccountAddressManager } from '../components/AccountAddressManager';

const AccountWallet = lazy(() => import("../components/AccountWallet").then(module => ({ default: module.AccountWallet })));

export function VerifiedAccountScreen({ account }: { account: CustomerSession }) {
  const shell = useShopShell(); const store = shell.store!;
  const [panel, setPanel] = useState<'profile' | 'addresses' | 'privacy' | 'branch' | 'logout' | 'recovery' | 'wallet' | 'marketing' | 'help' | 'erase' | null>(null);
  const [eraseWord, setEraseWord] = useState(''); const [erasePassword, setErasePassword] = useState('');
  const [marketing, setMarketing] = useState(account.marketingOptIn === true);
  const [marketingSaved, setMarketingSaved] = useState<string | null>(null);
  const marketingBox = useRef<HTMLInputElement>(null);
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
  // O convite "Adicione um e-mail para recuperar a senha" (depois do 1o
  // pedido) chega aqui com `param: 'recuperar'` e abre direto o FORMULARIO do
  // e-mail (revisao de UX da R1, m4: sem o toque a mais). So agora o convite
  // conta como atendido neste aparelho (M2): marcar no toque perdia o convite
  // quando a navegacao nao acontecia.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (shell.route?.param === 'recuperar' && store.capabilities.customerPasswordLogin) { openRecovery(false, true); try { window.localStorage.setItem(`shop:recovery-email-nudge:v1:${account.customerContextRef}`, '1'); } catch { /* vale nesta aba */ } } }, []);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const run = async (work: () => Promise<void>) => { if (busy || shell.paymentOpen) return; setBusy(true); setError(null); try { await work(); } catch { if (valid()) setError('Não foi possível concluir. Tente novamente.'); } finally { if (valid()) setBusy(false); } };
  const refresh = async () => { const profile = await apiCustomer.me(store.slug, account.token); if (valid()) shell.setAccount({ ...profile, token: account.token }); };
  const controller = controllerIdentity(store);
  const hasRecoveryEmail = Boolean(account.recoveryEmailMasked);
  /*
   * CADA FOLHA COMECA SEM O ERRO DA OUTRA (revisao de UX da R1, M3): o erro e
   * um so para a tela, e a recusa da exclusao aparecia depois dentro do bloco
   * "Novidades e promocoes" — como se fosse da caixa — e de novo, vermelha, na
   * tela da conta. Toda troca de folha passa por aqui e limpa o erro.
   */
  const openPanel = (next: typeof panel) => { setError(null); setPanel(next); };
  const openRecovery = (wallet = false, entry = false) => { setMailFeedback(null); setEmailEntryOpen(entry); setEmail(''); setEmailPassword(''); setReturnToWallet(wallet); openPanel('recovery'); };
  const openPrivacy = () => { setMarketing(account.marketingOptIn === true); setMarketingSaved(null); openPanel('privacy'); };
  const closeRecovery = () => { if (busy) return; setEmailPassword(''); setEmailEntryOpen(false); openPanel(returnToWallet ? 'wallet' : null); };
  // As folhas que mostram o PROPRIO erro; nas outras ele aparece na tela da conta.
  const sheetError = panel === 'profile' || panel === 'privacy' || panel === 'erase' || panel === 'recovery' || panel === 'logout';
  const eraseReady = !shell.paymentOpen && eraseWord.trim().toUpperCase() === 'EXCLUIR' && (!account.hasPassword || erasePassword.length > 0);
  /*
   * "SENHA REDEFINIDA PELA LOJA EM …" (revisao de seguranca da R1+R2, M2): o
   * link da equipe troca a senha por uma que outra pessoa escolheu. A conta
   * diz isso no lugar onde a pessoa cuida do acesso, enquanto for a senha atual.
   */
  const resetByStore = account.passwordResetByStoreAt ? `Senha redefinida pela loja em ${new Intl.DateTimeFormat(store.locale, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: store.timezone }).format(new Date(account.passwordResetByStoreAt))}` : null;
  return <main className="shop-account" id="conteudo-principal">
    <header className="shop-account__identity"><span className="shop-account__avatar" aria-hidden="true">{deviceInitials(account.name ?? '')}</span><div>
      <h1 ref={title} data-step-title="account" tabIndex={-1}>{account.name || 'Sua conta'}</h1><p>{account.phoneMasked} · Cliente desde {new Intl.DateTimeFormat(store.locale, { year: 'numeric', timeZone: store.timezone }).format(new Date(account.since))}</p>
    </div></header>
    <AccountLoyalty key={`${store.slug}:${account.token}`} account={account} />
    <section className="shop-account__rows" aria-label="Minha conta">
      <button type="button" className="shop-account__row" onClick={() => { openPanel('addresses'); void run(refresh); }}><span><strong>Meus endereços</strong><small>{account.addresses.length ? account.addresses.map(address => address.label).join(', ') : 'Adicione Casa, Trabalho ou outro endereço'}</small></span><Icon name="chevron-right" /></button>
      <button type="button" className="shop-account__row" onClick={() => openPanel('wallet')}><span><strong>Formas de pagamento</strong><small>Consulte a disponibilidade de cartões salvos</small></span><Icon name="chevron-right" /></button>
      <button type="button" className="shop-account__row" onClick={() => openPanel('marketing')}><span><strong>Notificações</strong><small>Avisos do pedido neste aparelho</small></span><Icon name="chevron-right" /></button>
      {store.capabilities.branches ? <button type="button" className="shop-account__row" onClick={() => openPanel('branch')}><span><strong>Filial preferida</strong><small>{account.preferredBranchSlug ?? 'Escolher filial'}</small></span><Icon name="chevron-right" /></button> : null}
      <button type="button" className="shop-account__row" onClick={() => shell.goTo({ step: 'orders' })}><span><strong>Meus pedidos</strong><small>Seu histórico nesta rede</small></span><Icon name="chevron-right" /></button>
      <button type="button" className="shop-account__row" onClick={() => { setName(account.name ?? ''); openPanel('profile'); }}><span><strong>Editar meu nome</strong><small>Como você quer ser chamado</small></span><Icon name="chevron-right" /></button>
      {store.capabilities.customerPasswordLogin ? <button type="button" className="shop-account__row" onClick={() => openRecovery()}><span><strong>Acesso e recuperação</strong><small>{resetByStore ?? (hasRecoveryEmail ? account.recoveryEmailVerified ? 'E-mail confirmado para recuperar sua senha' : 'Confirme seu e-mail para proteger o acesso' : 'Entre com seu telefone e sua senha')}</small></span><Icon name="chevron-right" /></button> : null}
      <button type="button" className="shop-account__row" onClick={() => openPanel('help')}><span><strong>Ajuda e contato</strong><small>Fale com a loja sobre seu pedido</small></span><Icon name="chevron-right" /></button>
      <button type="button" className="shop-account__row" onClick={openPrivacy}><span><strong>Privacidade</strong><small>Seus dados, novidades e excluir conta</small></span><Icon name="chevron-right" /></button>
    </section>
    {error && !sheetError ? <p className="shop-error" role="alert">{error}</p> : null}
    <button type="button" className="shop-account__logout" disabled={busy || shell.paymentOpen} onClick={() => openPanel('logout')}>Sair da conta</button>
    {panel === 'profile' ? <Sheet title="Seu nome" onClose={() => openPanel(null)}><form className="shop-account__form" onSubmit={event => { event.preventDefault(); void run(async () => { const profile = await apiCustomer.update(store.slug, account.token, { name: name.trim() }, newClientRequestId()); if (!valid()) return; shell.setAccount({ ...profile, token: account.token }); shell.updateCustomer({ name: profile.name ?? '', phone: profile.phone ?? '' }); openPanel(null); }); }}><label className="shop-field"><span className="shop-field__label">Como você quer ser chamado?</span><input autoComplete="name" maxLength={60} value={name} disabled={busy} onChange={event => setName(event.target.value)} /></label><button className="shop-action" type="submit" disabled={busy}>{busy ? 'Salvando…' : 'Salvar na minha conta'}</button>{error ? <p role="alert">{error}</p> : null}</form></Sheet> : null}
    {panel === 'wallet' ? <Suspense fallback={<p role="status">Carregando cartões…</p>}><AccountWallet key={account.token} account={account} onClose={() => openPanel(null)} onAddRecoveryEmail={store.capabilities.customerPasswordLogin ? () => openRecovery(true) : undefined} /></Suspense> : null}
    {panel === 'addresses' ? <AccountAddressManager account={account} onClose={() => openPanel(null)} /> : null}
    {panel === 'branch' ? <BranchSwitcher preferredSlug={account.preferredBranchSlug ?? undefined} onPreferred={branch => void run(async () => { const profile = await apiCustomer.update(store.slug, account.token, { preferredBranchSlug: branch.slug }, newClientRequestId()); if (!valid()) return; shell.setAccount({ ...profile, token: account.token }); shell.toast('ok', 'Filial preferida salva na sua conta.'); })} onClose={() => openPanel(null)} /> : null}
    {panel === 'help' ? <Sheet title="Ajuda e contato" onClose={() => openPanel(null)}><p>{store.name}</p><StoreContact store={store} /><button type="button" className="shop-account__edit" onClick={() => shell.goTo({ step: 'orders' })}>Ver meus pedidos</button></Sheet> : null}
    {panel === 'marketing' ? <Sheet title="Notificações" onClose={() => openPanel(null)}><label className="shop-check"><input type="checkbox" checked={shell.notificationsEnabled} onChange={event => shell.setNotificationsEnabled(event.target.checked)} /><span>Mostrar atualizações do pedido enquanto esta loja estiver aberta neste aparelho.</span></label><p>Novidades e promoções da loja ficam em Privacidade.</p><button type="button" className="shop-account__edit" onClick={openPrivacy}>Abrir Privacidade</button></Sheet> : null}
    {/*
      PRIVACIDADE (aviso 2026-10-02): o aviso diz "Voce pode desmarcar quando
      quiser, em Conta → Privacidade" e "em Conta → Privacidade → Excluir
      minha conta" — entao as duas coisas moram AQUI, e nao espalhadas.
      Primeiro o que a pessoa controla (novidades), depois o aviso inteiro, e
      por ultimo a saida que nao tem volta.

      A ESCOLHA SALVA FICA NO PROPRIO BLOCO, sem toast (revisao de UX da R1, M5;
      regra da casa: feedback no elemento). O toast dizia "Voce vai receber
      novidades" justamente para a conta que a D5 impede de receber; a linha
      agora sai do que o SERVIDOR gravou, e o foco volta para a caixa.
    */}
    {panel === 'privacy' ? <Sheet title="Privacidade" onClose={() => openPanel(null)}><section className="shop-account__consent" aria-labelledby="account-news-title"><strong id="account-news-title">Novidades e promoções</strong><label className="shop-check"><input ref={marketingBox} type="checkbox" checked={marketing} disabled={busy} onChange={event => { setMarketing(event.target.checked); setMarketingSaved(null); }} /><span>Quero receber novidades e promoções desta loja.</span></label><p>É opcional. Você pode desmarcar quando quiser.</p>{account.marketingOptIn && account.marketingOptInUsable === false && !marketingSaved ? <p>Sua escolha está guardada. Enquanto o telefone não for confirmado, a loja não envia novidades.</p> : null}{marketing !== (account.marketingOptIn === true) ? <button type="button" className="shop-action" disabled={busy} onClick={() => void run(async () => { if (!marketingCommand.current || marketingCommand.current.value !== marketing) marketingCommand.current = { value: marketing, key: newClientRequestId() }; const profile = await apiCustomer.update(store.slug, account.token, { marketingOptIn: marketing }, marketingCommand.current.key); if (!valid()) return; marketingCommand.current = null; shell.setAccount({ ...profile, token: account.token }); setMarketingSaved(!profile.marketingOptIn ? 'Escolha salva. Você não vai mais receber novidades.' : profile.marketingOptInUsable === false ? 'Escolha salva. Enquanto o telefone não for confirmado, a loja não envia novidades.' : 'Escolha salva. Você vai receber novidades desta loja.'); requestAnimationFrame(() => marketingBox.current?.focus()); })}>{busy ? 'Salvando…' : 'Salvar escolha'}</button> : null}{marketingSaved ? <p role="status">{marketingSaved}</p> : null}{error ? <p role="alert">{error}</p> : null}</section><h3 className="shop-account__notice-title">Seus dados e privacidade</h3>{controller ? <PrivacyNotice controller={controller} /> : null}<button type="button" className="shop-account__erase-account" disabled={busy || shell.paymentOpen} onClick={() => { setEraseWord(''); setErasePassword(''); openPanel('erase'); }}>Excluir minha conta</button></Sheet> : null}
    {/*
      EXCLUIR MINHA CONTA (contrato c2, m7/LGPD). A eliminacao e a mesma do
      painel, e e definitiva: a folha diz o que se perde ANTES do botao (os
      pontos, com o numero), o que fica com a loja (pedidos, pelo prazo
      fiscal) e pede a palavra digitada — um toque perdido nunca apaga uma
      conta. Com pedido em andamento o botao fica fechado: a conta e quem
      recupera um envio incerto.

      Depois das revisoes da R1+R2: a palavra DIGITADA viaja (o servidor confere
      o que a pessoa escreveu, e nao uma constante — seguranca m1), a conta de
      SENHA confirma a senha atual (a sessao sozinha nao basta para um ato sem
      volta), o erro sai logo abaixo dos campos em tinta de erro (UX M3) e o
      botao usa `aria-disabled` em vez de `disabled`: desabilitado ele perdia o
      foco no meio do envio, e o foco caia no <body>. A saida segura e a forte
      e neutra (UX m8): antes ela tinha a cor da marca e parecia da mesma
      familia vermelha do botao de perigo.
    */}
    {panel === 'erase' ? <Sheet title="Excluir minha conta" onClose={() => { if (!busy) openPanel('privacy'); }}><div className="shop-account__erase-sheet">
      <p><strong>Isso não pode ser desfeito.</strong> Excluir a conta apaga seu cadastro, seus endereços salvos e os pontos do Clube{account.loyalty?.points ? <> — hoje você tem <strong>{account.loyalty.points} {account.loyalty.points === 1 ? 'ponto' : 'pontos'}</strong></> : null}.</p>
      <p>Os pedidos já feitos continuam com a loja pelo prazo da obrigação fiscal. Depois de excluir, você pode pedir como visitante ou criar uma conta nova.</p>
      {shell.paymentOpen ? <p role="status">Termine o pedido em andamento antes de excluir a conta.</p> : null}
      <label className="shop-field"><span className="shop-field__label">Para confirmar, digite <strong className="shop-account__erase-word">EXCLUIR</strong></span><input autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={16} value={eraseWord} disabled={busy} aria-describedby={error ? 'erase-error' : undefined} onChange={event => setEraseWord(event.target.value)} /></label>
      {account.hasPassword ? <label className="shop-field"><span className="shop-field__label">Sua senha atual</span><input type="password" autoComplete="current-password" value={erasePassword} disabled={busy} aria-describedby={error ? 'erase-error' : undefined} onChange={event => setErasePassword(event.target.value)} /></label> : null}
      {error ? <p id="erase-error" className="shop-field__error" role="alert">{error}</p> : null}
      <button type="button" className="shop-action is-danger" aria-disabled={busy || !eraseReady || undefined} onClick={() => { if (eraseReady) void run(async () => {
        // As saidas da API (contrato c2): conta ja excluida = o que a pessoa
        // pediu; pedido em andamento = espere; retencao legal ou API sem a
        // rota (404/405) = so a loja resolve. Um 401 depois de uma resposta
        // perdida pode ser a sessao que a propria exclusao revogou: a tela nao
        // afirma o que nao sabe (nem "excluida", nem "nada foi apagado").
        try { await apiCustomer.eraseAccount(store.slug, account.token, eraseWord, account.hasPassword ? erasePassword : undefined); }
        catch (caught) {
          const code = caught instanceof ShopError ? caught.code : '', status = caught instanceof ShopError ? caught.status : 0;
          if (code !== 'CUSTOMER_ACCOUNT_ALREADY_ERASED') {
            if (code === 'CUSTOMER_ERASURE_PASSWORD_MISMATCH') setErasePassword('');
            if (valid()) setError(code === 'CUSTOMER_ERASURE_PASSWORD_MISMATCH' ? 'A senha não confere. Digite a senha atual da conta.' : code === 'CUSTOMER_ERASURE_ORDER_IN_FLIGHT' ? 'Você tem um pedido em andamento. Espere ele terminar e tente de novo.' : code === 'CUSTOMER_ERASURE_BLOCKED_BY_LEGAL_HOLD' || status === 404 || status === 405 ? 'Não foi possível excluir pela loja agora. Peça à loja em Ajuda e contato.' : status === 401 ? 'Não conseguimos confirmar a exclusão. Entre de novo: se a conta não abrir, ela já foi excluída.' : 'Não foi possível concluir agora. Tente de novo em instantes.');
            return;
          }
        }
        // A conta ja nao existe: a saida do cookie e cortesia (a sessao foi
        // revogada junto), e a falha dela nao pode segurar a pessoa logada.
        try { await shell.logoutAccount?.(); } catch { /* sessao ja revogada */ }
        shell.setAccount(null); shell.forgetDeviceProfile();
        shell.toast('ok', 'Sua conta foi excluída. Os dados deste aparelho também foram apagados.');
        shell.goTo({ step: 'menu' }, { replace: true });
      }); }}>{busy ? 'Excluindo…' : 'Excluir minha conta'}</button>
      <button type="button" className="shop-action is-ink" disabled={busy} onClick={() => openPanel('privacy')}>Manter minha conta</button>
    </div></Sheet> : null}
    {panel === 'recovery' ? <Sheet title="Acesso e recuperação" onClose={closeRecovery}><p>{resetByStore ? `${resetByStore}. Se não foi você que pediu, fale com a loja.` : 'Você entra com seu telefone e sua senha.'}</p>{hasRecoveryEmail ? <><p>O e-mail permite recuperar o acesso se você esquecer a senha.</p><p><strong>{account.recoveryEmailMasked}</strong> · {account.recoveryEmailVerified ? 'Confirmado' : 'Aguardando confirmação'}</p>{!account.recoveryEmailVerified ? <button type="button" className={mailFeedback ? 'shop-account__edit' : 'shop-action'} disabled={busy} onClick={() => void run(async () => { const result = await apiCustomer.resendEmail(store.slug, account.token); if (valid()) setMailFeedback(result.delivery === 'SENT' ? 'Enviamos o link. Abra seu e-mail para confirmar.' : 'Não foi possível enviar o e-mail agora. Tente novamente mais tarde.'); })}>{busy ? 'Enviando…' : mailFeedback ? 'Reenviar link' : 'Enviar link de confirmação'}</button> : null}</> : <><p>Esta conta não tem e-mail de recuperação. Você pode adicionar um se quiser recuperar a senha ou salvar cartões, quando a loja oferecer essa opção.</p>{emailEntryOpen ? <form className="shop-account__form" onSubmit={event => { event.preventDefault(); const passwordLength = Array.from(emailPassword).length; if (passwordLength < 5 || passwordLength > 128) { setError('Use uma senha com 5 a 128 caracteres.'); return; } void run(async () => {
        try {
          const result = await apiCustomer.addRecoveryEmail(store.slug, account.token, email.trim(), emailPassword);
          if (!valid()) return;
          setMailFeedback(result.delivery === 'SENT' ? 'Enviamos o link. Abra seu e-mail para confirmar.' : result.delivery ? 'E-mail adicionado, mas não foi possível enviar a confirmação agora. Atualize a conta e tente reenviar.' : 'Confira abaixo a confirmação do seu e-mail.');
          await refresh();
        } finally { if (valid()) setEmailPassword(''); }
      }); }}><label className="shop-field"><span className="shop-field__label">E-mail opcional</span><input type="email" autoComplete="email" maxLength={254} required disabled={busy} value={email} onChange={event => setEmail(event.target.value)} /></label><label className="shop-field"><span className="shop-field__label">Sua senha atual</span><input type="password" autoComplete="current-password" required disabled={busy} value={emailPassword} onChange={event => setEmailPassword(event.target.value)} /></label><p>Confirme sua senha para proteger essa alteração. Adicionar e-mail não autoriza o envio de promoções.</p><button type="submit" className="shop-action" disabled={busy}>{busy ? 'Salvando…' : 'Adicionar e enviar confirmação'}</button></form> : <button type="button" className="shop-action" disabled={busy} onClick={() => setEmailEntryOpen(true)}>Adicionar e-mail opcional</button>}</>}{mailFeedback ? <p role="status">{mailFeedback}</p> : null}{error ? <p role="alert">{error}</p> : null}{returnToWallet ? <button type="button" className="shop-account__edit" disabled={busy} onClick={closeRecovery}>Voltar aos cartões</button> : null}</Sheet> : null}
    {panel === 'logout' ? <Sheet title="Sair da conta?" onClose={() => openPanel(null)}><p>Você poderá entrar novamente {store.capabilities.customerPasswordLogin ? 'com seu telefone e senha' : 'com um código por SMS'}. Seu histórico continua na conta.</p><button type="button" className="shop-action" disabled={busy} onClick={() => void run(async () => { await shell.logoutAccount?.(); if (valid()) openPanel(null); })}>{busy ? 'Saindo…' : 'Sair'}</button>{error ? <p role="alert">{error}</p> : null}</Sheet> : null}
  </main>;
}
