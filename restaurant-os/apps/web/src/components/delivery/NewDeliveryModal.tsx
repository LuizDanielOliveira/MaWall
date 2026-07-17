import { useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { X, Plus, Minus, Bike, Loader2, Search, MapPin } from "lucide-react";
import { api, type DeliveryQuote } from "../../lib/api";
import { useDialogLifecycle } from "../../ui/dialog-lifecycle";

/**
 * "Nova entrega" (a partir de Pedidos): o cliente quer pedir para entrega. O
 * operador escolhe PRODUTOS REAIS do cardapio (total calculado do preco real),
 * informa nome/telefone e o ENDERECO (geocodificado de verdade no backend). A
 * entrega nasce PENDING e aparece na hora no board de Rotas & Entregas.
 */
const brl = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export function NewDeliveryModal({ token, onClose }: { token: string; onClose: (created?: boolean) => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  const descriptionId = useId();
  const [customerName, setCustomerName] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [search, setSearch] = useState("");
  const [qty, setQty] = useState<Record<string, number>>({});
  const [quote, setQuote] = useState<DeliveryQuote | null>(null);
  useDialogLifecycle(dialogRef, () => onClose());

  const quoteMut = useMutation({
    mutationFn: () => api.deliveryQuote(token, address),
    onSuccess: (q) => setQuote(q),
    onError: () => setQuote(null),
  });

  const productsQuery = useQuery({
    queryKey: ["products", "delivery-picker"],
    queryFn: () => api.products(token, { isActive: true }),
    enabled: Boolean(token),
  });
  const products = useMemo(
    () => (productsQuery.data ?? []).filter((p) => p.isActive),
    [productsQuery.data],
  );
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? products.filter((p) => p.name.toLowerCase().includes(q)) : products;
  }, [products, search]);

  const priceById = useMemo(() => new Map(products.map((p) => [p.id, p.priceCents])), [products]);
  const total = Object.entries(qty).reduce((s, [id, q]) => s + (priceById.get(id) ?? 0) * q, 0);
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
        address,
        items: Object.entries(qty).map(([productId, q]) => ({ productId, qty: q })),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["delivery"] });
      queryClient.invalidateQueries({ queryKey: ["orders"] });
      queryClient.invalidateQueries({ queryKey: ["kitchen"] });
      queryClient.invalidateQueries({ queryKey: ["bar"] });
      onClose(true);
    },
  });

  const canSubmit = customerName.trim().length >= 2 && address.trim().length >= 4 && itemCount > 0;

  return createPortal(
    <div
      className="ndl-overlay"
      data-ui-version="2"
      data-ui-scope="portal"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="ndl-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        tabIndex={-1}
      >
        <header className="ndl-head">
          <div>
            <h3 id={titleId}><Bike size={17} /> {t("delivery.new.title")}</h3>
            <p id={descriptionId} className="sr-only">{t("delivery.new.description")}</p>
          </div>
          <button type="button" className="ndl-x" onClick={() => onClose()} aria-label={t("delivery.new.closeAria")}><X size={18} /></button>
        </header>

        <div className="ndl-body">
          <div className="ndl-fields">
            <label>{t("delivery.new.customer")}
              <input data-autofocus value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder={t("delivery.new.customerPlaceholder")} />
            </label>
            <label>{t("delivery.new.phone")}
              <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder={t("delivery.new.phonePlaceholder")} />
            </label>
            <label className="ndl-full">{t("delivery.new.address")}
              <div className="ndl-addr">
                <input
                  value={address}
                  onChange={(e) => { setAddress(e.target.value); setQuote(null); }}
                  onBlur={() => { if (address.trim().length >= 6) quoteMut.mutate(); }}
                  placeholder={t("delivery.new.addressPlaceholder")}
                />
                <button type="button" className="ndl-quote-btn" disabled={quoteMut.isPending || address.trim().length < 6} onClick={() => quoteMut.mutate()}>
                  {quoteMut.isPending ? <Loader2 size={13} className="ndl-spin" /> : <MapPin size={13} />} {t("delivery.new.quote")}
                </button>
              </div>
            </label>
          </div>

          {quote && (
            <div className={`ndl-quote${quote.outOfRange ? " is-out" : ""}`}>
              <MapPin size={14} />
              {quote.outOfRange ? (
                <span><b>{quote.distanceKm} km</b> — {t("delivery.new.outOfRange")}</span>
              ) : (
                <span>{quote.label.slice(0, 42)} · <b>{quote.distanceKm} km</b> · {t("delivery.new.fee")} <b>{quote.feeCents != null ? brl(quote.feeCents) : "—"}</b></span>
              )}
            </div>
          )}

          <div className="ndl-menu">
            <div className="ndl-menu-search">
              <Search size={14} />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("delivery.new.searchPlaceholder")} />
            </div>
            <div className="ndl-menu-list">
              {productsQuery.isLoading && <p className="ndl-muted">{t("delivery.new.loadingMenu")}</p>}
              {filtered.map((p) => (
                <div key={p.id} className={`ndl-prod${qty[p.id] ? " is-picked" : ""}`}>
                  <div className="ndl-prod-info">
                    <strong>{p.name}</strong>
                    <span>{brl(p.priceCents)}</span>
                  </div>
                  <div className="ndl-stepper">
                    <button type="button" onClick={() => bump(p.id, -1)} disabled={!qty[p.id]} aria-label={t("delivery.new.removeItemAria", { name: p.name })}><Minus size={13} /></button>
                    <b aria-live="polite">{qty[p.id] ?? 0}</b>
                    <button type="button" onClick={() => bump(p.id, +1)} aria-label={t("delivery.new.addItemAria", { name: p.name })}><Plus size={13} /></button>
                  </div>
                </div>
              ))}
              {!productsQuery.isLoading && filtered.length === 0 && <p className="ndl-muted">{t("delivery.new.noProducts")}</p>}
            </div>
          </div>
        </div>

        <footer className="ndl-foot">
          <div className="ndl-total">
            <span>
              {t("delivery.new.items", { count: itemCount })}
              {quote && !quote.outOfRange && quote.feeCents != null ? ` ${t("delivery.new.feePart", { fee: brl(quote.feeCents) })}` : ""}
            </span>
            <strong>{brl(total + (quote && !quote.outOfRange ? quote.feeCents ?? 0 : 0))}</strong>
          </div>
          <button type="button" className="ndl-submit" disabled={!canSubmit || create.isPending || quote?.outOfRange} onClick={() => create.mutate()}>
            {create.isPending ? <Loader2 size={15} className="ndl-spin" /> : <Bike size={15} />}
            {create.isPending ? t("delivery.new.creating") : t("delivery.new.create")}
          </button>
        </footer>
        {create.isError && <p className="ndl-err" role="alert">{t("delivery.new.createError")}</p>}
      </div>
    </div>,
    document.body,
  );
}
