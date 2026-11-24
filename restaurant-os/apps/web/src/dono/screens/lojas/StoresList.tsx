/**
 * A lista da folha Lojas: a acao de todas, o retorno da ultima escrita (com
 * "Desfazer" / "Pausar de novo" por 10 s) e uma secao por loja com uma linha
 * por canal conectado.
 */
import type { UseQueryResult } from "@tanstack/react-query";
import { useEffect } from "react";
import {
  channelLine,
  channelNameKey,
  doneLine,
  failedLine,
  reopenPairs,
  writeErrorLine,
} from "../../../lib/dono-stores-model";
import type { OwnerStore, OwnerStores } from "../../contract";
import { serverNow } from "../../data/clock";
import {
  pairWriteOf,
  useReopenStores,
  useStoreWrites,
  useWriteActions,
  type WriteState,
} from "../../data/mutations";
import { useApp } from "../../shell/context";
import { useTick } from "../../shell/hooks";
import { Banner, Button, EmptyState, ErrorLine, ListGroup, Row, Skeleton, type BannerProps } from "../../ui";
import { say, t, type ScreenKey } from "../texts";

type Props = {
  query: UseQueryResult<OwnerStores>;
  focusStoreId: string | null;
  followId: string | null;
  onFollow: (id: string) => void;
  online: boolean;
};

export function StoresList({ query, focusStoreId, followId, onFollow, online }: Props) {
  const { nav, can, region, bootstrap } = useApp();
  const writes = useStoreWrites();
  const { reopen } = useReopenStores();
  const actions = useWriteActions();
  useTick(30_000);
  const nowMs = serverNow();
  const data = query.data ?? null;
  const canAct = can?.storesPause === true;

  // Loja em foco (aviso "Ver loja" ou toque na faixa): rola ate ela.
  useEffect(() => {
    if (!focusStoreId || !data) return;
    document.getElementById(`dn-loja-${focusStoreId}`)?.scrollIntoView({ block: "start" });
  }, [focusStoreId, data]);

  if (!data) {
    if (query.isError) {
      return <ErrorLine message={t("stores.error")} busy={query.isFetching} onRetry={() => void query.refetch()} />;
    }
    return <Skeleton lines={4} height="3.5rem" />;
  }
  if (data.stores.length === 0) return <EmptyState icon="store" title={t("stores.empty")} />;

  const followed = followId ? writes.find((item) => item.id === followId) ?? null : null;
  const reopenAll = reopenPairs(data, "all", null, nowMs);
  const anySelling = data.stores.some((store) =>
    store.channels.some((channel) => channel.canPause && (channel.state === "open" || channel.state === "unknown")),
  );

  const startReopen = (pairs: ReturnType<typeof reopenPairs>) => {
    if (pairs.length === 0) return;
    onFollow(reopen(pairs).id);
  };

  return (
    <div className="dn-lojas">
      {!canAct ? (
        <p className="dn-lojas__note" data-dn-message="">
          {t("stores.readOnly")}
        </p>
      ) : !online ? (
        <p className="dn-lojas__note" data-dn-message="">
          {t("go.offline")}
        </p>
      ) : null}

      {canAct && data.stores.length > 1 ? (
        anySelling || reopenAll.length === 0 ? (
          <Button variant="soft" full icon="pause" disabled={!online} onPress={() => nav.open("pausa", { loja: "todas" })}>
            {t("stores.pauseAll")}
          </Button>
        ) : (
          <Button variant="soft" full icon="play" disabled={!online} onPress={() => startReopen(reopenAll)}>
            {t("stores.reopenAll")}
          </Button>
        )
      ) : null}

      {followed ? (
        <WriteBanner
          state={followed}
          nowMs={nowMs}
          canAct={canAct && online}
          onRetry={() => {
            const handle = actions.retry(followed.id);
            if (handle) onFollow(handle.id);
          }}
          onUndo={() => {
            const handle = actions.undo(followed.id);
            if (handle) onFollow(handle.id);
          }}
        />
      ) : null}

      {data.stores.map((store) => (
        <StoreGroup
          key={store.id}
          store={store}
          writes={writes}
          nowMs={nowMs}
          userName={bootstrap?.user.name ?? null}
          canAct={canAct}
          online={online}
          onPause={() => nav.open("pausa", { loja: store.id })}
          onReopen={startReopen}
          onRetry={(id) => {
            const handle = actions.retry(id);
            if (handle) onFollow(handle.id);
          }}
          region={region}
        />
      ))}
    </div>
  );
}

/* ------------------------------------------------- retorno da escrita */

function WriteBanner({
  state,
  nowMs,
  canAct,
  onRetry,
  onUndo,
}: {
  state: WriteState;
  nowMs: number;
  canAct: boolean;
  onRetry: () => void;
  onUndo: () => void;
}) {
  const { region } = useApp();
  if (state.phase === "sending" || state.phase === "slow") {
    return (
      <Banner tone="info" icon="clock" live className="dn-lojas__result">
        {state.phase === "slow" ? t("line.slow") : t("line.sending")}
      </Banner>
    );
  }
  if (state.phase === "failed" && !state.outcome) {
    return (
      <Banner
        tone="alert"
        live
        className="dn-lojas__result"
        action={canAct ? { label: t("act.retry"), onPress: onRetry } : undefined}
      >
        {say(writeErrorLine(state.error))}
      </Banner>
    );
  }
  if (!state.outcome) return null;
  const okCount = state.outcome.ok.length;
  let action: BannerProps["action"];
  if (canAct && state.undoUntil !== null && okCount > 0) {
    action = { label: state.kind === "reopen" ? t("act.repause") : t("act.undo"), onPress: onUndo };
  } else if (canAct && state.outcome.failed.length > 0) {
    action = { label: t("act.retry"), onPress: onRetry };
  }
  if (okCount === 0) {
    return (
      <Banner tone="alert" live className="dn-lojas__result" action={action}>
        {state.outcome.failed[0]
          ? state.outcome.failed[0].message ?? say(failedLine(state.kind, state.outcome.failed[0].channel))
          : t("err.other")}
      </Banner>
    );
  }
  // Sucesso antigo sem acao: a lista ja diz tudo, a faixa sai.
  if (!action && state.outcome.failed.length === 0) return null;
  return (
    <Banner tone={state.outcome.failed.length > 0 ? "warn" : "ok"} live className="dn-lojas__result" action={action}>
      {say(doneLine(state.kind, state.outcome, { nowMs, region }))}
    </Banner>
  );
}

/* ------------------------------------------------------------- loja */

function StoreGroup({
  store,
  writes,
  nowMs,
  userName,
  canAct,
  online,
  onPause,
  onReopen,
  onRetry,
  region,
}: {
  store: OwnerStore;
  writes: readonly WriteState[];
  nowMs: number;
  userName: string | null;
  canAct: boolean;
  online: boolean;
  onPause: () => void;
  onReopen: (pairs: ReturnType<typeof reopenPairs>) => void;
  onRetry: (id: string) => void;
  region: ReturnType<typeof useApp>["region"];
}) {
  const pausable = store.channels.some((channel) => channel.canPause);
  const paused = reopenPairs({ asOf: "", closesAt: null, stores: [store] }, store.id, null, nowMs);
  return (
    <section className="dn-lojas__store" id={`dn-loja-${store.id}`}>
      <div className="dn-lojas__head">
        <h2 className="dn-lojas__name">{store.name}</h2>
        {canAct ? (
          <div className="dn-lojas__acts">
            {paused.length > 1 ? (
              <Button variant="soft" disabled={!online} onPress={() => onReopen(paused)}>
                {t("act.reopen")}
              </Button>
            ) : null}
            {pausable ? (
              <Button variant="soft" icon="pause" disabled={!online} onPress={onPause}>
                {t("act.pause")}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
      <ListGroup>
        {store.channels.map((channel) => {
          const line = channelLine(channel, { nowMs, region, userName });
          const pending = pairWriteOf(writes, { storeId: store.id, channel: channel.key });
          const name = t(channelNameKey(channel.key) as ScreenKey);
          const failed = pending?.phase === "failed";
          const sending = pending?.phase === "sending" || pending?.phase === "slow";
          let detail: string;
          if (sending) detail = pending.phase === "slow" ? t("line.slow") : t("line.sending");
          else if (failed) {
            const head = say(failedLine(pending.kind, channel.key));
            const why = pending.message ?? (pending.error ? say(writeErrorLine(pending.error)) : null);
            detail = why ? `${head}. ${why}` : head;
          } else {
            detail = [say(line.main), line.by ? say(line.by) : null].filter(Boolean).join(" · ");
          }
          const canReopenHere =
            canAct && !sending && !failed && (line.state === "paused" || line.state === "returning") && channel.canReopen;
          return (
            <Row
              key={channel.key}
              title={name}
              detail={
                <>
                  <span data-dn-message="">{detail}</span>
                  {line.note && !failed ? <span className="dn-lojas__rownote">{line.note}</span> : null}
                </>
              }
              tone={failed ? "alert" : line.tone === "alert" ? "alert" : line.tone === "warn" ? "warn" : line.tone === "info" ? "muted" : "default"}
              trailing={
                failed && canAct ? (
                  <Button variant="ghost" disabled={!online} onPress={() => onRetry(pending.id)}>
                    {t("act.retry")}
                  </Button>
                ) : canReopenHere ? (
                  <Button
                    variant="ghost"
                    disabled={!online}
                    onPress={() => onReopen([{ storeId: store.id, channel: channel.key }])}
                  >
                    {t("act.reopen")}
                  </Button>
                ) : undefined
              }
            />
          );
        })}
      </ListGroup>
    </section>
  );
}

