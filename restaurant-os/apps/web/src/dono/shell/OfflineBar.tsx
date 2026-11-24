/**
 * FAIXA GLOBAL "Sem conexao: mostrando 20:14". Aparece quando o aparelho diz
 * que nao tem rede OU a ultima leitura da home falhou por rede/prazo. A hora
 * e a do dado na tela (nunca some o dado: so avisa de quando ele e).
 */
import { memo } from "react";
import { offlineLine } from "../../lib/dono-agora-model";
import { useHome } from "../data/queries";
import { isOfflineError } from "../data/http";
import { Banner } from "../ui";
import { useApp } from "./context";
import { useNavigatorOnline } from "./hooks";
import { tShell, type ShellKey } from "./texts";

export const OfflineBar = memo(function OfflineBar() {
  const { region } = useApp();
  const online = useNavigatorOnline();
  const home = useHome();
  const failedByNetwork = home.isError && isOfflineError(home.error) && !home.isFetching;
  if (online && !failedByNetwork) return null;
  const phrase = offlineLine(home.dataUpdatedAt, region);
  return (
    <Banner tone="warn" icon="offline" live className="dn-offline">
      {tShell(phrase.key as ShellKey, phrase.vars as Record<string, string>)}
    </Banner>
  );
});
