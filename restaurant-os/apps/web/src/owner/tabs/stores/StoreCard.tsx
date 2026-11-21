/**
 * Um cartao por loja: a marca com o anel do estado, o nome, a linha curta (o
 * estado SEMPRE em palavras) e o botao; embaixo os tres canais iguais. Canal
 * que da para tocar e botao; o resto (nao conectado, atualizando, so leitura)
 * e texto do mesmo tamanho.
 */
import type { CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import {
  channelLabel,
  channelTap,
  storeButton,
  storeLine,
  type OwnerStore,
  type OwnerStoreChannel,
  type OwnerStoresPermissions,
} from "../../../lib/owner-stores-model";
import { BrandMark } from "../../ui/Marks";
import { useOwner } from "../../use-owner";
import { sheetTitle, storeNames, type StoreSheetRequest } from "./names";

export function StoreCard({
  store,
  index,
  permissions,
  nowMs,
  onOpen,
}: {
  store: OwnerStore;
  index: number;
  permissions: OwnerStoresPermissions;
  nowMs: number;
  onOpen: (request: StoreSheetRequest) => void;
}) {
  const { t } = useTranslation();
  const { region } = useOwner();
  const names = storeNames(store, t);
  const line = storeLine(store, nowMs, region);
  const button = storeButton(store, permissions);
  const buttonLabel = button ? sheetTitle(button, [store], t) : null;

  const channel = (item: OwnerStoreChannel) => {
    const label = channelLabel(item, nowMs, region);
    const name = t(`owner.stores.channel.${item.key}`);
    const state = t(label.key, label.params);
    const tap = channelTap(store, item.key, permissions);
    const className = `ow-st-ch ow-st-ch--${label.tone}${item.updating ? " ow-st-ch--busy" : ""}`;
    const body = (
      <>
        <b>{name}</b>
        <span className="ow-st-ch__state" key={label.key}>
          {state}
        </span>
      </>
    );
    if (tap.kind === "none") {
      return (
        <div
          key={item.key}
          className={className}
          data-ow-channel={item.key}
          aria-label={t("owner.stores.aria.channelStatic", { channel: name, store: names.inline, state })}
          role="group"
        >
          {body}
        </div>
      );
    }
    const aria =
      tap.kind === "info"
        ? "owner.stores.aria.channelInfo"
        : tap.kind === "pause"
          ? "owner.stores.aria.channelPause"
          : "owner.stores.aria.channelReopen";
    return (
      <button
        key={item.key}
        type="button"
        className={className}
        data-ow-channel={item.key}
        aria-label={t(aria, { channel: name, store: names.inline, state })}
        onClick={() =>
          onOpen(
            tap.kind === "info"
              ? { kind: "info", target: tap.target, state: item.state }
              : { kind: tap.kind, target: tap.target, note: tap.note },
          )
        }
      >
        {body}
      </button>
    );
  };

  return (
    <article
      className="ow-card ow-st-card ow-in"
      style={{ "--ow-i": index } as CSSProperties}
      data-ow-store={store.id}
      aria-label={names.title}
    >
      <div className="ow-st-head">
        <span className={`ow-st-ring ow-st-ring--${line.tone}`}>
          <BrandMark name={names.title} logoUrl={store.logoUrl} size={40} />
        </span>
        <div className="ow-st-names">
          <h3>{names.title}</h3>
          <p className={`ow-st-line ow-st-line--${line.tone}`} key={line.key}>
            {t(line.key, line.params)}
          </p>
        </div>
        {button && buttonLabel ? (
          <button
            type="button"
            className={button.kind === "reopen" ? "ow-st-btn ow-st-btn--strong" : "ow-st-btn"}
            aria-label={buttonLabel}
            onClick={() => onOpen({ kind: button.kind, target: button.target, note: button.note })}
          >
            {t(button.kind === "reopen" ? "owner.stores.action.reopen" : "owner.stores.action.pause")}
          </button>
        ) : null}
      </div>
      <div className="ow-st-chs" data-ow-equal={`canais-${store.id}`} data-ow-equal-width="">
        {store.channels.map(channel)}
      </div>
    </article>
  );
}
