import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { api, newClientRequestId, type Quote } from '../api';
import { apiCustomer, type CustomerAddress, type CustomerSession } from '../api-customer';
import { EMPTY_ADDRESS_FORM, type AddressForm } from '../state/address-form';
import { AddressStep } from '../state/lazy-screens';
import { createQuoteMemory } from '../state/quote-session';
import { useShopShell } from '../state/shop-shell';
import { Sheet } from './Sheet';
import { Icon } from './Icon';
import '../shop-account-address.css';

export function AccountAddressManager({ account, onClose }: { account: CustomerSession; onClose(): void }) {
  const shell = useShopShell(); const store = shell.store!;
  const [editing, setEditing] = useState<string | null | undefined>(undefined);
  const [initial, setInitial] = useState<AddressForm | null>(null);
  const [label, setLabel] = useState('Casa');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true); const running = useRef(false);
  const token = useRef<string | undefined>(account.token); token.current = shell.account?.token;
  const labelInput = useRef<HTMLInputElement>(null);
  const command = useRef<{ signature: string; key: string } | null>(null);
  const memory = useMemo(() => createQuoteMemory({ refreshSession: async () => (await api.session(store.slug)).cartSession }), [store.slug, account.token]);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const valid = () => alive.current && token.current === account.token;
  const refresh = async () => { const profile = await apiCustomer.me(store.slug, account.token); if (valid()) shell.setAccount({ ...profile, token: account.token }); };
  const run = async (work: () => Promise<void>) => { if (running.current || shell.paymentOpen) return; running.current = true; setBusy(true); setError(null); try { await work(); } catch { if (valid()) setError('Não foi possível salvar esta alteração. Tente novamente.'); } finally { running.current = false; if (valid()) setBusy(false); } };
  const fullAddress = (address: CustomerAddress): AddressForm => ({ ...EMPTY_ADDRESS_FORM, postalCode: address.postalCode, number: address.number, withoutNumber: address.number === 'S/N', complement: address.complement ?? '', reference: address.reference ?? '' });
  const open = (address?: CustomerAddress) => {
    if (!address) { setInitial(null); setLabel('Casa'); setEditing(null); setError(null); command.current = null; return; }
    void run(async () => { const full = await apiCustomer.address(store.slug, account.token, address.id); if (!valid()) return; setInitial(fullAddress(full)); setLabel(full.label); setEditing(full.id); command.current = null; });
  };
  const save = (_form: AddressForm, quote: Quote) => {
    if (!label.trim()) { setError('Dê um nome para este endereço, como Casa ou Trabalho.'); labelInput.current?.focus(); return; }
    if (!quote.quoteToken) return;
    void run(async () => {
      const signature = JSON.stringify([account.token, editing, label.trim(), quote.quoteToken]);
      if (command.current?.signature !== signature) command.current = { signature, key: newClientRequestId() };
      if (editing) await apiCustomer.updateAddress(store.slug, account.token, editing, label.trim(), quote.quoteToken!, command.current.key);
      else await apiCustomer.saveAddress(store.slug, account.token, label.trim(), quote.quoteToken!, command.current.key);
      await refresh(); if (!valid()) return; setEditing(undefined); shell.toast('ok', 'Endereço salvo na sua conta.');
    });
  };
  return <Sheet title={editing === undefined ? 'Meus endereços' : editing ? 'Editar endereço' : 'Novo endereço'} subtitle="Seus endereços acompanham sua conta nas filiais desta rede." onClose={busy ? () => {} : onClose}>
    {editing === undefined ? <div className="shop-account__addresses">
      {!account.addresses.length ? <p>Adicione Casa, Trabalho ou outro endereço para facilitar a próxima entrega.</p> : null}
      {account.addresses.map(address => <section className="shop-account__address" key={address.id}><strong>{address.label}</strong><p>{address.street}, {address.number} · {address.city}</p><div>
        <button type="button" disabled={busy || !store.fulfillment.delivery || shell.paymentOpen} onClick={() => void run(async () => { const full = await apiCustomer.address(store.slug, account.token, address.id); if (!valid()) return; onClose(); shell.useSavedAddress({ id: full.id, label: full.label, postalCode: full.postalCode, number: full.number, complement: full.complement ?? '', reference: full.reference ?? '' }); })}>Usar nesta entrega</button>
        <button type="button" disabled={busy || shell.paymentOpen} onClick={() => open(address)}>Editar</button>
        <button type="button" disabled={busy || shell.paymentOpen} aria-label={`Remover endereço ${address.label}`} onClick={() => void run(async () => { await apiCustomer.deleteAddress(store.slug, account.token, address.id, newClientRequestId()); await refresh(); })}><Icon name="trash" /></button>
      </div></section>)}
      <button type="button" className="shop-action" disabled={busy || account.addresses.length >= 5 || shell.paymentOpen} onClick={() => open()}>Adicionar endereço</button>
      {account.addresses.length >= 5 ? <p>Até 5 endereços. Remova um para adicionar outro.</p> : null}
    </div> : <div><button type="button" className="shop-account__edit" disabled={busy} onClick={() => setEditing(undefined)}>Voltar aos endereços</button><label className="shop-field"><span className="shop-field__label">Nome do endereço</span><input ref={labelInput} value={label} maxLength={24} disabled={busy} placeholder="Casa, Trabalho…" onChange={event => setLabel(event.target.value)} /></label>
      <fieldset disabled={busy} className="shop-account-address-editor"><Suspense fallback={<p role="status">Abrindo endereço…</p>}><AddressStep key={editing ?? 'new'} embedded account={account} slug={store.slug} currency={store.currency} locale={store.locale} initial={initial} memory={memory} cart={{ subtotalCents: 0, couponCode: null, items: [] }} allowMap={store.capabilities.addressMap} allowPickup={false} confirmLabel={busy ? 'Salvando…' : 'Salvar endereço'} onConfirm={save} onPickup={() => {}} onBack={() => setEditing(undefined)} /></Suspense></fieldset>
    </div>}
    {error ? <p role="alert" className="shop-field__error">{error}</p> : null}
  </Sheet>;
}
