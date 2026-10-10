import { useEffect, useRef, useState, type FormEvent } from 'react';
import { maskPhone } from '../format';
import { controllerIdentity } from '../privacy-notice';
import { PrivacyNotice } from '../components/PrivacyNotice';
import { useShopShell } from '../state/shop-shell';
import { deviceMobile, phoneEntryPatch } from '../state/device-profile';
import { tu } from '../strings-account';
import { Icon } from '../components/Icon';
import { Sheet } from '../components/Sheet';
import type { CustomerSession } from '../api-customer';
import type { CustomerAction } from '../state/customer-action';
import { EntryHero, PasswordLogin } from './PasswordLogin';
import { t } from '../strings';

/*
 * A ENTRADA DA LOJA TEM DUAS PORTAS, e o SMS deixou de ser uma delas (decisao
 * do dono de 02/10/2026, D-R3-1). A conta entra por telefone e senha
 * (`customerPasswordLogin`); sem ela, quem pode pedir como visitante preenche
 * os dados neste aparelho. O codigo por SMS nunca foi ligado em producao
 * (`PUBLIC_CUSTOMER_LOGIN=false`, nenhum provedor de SMS) e custava 1,2 KB em
 * todo carregamento da entrada. Se voltar, volta como verificacao do telefone
 * dentro da conta, nao como porta de entrada. As rotas OTP do servidor seguem
 * desligadas pela capacidade.
 */
export function LoginScreen({ action, onActionConsumed, onAuthenticated, allowVisitor = true, checkoutEntry = false }: { action?: CustomerAction | null; onActionConsumed?: () => void; onAuthenticated?: (session: CustomerSession) => void; allowVisitor?: boolean; checkoutEntry?: boolean }) {
  const shell = useShopShell();
  return shell.store?.capabilities.customerPasswordLogin ? <PasswordLogin action={action} onActionConsumed={onActionConsumed} onAuthenticated={onAuthenticated} allowVisitor={allowVisitor} checkoutEntry={checkoutEntry} /> : allowVisitor ? <DeviceProfileEntry /> : <main className="shop-entry" id="conteudo-principal"><section className="shop-entry__form"><h1>{tu.login.unavailable}</h1><p>{tu.login.unavailableBody}</p><button type="button" className="shop-entry__guest" onClick={shell.back}>{tu.login.backToBag}</button></section></main>;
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
    {shell.store ? <EntryHero store={shell.store} heading={tu.login.title} titleRef={title} backLabel={t.checkout.back} onBack={shell.back} /> : null}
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
      <button type="button" className="shop-entry__privacy" onClick={() => setPrivacy(true)}>{t.checkout.privacyLink}</button>
    </form>
    {confirm ? <Sheet title={tu.login.changed} onClose={() => setConfirm(false)}><p>{tu.login.changedBody}</p><button type="button" className="shop-action" onClick={finish}>{tu.login.changedConfirm}</button></Sheet> : null}
    {privacy ? <Sheet title={tu.options.privacy} onClose={() => setPrivacy(false)}><p>{tu.profile.local}</p>{controller ? <PrivacyNotice controller={controller} /> : null}</Sheet> : null}
  </main>;
}
