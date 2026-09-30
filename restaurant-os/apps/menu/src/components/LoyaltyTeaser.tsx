import { useShopShell } from "../state/shop-shell";
import { ta } from "../strings-app";
import { Icon } from "./Icon";
export function LoyaltyTeaser() {
  const shell = useShopShell(); const program = shell.store?.loyalty;
  if (!program || !shell.store?.capabilities.loyalty) return null;
  return <aside className="shop-loyalty"><span className="shop-loyalty__art"><Icon name="spark" /></span><div><strong>{program.name}</strong><p>{ta.loyalty.earn(program.pointsPerReal)}</p>
    {shell.account?.loyalty ? <p>{shell.account.loyalty.balance} pts</p> : null}
  </div></aside>;
}
