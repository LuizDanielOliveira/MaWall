import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Icon } from '../components/Icon';
import { Sheet } from '../components/Sheet';
import { BranchSwitcher } from '../components/BranchSwitcher';
import { controllerIdentity } from '../privacy-notice';
import { PrivacyNotice } from '../components/PrivacyNotice';
import { MAX_SAVED_ADDRESSES, newSavedAddressId, removeSavedAddress, upsertSavedAddress, type SavedAddress } from '../state/customer';
import { deviceInitials, maskedDevicePhone } from '../state/device-profile';
import { readPreferredBranch, writePreferredBranch, forgetPreferredBranch } from '../state/preferred-branch';
import { useShopShell } from '../state/shop-shell';
import { tu } from '../strings-account';
import { VerifiedAccountScreen } from './VerifiedAccountScreen';
import { AccountClubInvitation } from '../components/AccountClubInvitation';
import { t } from '../strings';

type Panel = 'profile' | 'addresses' | 'payment' | 'notifications' | 'branch' | 'help' | 'privacy' | 'erase';
function Row({ title, hint, children, onClick }: { title: string; hint: string; children?: ReactNode; onClick: () => void }) {
  return <button type="button" className="shop-account__row" onClick={onClick}><span><strong>{title}</strong><small>{hint}</small></span>{children}<Icon name="chevron-right" /></button>;
}
export function AccountScreen() {
  const shell = useShopShell();
  const [panel, setPanel] = useState<Panel | null>(null);
  const [editing, setEditing] = useState<SavedAddress | null | undefined>(undefined);
  const title = useRef<HTMLHeadingElement>(null);
  const addressList = useRef<HTMLDivElement>(null);
  useEffect(() => { title.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    if (panel !== 'addresses' || editing !== undefined) return;
    // The editor's focused input is removed on save/cancel; keep focus in its still-open Sheet.
    addressList.current?.closest('[role="dialog"]')?.querySelector<HTMLElement>('h2[tabindex="-1"]')?.focus({ preventScroll: true });
  }, [panel, editing]);
  if (shell.accountLoading) return <main className="shop-account" id="conteudo-principal"><p role="status">Abrindo sua conta…</p></main>;
  if (shell.account) return <VerifiedAccountScreen key={`${shell.account.customerContextRef}:${shell.account.token}`} account={shell.account} />;
  const close = () => { setPanel(null); setEditing(undefined); };
  const controller = controllerIdentity(shell.store);
  const phone = maskedDevicePhone(shell.customer.phone);
  const accountAvailable = shell.store?.capabilities.customerLogin === true;
  // UX da R1, m6: numa loja COM conta, "seu telefone fica neste aparelho"
  // contradizia o aviso logo abaixo ("telefone e senha servem para entrar").
  const accountNotice = shell.store?.requireCustomerAccountBeforePayment === true
    ? 'Seu telefone identifica sua conta nesta rede. Entre com ele e sua senha para acessar pedidos e endereços em qualquer aparelho.'
    : accountAvailable ? 'Sem conta, seus dados ficam só neste aparelho. Com uma conta, telefone e senha abrem seus pedidos e endereços em qualquer aparelho.' : tu.profile.local;
  const branchScope = shell.store?.tenantRef ?? shell.store?.slug ?? '';
  const preference = readPreferredBranch(branchScope);
  const contactDigits = shell.store?.contactPhone?.replace(/\D/g, '') ?? '';
  const telephone = /^\d{10,13}$/.test(contactDigits) ? `tel:+${contactDigits.startsWith('55') ? contactDigits : '55' + contactDigits}` : null;
  return <main className="shop-account" id="conteudo-principal">
    <header className="shop-account__identity"><span className="shop-account__avatar" aria-hidden="true">{accountAvailable ? <Icon name="person" /> : deviceInitials(shell.customer.name)}</span><div>
      <h1 ref={title} data-step-title="account" tabIndex={-1}>{accountAvailable ? 'Minha conta' : shell.customer.name || (phone ? tu.profile.title : tu.profile.guest)}</h1>
      <p>{accountAvailable ? 'Entre para acessar seus pedidos e endereços.' : <>{phone || tu.login.device}<span> · {tu.profile.device}</span></>}</p>
    </div></header>
    <section className="shop-club" aria-label="Clube de pontos"><AccountClubInvitation name={shell.store?.loyalty?.name ?? 'Clube de pontos'} mark={shell.store?.name.slice(0, 1) ?? ''} enabled={shell.store?.capabilities.loyalty === true} canLogin={shell.store?.capabilities.customerLogin === true} onLogin={() => shell.goTo({ step: 'login' })} /></section>
    {!shell.store?.capabilities.customerLogin ? !phone ? <section className="shop-account__entry"><p>{tu.profile.intro}</p><button type="button" className="shop-action" onClick={() => shell.goTo({ step: 'login' })}>{tu.profile.entry}</button></section>
      : <button type="button" className="shop-account__edit" onClick={() => setPanel('profile')}>{tu.profile.edit}</button> : null}
    <p className="shop-account__notice">{accountNotice}</p>
    <section className="shop-account__rows" aria-label={tu.profile.title}>
      <Row title={tu.addresses.title} hint={shell.customer.addresses.length ? shell.customer.addresses.map((address) => address.label).join(', ') : tu.addresses.empty} onClick={() => setPanel('addresses')} />
      <Row title={tu.options.payment} hint={tu.options.paymentHint} onClick={() => setPanel('payment')} />
      <Row title={tu.options.notifications} hint={tu.options.notificationsHint} onClick={() => setPanel('notifications')} />
      {shell.store?.capabilities.branches ? <Row title={tu.options.branch} hint={preference?.label ?? tu.options.branchHint} onClick={() => setPanel('branch')} /> : null}
      <Row title={tu.options.help} hint={tu.options.helpHint} onClick={() => setPanel('help')} />
      <Row title={tu.options.privacy} hint={tu.options.privacyHint} onClick={() => setPanel('privacy')} />
    </section>
    <button type="button" className="shop-account__erase" onClick={() => setPanel('erase')}>{tu.profile.remove}</button>
    {phone ? <button type="button" className="shop-account__logout" onClick={() => setPanel('erase')}>{tu.profile.logout}</button> : null}
    {panel === 'profile' ? <Sheet title={tu.profile.edit} onClose={close}><ProfileEditor onClose={close} /></Sheet> : null}
    {panel === 'addresses' ? <Sheet title={editing === undefined ? tu.addresses.title : editing ? tu.addresses.edit : tu.addresses.add} subtitle={tu.addresses.subtitle} onClose={close}>
      {editing !== undefined ? <AddressEditor entry={editing} onClose={() => setEditing(undefined)} /> : <div className="shop-account__addresses" ref={addressList}>
        {!shell.customer.addresses.length ? <p>{tu.addresses.empty}</p> : shell.customer.addresses.map((address) => <section key={address.id} className="shop-account__address"><strong>{address.label}</strong><p>{tu.addresses.postalLabel(address.postalCode, address.number)}{address.complement ? ` · ${address.complement}` : ''}</p>
          <div><button type="button" disabled={!shell.store?.fulfillment.delivery} onClick={() => { close(); shell.useSavedAddress(address); }}>{tu.addresses.use}</button>
            <button type="button" aria-label={tu.addresses.editLabel(address.label)} onClick={() => setEditing(address)}><Icon name="person" /></button>
            <button type="button" aria-label={tu.addresses.removeLabel(address.label)} onClick={() => shell.updateDeviceProfile({ addresses: removeSavedAddress(shell.customer.addresses, address.id) })}><Icon name="trash" /></button></div>
        </section>)}
        {shell.customer.addresses.length < MAX_SAVED_ADDRESSES ? <button type="button" className="shop-action" onClick={() => setEditing(null)}><Icon name="plus" />{tu.addresses.add}</button> : <p role="status">{tu.addresses.full}</p>}
        {!shell.store?.fulfillment.delivery ? <p>{tu.addresses.unavailable}</p> : null}
      </div>}
    </Sheet> : null}
    {panel === 'payment' ? <Sheet title={tu.options.payment} onClose={close}><p>{tu.options.paymentBody}</p>{shell.cart.lines.length ? <button type="button" className="shop-action" onClick={() => { close(); void shell.enterCheckout(); }}>{tu.options.checkout}</button> : <p>{tu.options.emptyCart}</p>}</Sheet> : null}
    {panel === 'notifications' ? <Sheet title={tu.options.notifications} onClose={close}><label className="shop-check"><input type="checkbox" checked={shell.notificationsEnabled} onChange={(event) => shell.setNotificationsEnabled(event.target.checked)} /><span>{tu.options.notificationBody}</span></label><p>{tu.options.noPush}</p></Sheet> : null}
    {panel === 'branch' ? <BranchSwitcher preferredSlug={preference?.slug} onPreferred={(branch) => { writePreferredBranch(branchScope, branch, shell.customer.remembered); shell.toast('ok', tu.options.branchSaved); }} onClose={close} /> : null}
    {panel === 'help' ? <Sheet title={tu.options.help} onClose={close}><p>{shell.store?.name}</p>{shell.store?.addressLabel ? <p>{shell.store.addressLabel}</p> : null}{telephone ? <a className="shop-action" href={telephone}><Icon name="phone" />{tu.options.call}</a> : <p>{tu.options.contactUnavailable}</p>}</Sheet> : null}
    {panel === 'privacy' ? <Sheet title={tu.options.privacy} onClose={close}><p>{accountNotice}</p><label className="shop-check"><input type="checkbox" checked={shell.customer.remembered} onChange={(event) => { if (preference) writePreferredBranch(branchScope, preference, event.target.checked); shell.updateDeviceProfile({ remembered: event.target.checked }); }} /><span>{tu.profile.remember}</span></label><p>{tu.profile.memory}</p><h3 className="shop-account__notice-title">Seus dados e privacidade</h3>{controller ? <PrivacyNotice controller={controller} /> : null}</Sheet> : null}
    {panel === 'erase' ? <Sheet title={tu.profile.removeTitle} onClose={close}><p>{tu.profile.removeBody}</p><button type="button" className="shop-action is-danger" disabled={shell.paymentOpen} onClick={() => { forgetPreferredBranch(branchScope); shell.forgetDeviceProfile(); close(); shell.toast('ok', tu.profile.removed); }}>{tu.profile.erase}</button></Sheet> : null}
  </main>;
}

function ProfileEditor({ onClose }: { onClose: () => void }) {
  const shell = useShopShell(); const [name, setName] = useState(shell.customer.name);
  return <form className="shop-account__form" onSubmit={(event) => { event.preventDefault(); shell.updateDeviceProfile({ name: name.trim().slice(0, 80) }); shell.toast('ok', tu.profile.saved); onClose(); }}>
    <label className="shop-field"><span className="shop-field__label">{tu.profile.name}</span><input autoComplete="name" maxLength={80} value={name} placeholder={tu.profile.nameHint} onChange={(event) => setName(event.target.value)} /></label>
    <p>{maskedDevicePhone(shell.customer.phone)}</p><button type="button" className="shop-account__edit" onClick={() => { onClose(); shell.goTo({ step: 'login' }); }}>{tu.login.changed}</button>
    <button className="shop-action" type="submit">{tu.profile.save}</button>
  </form>;
}
function AddressEditor({ entry, onClose }: { entry: SavedAddress | null; onClose: () => void }) {
  const shell = useShopShell(); const [draft, setDraft] = useState(entry ?? { id: newSavedAddressId(), label: '', postalCode: '', number: '', complement: '', reference: '' });
  const [noNumber, setNoNumber] = useState(entry?.number === 'S/N'); const [invalid, setInvalid] = useState(false);
  const submit = (event: FormEvent) => { event.preventDefault();
    if (!draft.label.trim() || !/^\d{8}$/.test(draft.postalCode) || (!noNumber && !draft.number.trim())) { setInvalid(true); return; }
    if (!entry && shell.customer.addresses.length >= MAX_SAVED_ADDRESSES) { setInvalid(true); return; }
    const next = { ...draft, label: draft.label.trim(), number: noNumber ? 'S/N' : draft.number.trim() };
    shell.updateDeviceProfile({ addresses: upsertSavedAddress(shell.customer.addresses, next) }); shell.toast('ok', tu.addresses.saved); onClose();
  };
  return <form className="shop-account__form" onSubmit={submit}>
    <label className="shop-field"><span className="shop-field__label">{tu.addresses.label}</span><input autoFocus maxLength={24} value={draft.label} placeholder={tu.addresses.labelHint} onChange={(event) => setDraft({ ...draft, label: event.target.value })} /></label>
    <label className="shop-field"><span className="shop-field__label">{t.address.postalCodeLabel}</span><input inputMode="numeric" autoComplete="postal-code" maxLength={9} value={draft.postalCode} onChange={(event) => setDraft({ ...draft, postalCode: event.target.value.replace(/\D/g, '').slice(0, 8) })} /></label>
    <label className="shop-field"><span className="shop-field__label">{t.address.numberLabel}</span><input maxLength={12} disabled={noNumber} value={noNumber ? '' : draft.number} onChange={(event) => setDraft({ ...draft, number: event.target.value })} /></label>
    <label className="shop-check"><input type="checkbox" checked={noNumber} onChange={(event) => setNoNumber(event.target.checked)} /><span>{tu.addresses.noNumber}</span></label>
    <label className="shop-field"><span className="shop-field__label">{t.address.complementLabel}</span><input maxLength={60} value={draft.complement} onChange={(event) => setDraft({ ...draft, complement: event.target.value })} /></label>
    <label className="shop-field"><span className="shop-field__label">{tu.addresses.reference}</span><input maxLength={120} value={draft.reference} onChange={(event) => setDraft({ ...draft, reference: event.target.value })} /></label>
    {invalid ? <p role="alert">{tu.addresses.incomplete}</p> : null}
    <div className="shop-account__form-actions"><button type="button" onClick={onClose}>{tu.profile.cancel}</button><button className="shop-action" type="submit">{tu.profile.save}</button></div>
  </form>;
}
