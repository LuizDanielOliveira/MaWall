/**
 * A FAIXA DAS LOJAS no topo de Agora. Toque na faixa abre a folha Lojas (na
 * loja do problema, quando ha). Pausa ativa: "Reabrir" ao lado, um toque,
 * sem confirmacao; depois, "Pausar de novo" por 10 s. Erro: a frase fica na
 * propria faixa com "Tentar de novo". Sem `storesPause` ou sem conexao: so
 * abre a folha.
 */
import { memo, useState } from "react";
import { failedLine, storesStrip, writeErrorLine } from "../../../lib/dono-stores-model";
import type { OwnerHome } from "../../contract";
import { useReopenStores, useStoreWrites, useWriteActions } from "../../data/mutations";
import type { Region } from "../../shell/context";
import { useApp } from "../../shell/context";
import { Banner, type BannerProps } from "../../ui";
import { say, t } from "../texts";

type Props = {
  stores: OwnerHome["stores"];
  open: OwnerHome["open"];
  nowMs: number;
  region: Region;
  canPause: boolean;
  online: boolean;
};

export const StoresStrip = memo(function StoresStrip({ stores, open, nowMs, region, canPause, online }: Props) {
  const { nav } = useApp();
  const writes = useStoreWrites();
  const { reopen } = useReopenStores();
  const actions = useWriteActions();
  const [writeId, setWriteId] = useState<string | null>(null);
  const strip = storesStrip({ stores, open }, { nowMs, region });
  if (!strip) return null;

  const mine = writeId ? writes.find((item) => item.id === writeId) ?? null : null;
  let action: BannerProps["action"];
  let problem: string | null = null;
  if (mine && (mine.phase === "sending" || mine.phase === "slow")) {
    action = {
      label: mine.kind === "reopen" ? t("strip.reopening") : t("line.sending"),
      busy: true,
      onPress: () => undefined,
    };
  } else if (mine && mine.phase === "failed") {
    problem = mine.outcome?.failed[0]
      ? mine.outcome.failed[0].message ?? say(failedLine(mine.kind, mine.outcome.failed[0].channel))
      : say(writeErrorLine(mine.error));
    if (canPause && online) {
      action = {
        label: t("act.retry"),
        onPress: () => {
          const handle = actions.retry(mine.id);
          if (handle) setWriteId(handle.id);
        },
      };
    }
  } else if (mine && mine.undoUntil !== null && (mine.phase === "done" || mine.phase === "partial")) {
    if (mine.phase === "partial" && mine.outcome?.failed[0]) {
      problem = mine.outcome.failed[0].message ?? say(failedLine(mine.kind, mine.outcome.failed[0].channel));
    }
    if (canPause && online) {
      action = {
        label: mine.kind === "reopen" ? t("strip.repause") : t("act.undo"),
        onPress: () => {
          const handle = actions.undo(mine.id);
          if (handle) setWriteId(handle.id);
        },
      };
    }
  } else if (strip.action?.kind === "reopen" && canPause && online) {
    const pairs = strip.action.pairs;
    action = {
      label: t("strip.reopen"),
      onPress: () => setWriteId(reopen(pairs).id),
    };
  }

  const focus = strip.action?.kind === "see" ? strip.action.storeId : null;
  const extra = problem ?? (strip.extra ? say(strip.extra) : null);
  return (
    <Banner
      tone={problem ? "alert" : strip.tone}
      className="dn-agora__strip"
      onPress={() => nav.open("lojas", { loja: focus })}
      action={action}
      live
    >
      <span className="dn-agora__strip-main">{say(strip.main)}</span>
      {extra ? <span className="dn-agora__strip-extra">{extra}</span> : null}
    </Banner>
  );
});
