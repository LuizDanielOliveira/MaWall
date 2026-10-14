import { DialogSurface } from "../../ui/dialog-presence";
import { useDialogClosing } from "../../ui/dialog-presence-context";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useId,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  AlarmClock,
  Armchair,
  Bike,
  ChefHat,
  ClipboardList,
  Compass,
  Landmark,
  Search,
  SearchX,
  Siren,
  Users,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { api, type OrderStatus, type TableStatus } from "../../lib/api";
import { formatCurrency, getActiveFormatting } from "../../ui/formatters";
import { acquireBodyScrollLock } from "../../ui/dialog-lifecycle";
import "./command-palette.css";

export type CommandSectionEntry = {
  id: string; // section id ("overview", "floor", ...)
  label: string; // já traduzido
  desc: string; // já traduzido
};

type PaletteGroupId =
  "navigation" | "tables" | "orders" | "customers" | "actions";

type PaletteItem = {
  id: string;
  group: PaletteGroupId;
  icon: LucideIcon;
  /** A Sinapse aparece como a personagem dela, nao como um icone de linha. */
  character?: boolean;
  label: string;
  meta?: string;
  run: () => void;
};

const GROUP_ORDER: PaletteGroupId[] = [
  "navigation",
  "tables",
  "orders",
  "customers",
  "actions",
];

/** Casefold com remocao de acentos no locale autoritativo da filial. */
function normalize(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLocaleLowerCase(getActiveFormatting().locale);
}

const TABLE_STATUS_FALLBACK: Record<TableStatus, string> = {
  AVAILABLE: "Livre",
  OCCUPIED: "Ocupada",
  WAITING_SERVICE: "Aguardando",
  ORDER_IN_PROGRESS: "Em pedido",
  WAITING_PAYMENT: "Pagamento",
  DIRTY: "Limpeza",
  BLOCKED: "Bloqueada",
};

const ORDER_STATUS_FALLBACK: Record<OrderStatus, string> = {
  DRAFT: "Rascunho",
  SENT: "Enviado",
  IN_PREPARATION: "Em preparo",
  PARTIALLY_READY: "Parcial",
  READY: "Pronto",
  DELIVERED: "Entregue",
  CANCELLED: "Cancelado",
};

export function CommandPalette({
  token,
  open,
  initialTerm = "",
  onClose,
  sections,
  onNavigate,
  onOpenTable,
  permissions,
}: {
  token: string | null;
  open: boolean;
  initialTerm?: string;
  onClose: () => void;
  sections: CommandSectionEntry[];
  onNavigate: (sectionId: string) => void;
  onOpenTable: (tableId: string) => void;
  permissions: string[];
}) {
  const closing = useDialogClosing();
  const interactive = open && !closing;
  const { t } = useTranslation();
  const listboxId = useId();
  const listRef = useRef<HTMLDivElement | null>(null);
  const [term, setTerm] = useState(initialTerm);
  const [debouncedTerm, setDebouncedTerm] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  // Um resultado so aparece se, alem da permissao, a secao de destino existir
  // no perfil visivel — senao a navegacao seria rejeitada e a busca "engoliria"
  // o clique (o host devolve para a secao padrao).
  const sectionIds = useMemo(
    () => new Set(sections.map((section) => section.id)),
    [sections],
  );
  const canViewTables =
    permissions.includes("table.view") &&
    (sectionIds.has("floor") || sectionIds.has("tables"));
  const canViewOrders =
    permissions.includes("order.view") && sectionIds.has("orders");
  const canViewCustomers =
    permissions.includes("customer.view") && sectionIds.has("customers");
  const searchReady = debouncedTerm.length >= 2;

  // Scroll lock composável + devolução de foco ao gatilho quando fechar.
  useEffect(() => {
    if (!interactive) return;
    const previouslyFocused =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const releaseBodyScrollLock = acquireBodyScrollLock();
    return () => {
      releaseBodyScrollLock();
      if (previouslyFocused?.isConnected) {
        previouslyFocused.focus({ preventScroll: true });
      }
    };
  }, [interactive]);

  // Estado limpo na próxima abertura.
  useEffect(() => {
    if (open) return;
    setTerm("");
    setDebouncedTerm("");
    setActiveIndex(0);
  }, [open]);

  // Debounce de 250ms para as buscas no servidor (pedidos/clientes).
  useEffect(() => {
    if (!interactive) return;
    const timer = window.setTimeout(() => {
      setDebouncedTerm(term.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [term, interactive]);

  const tablesQuery = useQuery({
    queryKey: ["tables"],
    queryFn: () => api.tables(token ?? ""),
    enabled: interactive && Boolean(token) && canViewTables,
    staleTime: 15_000,
  });

  const ordersQuery = useQuery({
    queryKey: ["orders", "palette", debouncedTerm],
    queryFn: () =>
      api.orders(token ?? "", {
        search: debouncedTerm,
        limit: 5,
        sort: "recent",
      }),
    enabled: interactive && Boolean(token) && canViewOrders && searchReady,
  });

  const customersQuery = useQuery({
    queryKey: ["customers", "palette", debouncedTerm],
    queryFn: () => api.customers(token ?? "", { search: debouncedTerm }),
    enabled: interactive && Boolean(token) && canViewCustomers && searchReady,
  });

  const tables = tablesQuery.data;
  const ordersPage = ordersQuery.data;
  const customersData = customersQuery.data;

  const items = useMemo<PaletteItem[]>(() => {
    const query = term.trim();
    const needle = normalize(query);
    const result: PaletteItem[] = [];

    // 1. Navegação — sem termo, primeiras 6 seções.
    const navMatches = needle
      ? sections.filter((section) =>
          normalize(`${section.label} ${section.desc}`).includes(needle),
        )
      : sections.slice(0, 6);
    for (const section of navMatches) {
      result.push({
        id: `nav-${section.id}`,
        group: "navigation",
        icon: Compass,
        character: section.id === "ai",
        label: section.label,
        meta: section.desc,
        run: () => {
          onNavigate(section.id);
          onClose();
        },
      });
    }

    // 2. Mesas — filtro client-side; "mesa 12" busca pelo code 12.
    const allTables = canViewTables ? (tables ?? []) : [];
    if (allTables.length > 0) {
      const mesaTerm = /^mesa\s*(\S+)$/i.exec(query);
      const codeNeedle = mesaTerm ? normalize(mesaTerm[1]) : null;
      const tableMatches = needle
        ? allTables.filter((table) => {
            if (codeNeedle) return normalize(table.code).includes(codeNeedle);
            return (
              normalize(table.code).includes(needle) ||
              (table.name ? normalize(table.name).includes(needle) : false)
            );
          })
        : allTables;
      for (const table of tableMatches.slice(0, 5)) {
        result.push({
          id: `table-${table.id}`,
          group: "tables",
          icon: Armchair,
          label:
            t("shell.palette.tableLabel", {
              defaultValue: "Mesa {{code}}",
              code: table.code,
            }) + (table.name ? ` · ${table.name}` : ""),
          meta: t(`shell.palette.tableStatus.${table.status}`, {
            defaultValue: TABLE_STATUS_FALLBACK[table.status] ?? table.status,
          }),
          run: () => {
            onClose();
            onOpenTable(table.id);
          },
        });
      }
    }

    // 3. Pedidos — busca no servidor, debounced, termo >= 2.
    if (canViewOrders && searchReady) {
      for (const order of (ordersPage?.data ?? []).slice(0, 5)) {
        const statusLabel = t(`shell.palette.orderStatus.${order.status}`, {
          defaultValue: ORDER_STATUS_FALLBACK[order.status] ?? order.status,
        });
        result.push({
          id: `order-${order.id}`,
          group: "orders",
          icon: ClipboardList,
          label: `#${order.code ?? order.id.slice(0, 6)} · ${statusLabel} · ${formatCurrency(order.totalCents ?? 0)}`,
          run: () => {
            onClose();
            onNavigate("orders");
          },
        });
      }
    }

    // 4. Clientes — busca no servidor, debounced, termo >= 2.
    if (canViewCustomers && searchReady) {
      for (const customer of (customersData ?? []).slice(0, 5)) {
        result.push({
          id: `customer-${customer.id}`,
          group: "customers",
          icon: Users,
          label: customer.name,
          meta: customer.phone ?? undefined,
          run: () => {
            onClose();
            onNavigate("customers");
          },
        });
      }
    }

    // 5. Ações — estáticas (gated pela seção-alvo visível) + "Abrir Mesa X".
    const sectionIds = new Set(sections.map((section) => section.id));
    const actionItems: PaletteItem[] = [];
    const mesaAction = /mesa\s*(\S+)/i.exec(query);
    if (mesaAction && canViewTables) {
      const codeNeedle = normalize(mesaAction[1]);
      const table = allTables.find(
        (candidate) => normalize(candidate.code) === codeNeedle,
      );
      if (table) {
        actionItems.push({
          id: `action-open-table-${table.id}`,
          group: "actions",
          icon: Zap,
          label: t("shell.palette.actionOpenTable", {
            defaultValue: "Abrir Mesa {{code}}",
            code: table.code,
          }),
          run: () => {
            onClose();
            onOpenTable(table.id);
          },
        });
      }
    }
    const staticActions: Array<{
      id: string;
      target: string;
      icon: LucideIcon;
      label: string;
    }> = [
      {
        id: "late-orders",
        target: "orders",
        icon: AlarmClock,
        label: t("shell.palette.actionLateOrders", {
          defaultValue: "Ver pedidos atrasados",
        }),
      },
      {
        id: "kitchen",
        target: "kitchen",
        icon: ChefHat,
        label: t("shell.palette.actionKitchen", {
          defaultValue: "Ir para cozinha",
        }),
      },
      {
        id: "cash",
        target: "cash",
        icon: Landmark,
        label: t("shell.palette.actionCash", { defaultValue: "Abrir caixa" }),
      },
      {
        id: "delivery",
        target: "delivery",
        icon: Bike,
        label: t("shell.palette.actionDelivery", {
          defaultValue: "Cadastrar entrega",
        }),
      },
      {
        id: "alerts",
        target: "alerts",
        icon: Siren,
        label: t("shell.palette.actionAlerts", {
          defaultValue: "Ver alertas ativos",
        }),
      },
    ];
    for (const action of staticActions) {
      if (!sectionIds.has(action.target)) continue;
      if (needle && !normalize(action.label).includes(needle)) continue;
      actionItems.push({
        id: `action-${action.id}`,
        group: "actions",
        icon: action.icon,
        label: action.label,
        run: () => {
          onNavigate(action.target);
          onClose();
        },
      });
    }
    result.push(...actionItems);

    return result;
  }, [
    term,
    sections,
    tables,
    ordersPage,
    customersData,
    canViewTables,
    canViewOrders,
    canViewCustomers,
    searchReady,
    onNavigate,
    onOpenTable,
    onClose,
    t,
  ]);

  // Índice ativo sempre dentro do intervalo válido.
  useEffect(() => {
    setActiveIndex((current) =>
      items.length === 0 ? 0 : Math.min(current, items.length - 1),
    );
  }, [items.length]);

  // Novo termo reancora a seleção no primeiro resultado.
  useEffect(() => {
    setActiveIndex(0);
  }, [term]);

  // Mantém o item ativo visível dentro da lista rolável.
  useEffect(() => {
    if (!open) return;
    const node = listRef.current?.querySelector<HTMLElement>(
      '[data-active="true"]',
    );
    node?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, items, open]);

  const handleDialogKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key === "Tab") {
      // Padrão combobox: o input é o único elemento tabbável do dialog,
      // então consumir o Tab mantém o foco preso sem lista de focáveis.
      event.preventDefault();
      return;
    }
    if (items.length === 0) return;
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        setActiveIndex((index) => (index + 1) % items.length);
        break;
      case "ArrowUp":
        event.preventDefault();
        setActiveIndex((index) => (index - 1 + items.length) % items.length);
        break;
      case "Home":
        event.preventDefault();
        setActiveIndex(0);
        break;
      case "End":
        event.preventDefault();
        setActiveIndex(items.length - 1);
        break;
      case "Enter":
        event.preventDefault();
        items[activeIndex]?.run();
        break;
      default:
        break;
    }
  };

  if (!open) return null;

  const trimmedTerm = term.trim();
  const busy =
    tablesQuery.isFetching ||
    ordersQuery.isFetching ||
    customersQuery.isFetching ||
    trimmedTerm !== debouncedTerm;
  const groupLabels: Record<PaletteGroupId, string> = {
    navigation: t("shell.palette.groupNavigation", {
      defaultValue: "Navegação",
    }),
    tables: t("shell.palette.groupTables", { defaultValue: "Mesas" }),
    orders: t("shell.palette.groupOrders", { defaultValue: "Pedidos" }),
    customers: t("shell.palette.groupCustomers", { defaultValue: "Clientes" }),
    actions: t("shell.palette.groupActions", { defaultValue: "Ações" }),
  };
  const groups = GROUP_ORDER.map((groupId) => ({
    id: groupId,
    items: items.filter((item) => item.group === groupId),
  })).filter((group) => group.items.length > 0);
  const announcement = t("shell.palette.resultsCount", {
    count: items.length,
    defaultValue_one: "{{count}} resultado",
    defaultValue_other: "{{count}} resultados",
  });

  return createPortal(
    <DialogSurface as="div" className="cmdp-root" data-ui-version="2" data-ui-scope="portal">
      <div
        className="cmdp-backdrop"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      />
      <div
        className="cmdp-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t("shell.palette.dialogAria", {
          defaultValue: "Paleta de comandos",
        })}
        onKeyDown={handleDialogKeyDown}
      >
        <div className="cmdp-input-row">
          <Search size={18} aria-hidden className="cmdp-input-icon" />
          <input
            className="cmdp-input"
            type="text"
            role="combobox"
            aria-expanded={items.length > 0}
            aria-controls={listboxId}
            aria-activedescendant={
              items.length > 0 ? `${listboxId}-opt-${activeIndex}` : undefined
            }
            aria-autocomplete="list"
            aria-label={t("shell.palette.inputAria", {
              defaultValue: "Busca global",
            })}
            placeholder={t("shell.palette.placeholder", {
              defaultValue: "Buscar páginas, mesas, pedidos, clientes…",
            })}
            value={term}
            onChange={(event) => setTerm(event.target.value)}
            autoFocus
            autoComplete="off"
            spellCheck={false}
          />
        </div>
        <div className="cmdp-results" ref={listRef}>
          {groups.length === 0 ? (
            <div className="cmdp-empty">
              <SearchX size={16} aria-hidden />
              <span>
                {busy
                  ? t("shell.palette.searching", { defaultValue: "Buscando…" })
                  : trimmedTerm
                    ? t("shell.palette.empty", {
                        defaultValue: "Nada encontrado para “{{term}}”",
                        term: trimmedTerm,
                      })
                    : t("shell.palette.emptyIdle", {
                        defaultValue: "Digite para buscar",
                      })}
              </span>
            </div>
          ) : (
            <div
              role="listbox"
              id={listboxId}
              aria-label={t("shell.palette.resultsAria", {
                defaultValue: "Resultados da busca",
              })}
            >
              {groups.map((group) => (
                <div
                  key={group.id}
                  role="group"
                  aria-label={groupLabels[group.id]}
                >
                  <div className="cmdp-group-title" aria-hidden>
                    {groupLabels[group.id]}
                  </div>
                  {group.items.map((item) => {
                    const index = items.indexOf(item);
                    const active = index === activeIndex;
                    const ItemIcon = item.icon;
                    return (
                      <div
                        key={item.id}
                        id={`${listboxId}-opt-${index}`}
                        role="option"
                        aria-selected={active}
                        data-active={active ? "true" : undefined}
                        className="cmdp-item"
                        onMouseDown={(event) => event.preventDefault()}
                        onMouseEnter={() => setActiveIndex(index)}
                        onClick={() => item.run()}
                      >
                        <span className="cmdp-item-icon" aria-hidden>
                          {item.character ? (
                            <span className="ros-sinapse-mark" />
                          ) : (
                            <ItemIcon size={16} />
                          )}
                        </span>
                        <span className="cmdp-item-body">
                          <span className="cmdp-item-label">{item.label}</span>
                          {item.meta ? (
                            <span className="cmdp-item-meta">{item.meta}</span>
                          ) : null}
                        </span>
                        <span className="cmdp-item-hint" aria-hidden>
                          {active
                            ? t("shell.palette.hintEnter", {
                                defaultValue: "Enter",
                              })
                            : groupLabels[item.group]}
                        </span>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="cmdp-live" aria-live="polite">
          {announcement}
        </div>
      </div>
    </DialogSurface>,
    document.body,
  );
}
