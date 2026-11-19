import { Plus } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { api, type KitchenStation, type KitchenStationType, type Product } from "../../../../lib/api";
import { stationOffEffect } from "../../../../lib/station-off-effect";
import type { BulkActions } from "../../hooks/use-bulk-actions";
import type { CardapioData } from "../../hooks/use-cardapio-data";
import type { CatalogActions } from "../../hooks/use-catalog-actions";
import { defaultStationOf, makeDefaultPlan, NO_STATION, productsByStation, sortStations } from "../../model/estacoes";
import { Popover } from "../../ui/Popover";
import { Seg } from "../../ui/Seg";
import { Switch } from "../../ui/Switch";
import { TextCommit } from "../../ui/TextCommit";
import "./cardapio-producao.css";

/*
 * PRODUCAO (pedaco proprio): as estacoes que preparam os pedidos e o que
 * cada uma recebe.
 * - Nome e tipo gravam na hora (com Desfazer).
 * - Padrao: so leitura; "Tornar padrao" so quando um PATCH de ordem basta.
 * - Desligar a padrao ou a ultima ligada pede confirmacao NA LINHA (o mesmo
 *   aviso da tela de antes). Ligar e desligar nao entram no Desfazer.
 * - Cada produto e um botao: clicar escolhe a estacao para onde ele vai
 *   (PATCH do produto, pelo mesmo caminho de "Trocar estacao" em lote).
 * Comentario sem acento (catraca de i18n).
 */

export type ProducaoPlaceProps = {
  token: string | null;
  data: CardapioData;
  catalog: CatalogActions | null;
  bulk: BulkActions | null;
};

const TYPES: readonly KitchenStationType[] = ["KITCHEN", "BAR"];

export default function ProducaoPlace({ token, data, catalog, bulk }: ProducaoPlaceProps) {
  const { t } = useTranslation();
  const { stations, products } = data;
  const [confirmOff, setConfirmOff] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const [moving, setMoving] = useState<{ product: Product; anchor: HTMLElement } | null>(null);
  const [moveError, setMoveError] = useState<string | null>(null);
  const list = useMemo(() => sortStations(stations), [stations]);
  const fallback = useMemo(() => defaultStationOf(stations), [stations]);
  const byStation = useMemo(() => productsByStation(products, stations), [products, stations]);
  const manage = Boolean(catalog?.enabled);
  const creatingRef = useRef(false);
  const target = (station: KitchenStation) => ({ entity: "station" as const, id: station.id, name: station.name });

  function setActive(station: KitchenStation, isActive: boolean) {
    if (!catalog) return;
    setConfirmOff(null);
    void catalog.patch(
      target(station),
      { isActive: station.isActive },
      { isActive },
      "active",
      { key: isActive ? "cardapio.history.stationOn" : "cardapio.history.stationOff", params: { name: station.name } },
      false,
    );
  }

  async function create() {
    const name = newName.trim();
    if (!token || !catalog || creatingRef.current) return;
    if (name.length < 2) {
      setCreateError(t("cardapio.textShort", { count: 2 }));
      return;
    }
    creatingRef.current = true;
    setCreateError(null);
    try {
      const created = await api.createKitchenStation(token, { name, type: "KITCHEN" });
      catalog.note({ key: "cardapio.history.stationCreated", params: { name } }, { entity: "station", id: created.id, name });
      catalog.refresh(["station"]);
      setNewName("");
    } catch (error) {
      setCreateError(catalog.messageOf(error));
    } finally {
      creatingRef.current = false;
    }
  }

  async function moveTo(product: Product, station: KitchenStation) {
    setMoving(null);
    if (!bulk || product.kitchenStationId === station.id) return;
    setMoveError(null);
    const outcome = await bulk.runMany("station", [product], () => station.id, station.name);
    const bad = outcome?.lines.find((line) => line.tone === "bad");
    if (bad) setMoveError(t(bad.key, bad.params));
  }

  const column = (station: KitchenStation | null) => {
    const items = byStation.get(station?.id ?? NO_STATION) ?? [];
    if (!station && !items.length) return null;
    return (
      <section key={station?.id ?? NO_STATION} className="cdp-card cdp-col" aria-label={station?.name ?? t("cardapio.producao.noStation")}>
        <header>
          <h4>{station?.name ?? t("cardapio.producao.noStation")}</h4>
          <span className="cdp-qn is-zero">{items.length}</span>
          {station && !station.isActive && <span className="cdp-tag is-warn">{t("cardapio.producao.offTag")}</span>}
        </header>
        <p>
          {!station
            ? fallback
              ? t("cardapio.producao.goesToDefault", { name: fallback.name })
              : t("cardapio.producao.goesNowhere")
            : station.isActive
              ? t("cardapio.producao.colLead")
              : t("cardapio.producao.colOff")}
        </p>
        <div className="cdp-ptags">
          {items.length ? (
            items.map((product) => (
              <button
                key={product.id}
                type="button"
                className="cdp-ptag"
                aria-haspopup="menu"
                disabled={!bulk || bulk.busy !== null}
                title={t("cardapio.producao.moveHint")}
                aria-label={t("cardapio.producao.moveLabel", { name: product.name })}
                onClick={(event) => setMoving({ product, anchor: event.currentTarget })}
              >
                {product.name}
              </button>
            ))
          ) : (
            <span className="cdp-muted">{t("cardapio.producao.none")}</span>
          )}
        </div>
      </section>
    );
  };

  return (
    <div className="cdp-place cdp-prod ros-cascade">
      <div className="cdp-head">
        <div>
          <h3>{t("cardapio.producao.title")}</h3>
          <p>{t("cardapio.producao.lead")}</p>
        </div>
      </div>
      <section className="cdp-card">
        {list.map((station) => {
          const count = (byStation.get(station.id) ?? []).length;
          const plan = makeDefaultPlan(stations, station.id);
          const isDefault = fallback?.id === station.id;
          const effect = confirmOff === station.id ? stationOffEffect(station, stations) : null;
          const busy = catalog?.isPending(station.id) ?? false;
          const types = TYPES.includes(station.type) ? TYPES : [...TYPES, station.type];
          return (
            <div key={station.id} className="cdp-srow-g" data-station={station.id}>
              <div className={`cdp-srow${station.isActive ? "" : " is-off"}`}>
                <div className="cdp-nmi">
                  {manage && catalog ? (
                    <TextCommit
                      value={station.name}
                      label={t("cardapio.producao.nameLabel")}
                      placeholder={t("cardapio.producao.namePlaceholder")}
                      error={catalog.errorOf("station", station.id, "name")}
                      onCommit={(name) =>
                        catalog.patch(target(station), { name: station.name }, { name }, "name", {
                          key: "cardapio.history.stationName",
                          params: { from: station.name, to: name },
                        })
                      }
                    />
                  ) : (
                    <b>{station.name}</b>
                  )}
                  <small>{t("cardapio.produtos.count", { count })}</small>
                </div>
                {manage && catalog ? (
                  <Seg<KitchenStationType>
                    label={t("cardapio.producao.typeLabel", { name: station.name })}
                    value={station.type}
                    onChange={(type) =>
                      void catalog.patch(target(station), { type: station.type }, { type }, "type", {
                        key: "cardapio.history.stationType",
                        params: { name: station.name, type: t(`cardapio.producao.types.${type}`) },
                      })
                    }
                    options={types.map((type) => ({ value: type, label: t(`cardapio.producao.types.${type}`) }))}
                  />
                ) : (
                  <span className="cdp-state">{t(`cardapio.producao.types.${station.type}`)}</span>
                )}
                {isDefault ? (
                  <span className="cdp-btn cdp-def is-on">{t("cardapio.producao.isDefault")}</span>
                ) : (
                  <button
                    type="button"
                    className="cdp-btn cdp-def"
                    disabled={!manage || !plan.ok || busy}
                    title={plan.ok ? t("cardapio.producao.makeDefaultHint") : t(`cardapio.producao.defaultWhy.${plan.reason}`)}
                    aria-label={
                      plan.ok
                        ? t("cardapio.producao.makeDefaultLabel", { name: station.name })
                        : `${t("cardapio.producao.makeDefault")}: ${t(`cardapio.producao.defaultWhy.${plan.reason}`)}`
                    }
                    onClick={() => {
                      if (!plan.ok || !catalog) return;
                      void catalog.patch(
                        target(station),
                        { sortOrder: station.sortOrder },
                        { sortOrder: plan.sortOrder },
                        "default",
                        { key: "cardapio.history.stationDefault", params: { name: station.name } },
                      );
                    }}
                  >
                    {t("cardapio.producao.makeDefault")}
                  </button>
                )}
                {manage && catalog ? (
                  <Switch
                    checked={station.isActive}
                    label={t(station.isActive ? "cardapio.producao.onLabel" : "cardapio.producao.offLabel", { name: station.name })}
                    text={t(station.isActive ? "cardapio.producao.on" : "cardapio.producao.off")}
                    busy={busy}
                    onChange={(next) => {
                      if (!next && stationOffEffect(station, stations)) {
                        setConfirmOff(station.id);
                        return;
                      }
                      setActive(station, next);
                    }}
                  />
                ) : (
                  <span className={`cdp-state ${station.isActive ? "is-on" : "is-off"}`}>
                    {t(station.isActive ? "cardapio.producao.on" : "cardapio.producao.off")}
                  </span>
                )}
              </div>
              {catalog?.errorOf("station", station.id, "active") && (
                <p className="cdp-err cdp-srow-why" role="alert">
                  {catalog.errorOf("station", station.id, "active")}
                </p>
              )}
              {catalog?.errorOf("station", station.id, "type") && (
                <p className="cdp-err cdp-srow-why" role="alert">
                  {catalog.errorOf("station", station.id, "type")}
                </p>
              )}
              {catalog?.errorOf("station", station.id, "default") && (
                <p className="cdp-err cdp-srow-why" role="alert">
                  {catalog.errorOf("station", station.id, "default")}
                </p>
              )}
              {effect && (
                <div className="cdp-srow is-ask" role="alert">
                  <span>
                    {t(effect === "LAST_ACTIVE" ? "cardapio.producao.askLast" : "cardapio.producao.askDefault", {
                      name: station.name,
                    })}
                  </span>
                  <button type="button" className="cdp-btn" onClick={() => setConfirmOff(null)}>
                    {t("cardapio.producao.keep")}
                  </button>
                  <button type="button" className="cdp-btn is-danger" onClick={() => setActive(station, false)}>
                    {t("cardapio.producao.turnOff")}
                  </button>
                </div>
              )}
            </div>
          );
        })}
        {manage && (
          <div className="cdp-srow is-new">
            <div className="cdp-nmi">
              <input
                className="cdp-inp"
                type="text"
                value={newName}
                placeholder={t("cardapio.producao.newPlaceholder")}
                aria-label={t("cardapio.producao.newLabel")}
                aria-invalid={createError ? true : undefined}
                onChange={(event) => setNewName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void create();
                }}
              />
              {createError && (
                <small className="cdp-err" role="alert">
                  {createError}
                </small>
              )}
            </div>
            <button type="button" className="cdp-btn is-pri" onClick={() => void create()}>
              <Plus aria-hidden="true" />
              {t("cardapio.producao.add")}
            </button>
          </div>
        )}
      </section>
      <p className="cdp-note-i">{t("cardapio.producao.defaultRule")}</p>

      <div className="cdp-head">
        <div>
          <h3>{t("cardapio.producao.receivesTitle")}</h3>
          <p>{t("cardapio.producao.receivesLead")}</p>
        </div>
      </div>
      {moveError && (
        <p className="cdp-err" role="alert">
          {moveError}
        </p>
      )}
      <div className="cdp-cols">
        {list.map((station) => column(station))}
        {column(null)}
      </div>
      {moving && (
        <Popover
          anchor={moving.anchor}
          title={t("cardapio.producao.moveTitle", { name: moving.product.name })}
          onClose={() => setMoving(null)}
        >
          {list.map((station) => (
            <button
              key={station.id}
              type="button"
              role="menuitemradio"
              aria-checked={moving.product.kitchenStationId === station.id}
              onClick={() => void moveTo(moving.product, station)}
            >
              <span>{station.name}</span>
              {!station.isActive && <small>{t("cardapio.producao.offTag")}</small>}
            </button>
          ))}
        </Popover>
      )}
    </div>
  );
}
