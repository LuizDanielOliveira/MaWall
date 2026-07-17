import { useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Bike,
  Loader2,
  Minus,
  PackageCheck,
  Plus,
  Search,
  ShoppingBag,
  Store,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { api, type OrderChannel } from "../../lib/api";
import { useDialogLifecycle } from "../../ui/dialog-lifecycle";

const brl = (cents: number) =>
  (cents / 100).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });

type DirectChannel = Extract<OrderChannel, "COUNTER" | "TAKEAWAY">;

export function NewOrderIntakeModal({
  token,
  onClose,
  onOpenFloor,
  onOpenDelivery,
}: {
  token: string;
  onClose: (created?: boolean) => void;
  onOpenFloor: () => void;
  onOpenDelivery: () => void;
}) {
  const queryClient = useQueryClient();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  const descriptionId = useId();
  const [channel, setChannel] = useState<DirectChannel | null>(null);
  const [customerName, setCustomerName] = useState("");
  const [phone, setPhone] = useState("");
  const [note, setNote] = useState("");
  const [search, setSearch] = useState("");
  const [qty, setQty] = useState<Record<string, number>>({});
  useDialogLifecycle(dialogRef, () => onClose());

  const productsQuery = useQuery({
    queryKey: ["products", "direct-order-picker"],
    queryFn: () => api.products(token, { isActive: true }),
    enabled: Boolean(channel),
  });
  const products = useMemo(
    () =>
      (productsQuery.data ?? []).filter(
        (product) => product.isActive && product.isAvailable,
      ),
    [productsQuery.data],
  );
  const filtered = useMemo(() => {
    const normalized = search.trim().toLocaleLowerCase("pt-BR");
    return normalized
      ? products.filter((product) =>
          product.name.toLocaleLowerCase("pt-BR").includes(normalized),
        )
      : products;
  }, [products, search]);
  const prices = useMemo(
    () => new Map(products.map((product) => [product.id, product.priceCents])),
    [products],
  );
  const itemCount = Object.values(qty).reduce((sum, value) => sum + value, 0);
  const total = Object.entries(qty).reduce(
    (sum, [productId, quantity]) =>
      sum + (prices.get(productId) ?? 0) * quantity,
    0,
  );

  const create = useMutation({
    mutationFn: () =>
      api.createDirectOrder(token, {
        channel: channel as DirectChannel,
        customerName: customerName.trim() || undefined,
        customerPhone: phone.trim() || undefined,
        fulfillmentNote: note.trim() || undefined,
        items: Object.entries(qty).map(([productId, quantity]) => ({
          productId,
          quantity,
        })),
      }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["orders"] }),
        queryClient.invalidateQueries({ queryKey: ["kitchen"] }),
        queryClient.invalidateQueries({ queryKey: ["bar"] }),
      ]);
      onClose(true);
    },
  });

  const bump = (id: string, delta: number) =>
    setQty((current) => {
      const next = Math.max(0, (current[id] ?? 0) + delta);
      const copy = { ...current };
      if (next === 0) delete copy[id];
      else copy[id] = next;
      return copy;
    });

  const title = channel === "COUNTER" ? "Pedido de balcão" : "Pedido para retirada";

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
        className="ndl-modal order-intake-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        tabIndex={-1}
      >
        <header className="ndl-head">
          <div className="order-intake-title">
            {channel && (
              <button
                type="button"
                className="ndl-x"
                onClick={() => setChannel(null)}
                aria-label="Voltar para canais"
              >
                <ArrowLeft size={18} />
              </button>
            )}
            <div>
              <span>Entrada omnicanal</span>
              <h3 id={titleId}>
                {channel ? title : "Como o pedido chegou?"}
              </h3>
              <p id={descriptionId} className="sr-only">
                Escolha o canal e informe os itens para criar o pedido.
              </p>
            </div>
          </div>
          <button
            type="button"
            className="ndl-x"
            onClick={() => onClose()}
            aria-label="Fechar novo pedido"
          >
            <X size={18} />
          </button>
        </header>

        {!channel ? (
          <div className="order-channel-body">
            <p>
              Escolha o canal. Cozinha, bar, estoque, auditoria e IA recebem o
              mesmo pedido — só o atendimento muda.
            </p>
            <div className="order-channel-grid">
              <button type="button" data-autofocus onClick={onOpenFloor}>
                <i><UtensilsCrossed size={20} /></i>
                <strong>Mesa</strong>
                <span>Abrir o salão, selecionar a mesa e criar a comanda.</span>
              </button>
              <button type="button" onClick={() => setChannel("COUNTER")}>
                <i><Store size={20} /></i>
                <strong>Balcão</strong>
                <span>Consumo imediato ou atendimento rápido sem mesa.</span>
              </button>
              <button type="button" onClick={() => setChannel("TAKEAWAY")}>
                <i><ShoppingBag size={20} /></i>
                <strong>Retirada</strong>
                <span>Produzir agora e identificar o cliente na retirada.</span>
              </button>
              <button type="button" onClick={onOpenDelivery}>
                <i><Bike size={20} /></i>
                <strong>Entrega</strong>
                <span>Endereço, taxa, produção e roteirização integrados.</span>
              </button>
            </div>
            <div className="order-channel-spine">
              <PackageCheck size={17} />
              <span>Pedido → produção → estoque → conclusão → indicadores → IA</span>
            </div>
          </div>
        ) : (
          <>
            <div className="ndl-body">
              <div className="ndl-fields">
                <label>
                  Cliente {channel === "TAKEAWAY" && <em>recomendado</em>}
                  <input
                    value={customerName}
                    onChange={(event) => setCustomerName(event.target.value)}
                    placeholder="Nome para identificação"
                    autoFocus
                    data-autofocus
                  />
                </label>
                <label>
                  Telefone
                  <input
                    value={phone}
                    onChange={(event) => setPhone(event.target.value)}
                    placeholder="(11) 99999-9999"
                    inputMode="tel"
                    autoComplete="tel"
                  />
                </label>
                <label className="ndl-full">
                  Observação de atendimento
                  <input
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                    placeholder={
                      channel === "TAKEAWAY"
                        ? "Ex.: retirar às 19h, avisar quando pronto"
                        : "Ex.: cliente aguardando no caixa"
                    }
                  />
                </label>
              </div>

              <div className="ndl-menu">
                <label className="ndl-menu-search">
                  <Search size={14} />
                  <span className="sr-only">Buscar no cardápio</span>
                  <input
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Buscar no cardápio…"
                  />
                </label>
                <div className="ndl-menu-list">
                  {productsQuery.isLoading && (
                    <p className="ndl-muted">Carregando cardápio…</p>
                  )}
                  {filtered.map((product) => (
                    <div
                      key={product.id}
                      className={`ndl-prod${qty[product.id] ? " is-picked" : ""}`}
                    >
                      <div className="ndl-prod-info">
                        <strong>{product.name}</strong>
                        <span>{brl(product.priceCents)}</span>
                      </div>
                      <div className="ndl-stepper">
                        <button
                          type="button"
                          onClick={() => bump(product.id, -1)}
                          disabled={!qty[product.id]}
                          aria-label={`Remover ${product.name}`}
                        >
                          <Minus size={13} />
                        </button>
                        <b aria-live="polite">{qty[product.id] ?? 0}</b>
                        <button
                          type="button"
                          onClick={() => bump(product.id, 1)}
                          aria-label={`Adicionar ${product.name}`}
                        >
                          <Plus size={13} />
                        </button>
                      </div>
                    </div>
                  ))}
                  {!productsQuery.isLoading && filtered.length === 0 && (
                    <p className="ndl-muted">Nenhum produto disponível.</p>
                  )}
                </div>
              </div>
            </div>

            <footer className="ndl-foot">
              <div className="ndl-total">
                <span>{itemCount} item(ns)</span>
                <strong>{brl(total)}</strong>
              </div>
              <button
                type="button"
                className="ndl-submit"
                disabled={itemCount === 0 || create.isPending}
                onClick={() => create.mutate()}
              >
                {create.isPending ? (
                  <Loader2 size={15} className="ndl-spin" />
                ) : (
                  <PackageCheck size={15} />
                )}
                {create.isPending ? "Enviando…" : "Criar e produzir"}
              </button>
            </footer>
            {create.isError && (
              <p className="ndl-err" role="alert">
                {create.error instanceof Error
                  ? create.error.message
                  : "Não foi possível criar o pedido."}
              </p>
            )}
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
