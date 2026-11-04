import { realBrandId, useBrandLens } from "../../lib/brand-lens";
import { productInBrand } from "../../lib/brand-lens-scope";
import { useSectionPortalTarget } from "../../lib/section-portals";
import { operatorErrorMessage } from "../../lib/operator-error";
import { invalidateDeliveryQueries } from "../../realtime/delivery-query-invalidation";
import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  X,
  Plus,
  Minus,
  Bike,
  Loader2,
  Search,
  AlertTriangle,
} from "lucide-react";
import { api } from "../../lib/api";
import { useDialogLifecycle } from "../../ui/dialog-lifecycle";
import { applyPressOrigin } from "../../ui/press-origin";
import { formatCurrency } from "../../ui/formatters";
import { AddressPicker, type ChosenAddress } from "./AddressPicker";
import "./new-delivery-v2.css";

/**
 * "Nova entrega" (a partir de Pedidos): o cliente quer pedir para entrega. O
 * operador escolhe PRODUTOS REAIS do cardapio (total calculado do preco real),
 * informa nome/telefone e ESCOLHE o endereco numa busca com mapa ao lado
 * (`AddressPicker`) — em vez de digitar um texto e torcer para o geocoder
 * acertar, que e o que fazia o pedido morrer em "fora do raio de entrega".
 * A entrega nasce PENDING e aparece na hora no board de Rotas & Entregas.
 */
export function NewDeliveryModal({
  token,
  onClose,
}: {
  token: string;
  onClose: (created?: boolean) => void;
}) {
  const portalTarget = useSectionPortalTarget();
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  const descriptionId = useId();
  const [customerName, setCustomerName] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState<ChosenAddress | null>(null);
  const [search, setSearch] = useState("");
  const [qty, setQty] = useState<Record<string, number>>({});
  const [overrideReason, setOverrideReason] = useState("");
  useDialogLifecycle(dialogRef, () => onClose());
  // ORIGEM (Movimento Brasa): antes do primeiro quadro, o dialogo descobre
  // onde foi o toque que o abriu e escala a partir dali (a folha le
  // `--ros-origin-x/y`; sem toque recente, nasce do centro).
  useLayoutEffect(() => {
    if (dialogRef.current) applyPressOrigin(dialogRef.current);
  }, []);

  const productsQuery = useQuery({
    queryKey: ["products", "delivery-picker"],
    queryFn: () => api.products(token, { isActive: true }),
    enabled: Boolean(token),
  });
  // Dentro de uma marca, o pedido e dela e so oferece o cardapio dela.
  const { activeBrandId } = useBrandLens();
  const products = useMemo(
    () =>
      (productsQuery.data ?? []).filter(
        (p) => p.isActive && productInBrand(p, activeBrandId),
      ),
    [activeBrandId, productsQuery.data],
  );
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q
      ? products.filter((p) => p.name.toLowerCase().includes(q))
      : products;
  }, [products, search]);

  const priceById = useMemo(
    () => new Map(products.map((p) => [p.id, p.priceCents])),
    [products],
  );
  const total = Object.entries(qty).reduce(
    (s, [id, q]) => s + (priceById.get(id) ?? 0) * q,
    0,
  );
  const itemCount = Object.values(qty).reduce((s, q) => s + q, 0);

  const bump = (id: string, delta: number) =>
    setQty((cur) => {
      const next = Math.max(0, (cur[id] ?? 0) + delta);
      const copy = { ...cur };
      if (next === 0) delete copy[id];
      else copy[id] = next;
      return copy;
    });

  const create = useMutation({
    mutationFn: () =>
      api.deliveryCreate(token, {
        customerName,
        phone: phone || undefined,
        address: address?.label ?? "",
        // O ponto CONFIRMADO na tela viaja com o pedido. Sem isto o servidor
        // re-geocodificaria o texto e poderia discordar do que o operador viu.
        lat: address?.lat,
        lng: address?.lng,
        outOfRangeReason:
          address?.outOfRange && overrideReason.trim().length >= 3
            ? overrideReason.trim()
            : undefined,
        ...(realBrandId(activeBrandId)
          ? { brandId: realBrandId(activeBrandId) as string }
          : {}),
        items: Object.entries(qty).map(([productId, q]) => ({
          productId,
          qty: q,
        })),
      }),
    onSuccess: () => {
      void invalidateDeliveryQueries(queryClient);
      queryClient.invalidateQueries({ queryKey: ["orders"] });
      queryClient.invalidateQueries({ queryKey: ["kitchen"] });
      queryClient.invalidateQueries({ queryKey: ["bar"] });
      onClose(true);
    },
  });

  const needsOverride = Boolean(address?.outOfRange);
  const overrideReady = overrideReason.trim().length >= 3;
  const canSubmit =
    customerName.trim().length >= 2 &&
    address !== null &&
    address.confirmed !== false &&
    address.quoteStatus === "ready" &&
    address.addressComplete === true &&
    itemCount > 0 &&
    (!needsOverride || overrideReady);

  // A taxa entra no total mesmo fora do raio: liberada a excecao, e ela que o
  // servidor cobra. O rodape precisa dizer o mesmo numero que a comanda.
  const feeCents = address?.quoteStatus === "ready" ? address.feeCents : null;

  if (!portalTarget) return null;
  return createPortal(
    <div
      className="ndl-overlay rd-new-delivery-backdrop"
      data-ui-version="2"
      data-ui-scope="portal"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="ndl-modal is-wide rd-new-delivery"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        tabIndex={-1}
      >
        <header className="ndl-head">
          <div>
            <h3 id={titleId}>
              <Bike size={17} /> {t("delivery.new.title")}
            </h3>
            <p id={descriptionId} className="sr-only">
              {t("delivery.new.description")}
            </p>
          </div>
          <button
            type="button"
            className="ndl-x"
            onClick={() => onClose()}
            aria-label={t("delivery.new.closeAria")}
          >
            <X size={18} />
          </button>
        </header>

        <div className="ndl-body">
          <div className="ndl-fields">
            <label>
              {t("delivery.new.customer")}
              <input
                data-autofocus
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder={t("delivery.new.customerPlaceholder")}
              />
            </label>
            <label>
              {t("delivery.new.phone")}
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder={t("delivery.new.phonePlaceholder")}
              />
            </label>
          </div>

          <section className="ndl-section">
            <h4>{t("delivery.new.address")}</h4>
            <AddressPicker
              token={token}
              value={address}
              onChange={(next) => {
                setAddress(next);
                if (!next?.outOfRange) setOverrideReason("");
              }}
            />
          </section>

          {needsOverride && (
            <div className="ndl-override" role="group">
              <p>
                <AlertTriangle size={14} />
                {t("delivery.new.overrideTitle", {
                  km: address?.distanceKm ?? "—",
                })}
              </p>
              <input
                value={overrideReason}
                onChange={(e) => setOverrideReason(e.target.value)}
                placeholder={t("delivery.new.overridePlaceholder")}
                aria-label={t("delivery.new.overridePlaceholder")}
              />
              <small>{t("delivery.new.overrideHelp")}</small>
            </div>
          )}

          <section className="ndl-section">
            <h4>{t("delivery.new.itemsTitle")}</h4>
            <div className="ndl-menu">
              <div className="ndl-menu-search">
                <Search size={14} />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t("delivery.new.searchPlaceholder")}
                />
              </div>
              <div className="ndl-menu-list">
                {productsQuery.isLoading && (
                  <p className="ndl-muted">{t("delivery.new.loadingMenu")}</p>
                )}
                {/* CARDAPIO QUE NAO CARREGOU NAO E CARDAPIO VAZIO. Sem este
                    ramo, um GET /products rejeitado caia na mesma frase do
                    tenant sem produtos: o operador com o cliente na linha lia
                    "nenhum produto" numa loja que TEM cardapio, sem motivo e
                    sem saida. */}
                {productsQuery.isError && (
                  <div className="ndl-quote is-out" role="alert">
                    <AlertTriangle size={14} />
                    <span>
                      {operatorErrorMessage(
                        productsQuery.error,
                        t,
                        t("delivery.new.menuLoadError"),
                      )}
                    </span>
                    <button
                      type="button"
                      className="ndl-quote-btn"
                      onClick={() => void productsQuery.refetch()}
                    >
                      {t("common.retry")}
                    </button>
                  </div>
                )}
                {filtered.map((p) => (
                  <div
                    key={p.id}
                    className={`ndl-prod${qty[p.id] ? " is-picked" : ""}`}
                  >
                    <div className="ndl-prod-info">
                      <strong>{p.name}</strong>
                      <span>{formatCurrency(p.priceCents)}</span>
                    </div>
                    <div className="ndl-stepper">
                      <button
                        type="button"
                        onClick={() => bump(p.id, -1)}
                        disabled={!qty[p.id]}
                        aria-label={t("delivery.new.removeItemAria", {
                          name: p.name,
                        })}
                      >
                        <Minus size={13} />
                      </button>
                      <b aria-live="polite">{qty[p.id] ?? 0}</b>
                      <button
                        type="button"
                        onClick={() => bump(p.id, +1)}
                        aria-label={t("delivery.new.addItemAria", {
                          name: p.name,
                        })}
                      >
                        <Plus size={13} />
                      </button>
                    </div>
                  </div>
                ))}
                {!productsQuery.isLoading &&
                  !productsQuery.isError &&
                  filtered.length === 0 && (
                    <p className="ndl-muted">
                      {search.trim()
                        ? t("delivery.new.noSearchResults")
                        : t("delivery.new.noProducts")}
                    </p>
                  )}
              </div>
            </div>
          </section>
        </div>

        <footer className="ndl-foot">
          <div className="ndl-total">
            <span>
              {t("delivery.new.items", { count: itemCount })}
              {feeCents !== null && feeCents > 0
                ? ` ${t("delivery.new.feePart", {
                    fee: formatCurrency(feeCents),
                  })}`
                : ""}
            </span>
            <strong>{feeCents === null ? t("delivery.new.totalPending") : formatCurrency(total + feeCents)}</strong>
          </div>
          <button
            type="button"
            className="ndl-submit"
            disabled={!canSubmit || create.isPending}
            onClick={() => create.mutate()}
          >
            {create.isPending ? (
              <Loader2 size={15} className="ndl-spin" />
            ) : (
              <Bike size={15} />
            )}
            {create.isPending
              ? t("delivery.new.creating")
              : t("delivery.new.create")}
          </button>
        </footer>
        {create.isError && (
          <p className="ndl-err" role="alert">
            {/* O motivo REAL do servidor, nao uma frase generica: "fora do raio
                de entrega (10 km)" diz o que fazer; "verifique o endereco" nao. */}
            {operatorErrorMessage(
              create.error,
              t,
              t("delivery.new.createError"),
            )}
          </p>
        )}
      </div>
    </div>,
    portalTarget,
  );
}
