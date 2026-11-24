/**
 * O SINO nesta fatia: a lista simples de `need.top` (ate 3), cada uma com a
 * acao. A fila completa de avisos e da Fatia 4.
 */
import { memo } from "react";
import { needRows } from "../../lib/dono-agora-model";
import { useHome } from "../data/queries";
import { say } from "../screens/texts";
import { EmptyState, ListGroup, Row, Sheet } from "../ui";
import { useApp, useRoute } from "./context";
import { tShell } from "./texts";

export const BellSheet = memo(function BellSheet() {
  const { nav } = useApp();
  const route = useRoute();
  const open = route.folha === "avisos";
  const home = useHome();
  const need = open ? home.data?.need : undefined;
  const view = needRows(need);
  const hidden = Math.max(0, (need?.open ?? 0) - view.rows.length);
  return (
    <Sheet open={open} onClose={nav.close} title={tShell("bell.title")}>
      {view.empty ? (
        <EmptyState icon="check" title={tShell("bell.empty")} />
      ) : (
        <ListGroup note={hidden > 0 ? tShell("bell.more", { n: hidden }) : undefined}>
          {view.rows.map((row) => (
            <Row
              key={row.id}
              title={row.title}
              detail={row.detail || undefined}
              tone={row.severity === "critical" ? "alert" : row.severity === "warning" ? "warn" : "default"}
              trailing={<span className="dn-link">{say(row.action)}</span>}
              onPress={() => nav.open(row.action.route.folha, row.action.route)}
            />
          ))}
        </ListGroup>
      )}
    </Sheet>
  );
});
