/**
 * A CONTA: nome, loja e "Sair". Sair apaga a copia do aparelho antes de
 * encerrar a sessao (a entrada troca para a tela de entrar).
 */
import { memo, useState } from "react";
import { Button, ListGroup, Row, Sheet } from "../ui";
import { useApp, useRoute } from "./context";
import { tShell } from "./texts";

export const AccountSheet = memo(function AccountSheet() {
  const { nav, bootstrap, signOut } = useApp();
  const route = useRoute();
  const [leaving, setLeaving] = useState(false);
  const user = bootstrap?.user;
  const branch = bootstrap?.branch;
  const leave = () => {
    if (leaving) return;
    setLeaving(true);
    void signOut().finally(() => setLeaving(false));
  };
  return (
    <Sheet
      open={route.folha === "conta"}
      onClose={nav.close}
      title={tShell("account.title")}
      footer={
        <Button variant="soft" full size="lg" icon="back" busy={leaving} onPress={leave}>
          {leaving ? tShell("account.signingOut") : tShell("account.signOut")}
        </Button>
      }
    >
      <ListGroup note={tShell("account.signOutNote")}>
        {user ? <Row title={user.name} detail={user.email || undefined} /> : null}
        {branch ? <Row title={tShell("account.store")} detail={branch.name} /> : null}
      </ListGroup>
    </Sheet>
  );
});
