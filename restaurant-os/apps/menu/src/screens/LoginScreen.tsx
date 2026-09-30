import { useEffect, useRef, useState, type FormEvent } from 'react';
import { maskPhone } from '../format';
import { controllerIdentity, privacyNoticeLines } from '../privacy-notice';
import { useShopShell } from '../state/shop-shell';
import { deviceMobile, phoneEntryPatch } from '../state/device-profile';
import { tu } from '../strings-account';
import { Icon } from '../components/Icon';
import { Sheet } from '../components/Sheet';

export function LoginScreen() {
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
