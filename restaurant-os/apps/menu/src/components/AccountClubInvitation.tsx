import '../shop-loyalty-account.css';

/** Public invitation only: no balance, reward or account is inferred from a phone. */
export function AccountClubInvitation({ name, mark, enabled = false, canLogin = false, onLogin, detail }: {
  name: string; mark: string; enabled?: boolean; canLogin?: boolean; onLogin?: () => void; detail?: string;
}) {
  return <div className="shop-club__card shop-club__card--invitation">
    <span className="shop-club__mark" aria-hidden="true">{mark}</span>
    <p className="shop-club__eyebrow">{name}</p>
    <h2>{enabled ? 'Seus pedidos podem render recompensas' : 'Clube indisponível'}</h2>
    <p>{detail ?? (enabled ? 'Entre na sua conta para acompanhar seus pontos e as recompensas desta filial.' : 'Esta filial ainda não disponibilizou o Clube de pontos.')}</p>
    {canLogin && onLogin ? <button type="button" className="shop-club__join" onClick={onLogin}>Entrar ou criar conta</button> : null}
  </div>;
}
