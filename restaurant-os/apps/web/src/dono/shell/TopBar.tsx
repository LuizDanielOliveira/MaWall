/**
 * TOPO: nome do app, sino (contagem de avisos abertos) e conta. So a
 * contagem do sino renderiza quando muda (`useNeedCount`).
 */
import { memo } from "react";
import { useNeedCount } from "../data/queries";
import { IconButton } from "../ui";
import { useApp } from "./context";
import { tShell } from "./texts";

export const TopBar = memo(function TopBar() {
  const { nav, can } = useApp();
  const alerts = can?.alerts === true;
  const count = useNeedCount(alerts);
  const bellLabel =
    !alerts || count === 0
      ? tShell("bell.label")
      : count === 1
        ? tShell("bell.labelCount.one")
        : tShell("bell.labelCount.many", { n: count });
  return (
    <header className="dn-top">
      <h1 className="dn-top__name">{tShell("app.name")}</h1>
      <div className="dn-top__actions">
        {alerts ? (
          <IconButton
            icon="bell"
            label={bellLabel}
            badge={count > 0 ? count : undefined}
            onPress={() => nav.open("avisos")}
          />
        ) : null}
        <IconButton icon="account" label={tShell("account.label")} onPress={() => nav.open("conta")} />
      </div>
    </header>
  );
});
