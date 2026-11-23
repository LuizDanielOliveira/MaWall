import "./flavors.css";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Pause, Play, Plus, Search } from "lucide-react";
import {
  useDeferredValue,
  useMemo,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { api, type Modifier, type ModifierGroup } from "../../lib/api";
import { authenticationTransitionPending } from "../../lib/authorization-session";
import { catalogFormApi, useCatalogFormRequests } from "./catalog-form-request";
import {
  buildFlavorMatrix,
  filterFlavorRows,
  flavorKey,
  type FlavorColumn,
  type FlavorRow,
} from "./flavor-matrix";
import {
  formatMenuMoney,
  getMenuErrorMessage,
  moneyInputValue,
  parseMenuMoney,
} from "./menu.utils";

/** Lista em uso: ativa e ligada a ao menos um produto ativo. */
function columnInUse(column: FlavorColumn) {
  return (
    column.group.isActive &&
    (column.group.products ?? []).some((link) => link.product?.isActive !== false)
  );
}

export function FlavorsCenter({
  token,
  canManage,
  realtimeActive,
}: {
  token: string;
  canManage: boolean;
  realtimeActive: boolean;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const formRequests = useCatalogFormRequests();
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [onlyInUse, setOnlyInUse] = useState(true);
  const [draftRows, setDraftRows] = useState<FlavorRow[]>([]);
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState<string | null>(null);

  const groupsQuery = useQuery({
    queryKey: ["modifier-groups", "", "ALL"],
    queryFn: () => api.modifierGroups(token, {}),
    refetchInterval: realtimeActive ? false : 30_000,
  });

  const matrix = useMemo(
    () => buildFlavorMatrix(groupsQuery.data ?? []),
    [groupsQuery.data],
  );
  const columns = useMemo(
    () =>
      onlyInUse ? matrix.columns.filter(columnInUse) : matrix.columns,
    [matrix.columns, onlyInUse],
  );
  const hiddenColumns = matrix.columns.length - columns.length;
  const rows = useMemo(() => {
    const visible = new Set(columns.map((column) => column.group.id));
    const saved = matrix.rows.filter((row) =>
      Object.keys(row.cells).some((groupId) => visible.has(groupId)),
    );
    const known = new Set(matrix.rows.map((row) => row.key));
    const drafts = draftRows.filter((row) => !known.has(row.key));
    return [...drafts, ...filterFlavorRows(saved, deferredSearch)];
  }, [columns, matrix.rows, draftRows, deferredSearch]);

  function mark(id: string, on: boolean) {
    setBusy((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["modifier-groups"] }),
      queryClient.invalidateQueries({ queryKey: ["products"] }),
      queryClient.invalidateQueries({ queryKey: ["product-detail"] }),
    ]);
  }

  function blocked() {
    return (
      !canManage ||
      formRequests.current.signal.aborted ||
      authenticationTransitionPending()
    );
  }

  /** Grava o preco de uma celula. Devolve false para a celula voltar ao valor. */
  async function savePrice(
    group: ModifierGroup,
    row: FlavorRow,
    modifier: Modifier | undefined,
    cents: number,
  ) {
    if (blocked()) return false;
    const busyId = modifier?.id ?? `${group.id}:${row.key}`;
    mark(busyId, true);
    setMessage(null);
    try {
      if (modifier) {
        await api.updateModifier(token, group.id, modifier.id, {
          priceCents: cents,
        });
        setMessage(
          t("menu.flavors.toasts.priceSaved", {
            name: row.name,
            group: group.name,
            price: formatMenuMoney(cents),
          }),
        );
      } else {
        await catalogFormApi.modifier(
          token,
          group.id,
          null,
          { name: row.name, priceCents: cents, isActive: true },
          formRequests.current.signal,
        );
        setMessage(
          t("menu.flavors.toasts.added", { name: row.name, group: group.name }),
        );
      }
      await refresh();
      return true;
    } catch (error) {
      setMessage(getMenuErrorMessage(error));
      return false;
    } finally {
      mark(busyId, false);
    }
  }

  async function setActive(
    targets: Array<{ group: ModifierGroup; modifier: Modifier }>,
    isActive: boolean,
    label: string,
  ) {
    if (blocked() || targets.length === 0) return;
    targets.forEach(({ modifier }) => mark(modifier.id, true));
    setMessage(null);
    const results = await Promise.allSettled(
      targets.map(({ group, modifier }) =>
        api.updateModifier(token, group.id, modifier.id, { isActive }),
      ),
    );
    targets.forEach(({ modifier }) => mark(modifier.id, false));
    const failed = results.find(
      (result): result is PromiseRejectedResult => result.status === "rejected",
    );
    setMessage(
      failed
        ? getMenuErrorMessage(failed.reason)
        : t(
            isActive
              ? "menu.flavors.toasts.resumed"
              : "menu.flavors.toasts.paused",
            { name: label },
          ),
    );
    await refresh();
  }

  function addDraft(event: FormEvent) {
    event.preventDefault();
    const name = newName.trim().replace(/\s+/g, " ");
    const key = flavorKey(name);
    if (!key) return;
    const existing = matrix.rows.find((row) => row.key === key);
    if (existing) {
      setSearch(existing.name);
      setMessage(t("menu.flavors.toasts.exists", { name: existing.name }));
    } else if (!draftRows.some((row) => row.key === key)) {
      setDraftRows((current) => [{ key, name, cells: {} }, ...current]);
      setMessage(t("menu.flavors.toasts.draft", { name }));
    }
    setNewName("");
  }

  if (groupsQuery.isLoading)
    return <div className="flv-empty">{t("menu.flavors.loading")}</div>;
  if (groupsQuery.isError)
    return (
      <div className="flv-empty">
        <p>{getMenuErrorMessage(groupsQuery.error)}</p>
        <button
          type="button"
          className="mw-btn"
          onClick={() => void groupsQuery.refetch()}
        >
          {t("menu.flavors.retry")}
        </button>
      </div>
    );

  return (
    <section className="flv" aria-label={t("menu.flavors.aria")}>
      <div className="flv-toolbar">
        <label className="flv-search">
          <Search size={15} aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t("menu.flavors.searchPlaceholder")}
            aria-label={t("menu.flavors.searchPlaceholder")}
          />
        </label>
        {canManage && (
          <form className="flv-new" onSubmit={addDraft}>
            <input
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
              placeholder={t("menu.flavors.newPlaceholder")}
              aria-label={t("menu.flavors.newPlaceholder")}
              maxLength={120}
            />
            <button type="submit" className="mw-btn" disabled={!newName.trim()}>
              <Plus size={15} aria-hidden="true" />
              {t("menu.flavors.add")}
            </button>
          </form>
        )}
        <label className="flv-toggle">
          <input
            type="checkbox"
            checked={onlyInUse}
            onChange={(event) => setOnlyInUse(event.target.checked)}
          />
          {t("menu.flavors.onlyInUse")}
          {onlyInUse && hiddenColumns > 0 && (
            <em>{t("menu.flavors.hidden", { count: hiddenColumns })}</em>
          )}
        </label>
      </div>

      <p className="flv-hint">{t("menu.flavors.hint")}</p>

      {columns.length === 0 ? (
        <div className="flv-empty">
          <strong>{t("menu.flavors.emptyTitle")}</strong>
          <p>{t("menu.flavors.emptyBody")}</p>
        </div>
      ) : (
        <div className="flv-scroll">
          <table className="flv-table">
            <thead>
              <tr>
                <th scope="col" className="flv-name-col">
                  {t("menu.flavors.flavor", { count: rows.length })}
                </th>
                {columns.map((column) => (
                  <th key={column.group.id} scope="col">
                    <span className="flv-col-title">{column.group.name}</span>
                    {column.productNames.length > 0 && (
                      <span className="flv-col-sub">
                        {column.productNames.join(" · ")}
                      </span>
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={columns.length + 1} className="flv-none">
                    {t("menu.flavors.noResults")}
                  </td>
                </tr>
              )}
              {rows.map((row) => {
                const present = columns
                  .map((column) => ({
                    group: column.group,
                    modifier: row.cells[column.group.id],
                  }))
                  .filter(
                    (cell): cell is { group: ModifierGroup; modifier: Modifier } =>
                      Boolean(cell.modifier),
                  );
                const anyActive = present.some((cell) => cell.modifier.isActive);
                return (
                  <tr
                    key={row.key}
                    className={
                      present.length > 0 && !anyActive ? "is-paused" : undefined
                    }
                  >
                    <th scope="row" className="flv-name-col">
                      <span>{row.name}</span>
                      {canManage && present.length > 0 && (
                        <button
                          type="button"
                          className="flv-row-toggle"
                          disabled={present.some((cell) => busy.has(cell.modifier.id))}
                          onClick={() =>
                            void setActive(
                              anyActive
                                ? present.filter((cell) => cell.modifier.isActive)
                                : present,
                              !anyActive,
                              row.name,
                            )
                          }
                        >
                          {anyActive
                            ? t("menu.flavors.pauseAll")
                            : t("menu.flavors.resumeAll")}
                        </button>
                      )}
                    </th>
                    {columns.map((column) => {
                      const cell = row.cells[column.group.id];
                      return (
                      <FlavorCell
                        // A celula remonta quando o servidor devolve o valor
                        // novo: o rascunho segura o numero digitado ate la.
                        key={`${column.group.id}:${cell?.id ?? "new"}:${cell?.priceCents ?? ""}:${cell?.isActive ?? ""}`}
                        group={column.group}
                        row={row}
                        modifier={row.cells[column.group.id]}
                        canManage={canManage}
                        busy={busy}
                        onSave={savePrice}
                        onToggle={(group, modifier) =>
                          void setActive(
                            [{ group, modifier }],
                            !modifier.isActive,
                            `${row.name} · ${group.name}`,
                          )
                        }
                      />
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {message && (
        <div className="menu-message" role="status">
          {message}
        </div>
      )}
    </section>
  );
}

function FlavorCell({
  group,
  row,
  modifier,
  canManage,
  busy,
  onSave,
  onToggle,
}: {
  group: ModifierGroup;
  row: FlavorRow;
  modifier: Modifier | undefined;
  canManage: boolean;
  busy: Set<string>;
  onSave: (
    group: ModifierGroup,
    row: FlavorRow,
    modifier: Modifier | undefined,
    cents: number,
  ) => Promise<boolean>;
  onToggle: (group: ModifierGroup, modifier: Modifier) => void;
}) {
  const { t } = useTranslation();
  const saved = modifier ? moneyInputValue(modifier.priceCents) : "";
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const isBusy = busy.has(modifier?.id ?? `${group.id}:${row.key}`);
  const value = draft ?? saved;

  async function commit() {
    if (draft === null) return;
    const text = draft.trim();
    if (!text || text === saved) {
      setDraft(null);
      setInvalid(false);
      return;
    }
    const parsed = parseMenuMoney(text);
    if (!parsed.ok) {
      setInvalid(true);
      return;
    }
    if (modifier && parsed.cents === modifier.priceCents) {
      setDraft(null);
      setInvalid(false);
      return;
    }
    const ok = await onSave(group, row, modifier, parsed.cents);
    setInvalid(!ok);
    if (ok) setDraft(moneyInputValue(parsed.cents));
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      event.currentTarget.blur();
    } else if (event.key === "Escape") {
      setDraft(null);
      setInvalid(false);
      event.currentTarget.blur();
    }
  }

  const label = t("menu.flavors.priceLabel", {
    name: row.name,
    group: group.name,
  });

  if (!modifier && !canManage)
    return (
      <td className="flv-cell is-missing">
        <span aria-label={t("menu.flavors.missing")}>—</span>
      </td>
    );

  return (
    <td
      className={[
        "flv-cell",
        modifier ? "" : "is-missing",
        modifier && !modifier.isActive ? "is-paused" : "",
        invalid ? "is-invalid" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="flv-cell__box">
        <input
          inputMode="decimal"
          value={value}
          placeholder={modifier ? undefined : t("menu.flavors.addPrice")}
          aria-label={label}
          aria-invalid={invalid || undefined}
          readOnly={!canManage}
          disabled={isBusy}
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => {
            setDraft(event.target.value);
            setInvalid(false);
          }}
          onBlur={() => void commit()}
          onKeyDown={onKeyDown}
        />
        {modifier && canManage && (
          <button
            type="button"
            className="flv-cell__toggle"
            disabled={isBusy}
            title={
              modifier.isActive
                ? t("menu.flavors.pauseOne", { name: row.name, group: group.name })
                : t("menu.flavors.resumeOne", { name: row.name, group: group.name })
            }
            aria-label={
              modifier.isActive
                ? t("menu.flavors.pauseOne", { name: row.name, group: group.name })
                : t("menu.flavors.resumeOne", { name: row.name, group: group.name })
            }
            onClick={() => onToggle(group, modifier)}
          >
            {modifier.isActive ? <Pause size={13} /> : <Play size={13} />}
          </button>
        )}
      </div>
    </td>
  );
}
