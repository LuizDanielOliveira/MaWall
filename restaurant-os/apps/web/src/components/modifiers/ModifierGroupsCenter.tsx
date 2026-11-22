import "./substrate.css";
import { DialogPresence } from "../../ui/dialog-presence";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CirclePlus,
  Pause,
  Pencil,
  Play,
  Search,
  Settings2,
  ChevronDown,
  ChevronsDownUp,
  ChevronsUpDown,
  Check,
  RefreshCw,
  Layers,
} from "lucide-react";
import {
  useDeferredValue,
  useId,
  useImperativeHandle,
  useMemo,
  useState,
  useRef,
  type Ref,
} from "react";
import { useTranslation } from "react-i18next";
import {
  api,
  type Modifier,
  type ModifierGroup,
  type ModifierGroupInput,
  type ModifierInput,
} from "../../lib/api";
import { formatMenuMoney, getMenuErrorMessage } from "../menu/menu.utils";
import { ModifierForm } from "./ModifierForm";
import { ModifierGroupForm } from "./ModifierGroupForm";
import {
  catalogFormApi,
  useCatalogFormRequests,
} from "../menu/catalog-form-request";
import { authenticationTransitionPending } from "../../lib/authorization-session";
import { BulkBar, type BulkAction, type BulkOutcome } from "../menu/BulkBar";
import { runCatalogBulk } from "../menu/catalog-bulk";
import { Modal } from "../../ui/components";
import "./modifier-dialog.css";
import { foldOptionName } from "../../lib/option-name-fold";

/** Ate quantas opcoes no total os grupos comecam abertos. */
const AUTO_OPEN_OPTIONS = 80;

export type ModifierGroupsCenterActions = { openCreate: () => void };

export function ModifierGroupsCenter({
  token,
  canManage,
  realtimeActive,
  createActionRef,
}: {
  token: string;
  canManage: boolean;
  realtimeActive: boolean;
  createActionRef?: Ref<ModifierGroupsCenterActions>;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const formRequests = useCatalogFormRequests();
  const [search, setSearch] = useState("");
  const [activeFilter, setActiveFilter] = useState<
    "ALL" | "ACTIVE" | "INACTIVE"
  >("ALL");
  const [editingGroup, setEditingGroup] = useState<
    ModifierGroup | null | undefined
  >(undefined);
  const [editingModifier, setEditingModifier] = useState<{
    group: ModifierGroup;
    modifier: Modifier | null;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  // Qual complemento esta virando agora: desabilita SO o botao clicado, para
  // que o operador nao dispare a mesma virada duas vezes enquanto a resposta
  // nao volta — e para que os outros continuem clicaveis.
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  // Esgotar em todo lugar: uma virada por vez, para a tela inteira.
  const [everywhereId, setEverywhereId] = useState<string | null>(null);
  const syncing = useRef(false);
  const [message, setMessage] = useState<string | null>(null);
  const modifierFormId = useId();
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [bulkRunning, setBulkRunning] = useState(false);
  const [bulkFailures, setBulkFailures] = useState<BulkOutcome[] | null>(null);
  useImperativeHandle(
    createActionRef,
    () => ({
      openCreate() {
        if (!canManage || saving || authenticationTransitionPending()) return;
        setEditingModifier(null);
        setEditingGroup(null);
      },
    }),
    [canManage, saving],
  );
  const deferredSearch = useDeferredValue(search.trim());
  // 87 grupos e 1.800 opcoes abertos de uma vez viravam uma parede de botoes.
  // Cardapio pequeno abre tudo; grande comeca fechado. A busca abre o que
  // achou. `null` = ainda no automatico, ate o operador abrir ou fechar algo.
  const [expanded, setExpanded] = useState<Set<string> | null>(null);

  const groupsQuery = useQuery({
    queryKey: ["modifier-groups", deferredSearch, activeFilter],
    queryFn: () =>
      api.modifierGroups(token, {
        search: deferredSearch || undefined,
        isActive:
          activeFilter === "ALL" ? undefined : activeFilter === "ACTIVE",
      }),
    refetchInterval: realtimeActive ? false : 30_000,
  });

  // O `?? []` fora do memo criava uma lista nova a cada render enquanto a
  // consulta nao tinha dado, e o `metrics` abaixo recalculava sempre.
  const groups = useMemo(() => groupsQuery.data ?? [], [groupsQuery.data]);
  const autoOpen =
    groups.reduce((total, group) => total + group.modifiers.length, 0) <=
    AUTO_OPEN_OPTIONS;
  const openIds =
    expanded ?? new Set(autoOpen ? groups.map((group) => group.id) : []);
  const toggleExpanded = (id: string) => {
    const next = new Set(openIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setExpanded(next);
  };

  const metrics = useMemo(
    () => ({
      groups: groups.length,
      required: groups.filter((group) => group.isRequired).length,
      options: groups.reduce(
        (total, group) => total + group.modifiers.length,
        0,
      ),
      products: new Set(
        groups.flatMap((group) =>
          (group.products ?? []).map((association) => association.productId),
        ),
      ).size,
    }),
    [groups],
  );

  // Em quantos grupos carregados cada nome de opcao aparece (sem acento e sem
  // caixa, a mesma comparacao do servidor). So com 2 ou mais o botao de
  // esgotar em todo lugar aparece: com 1, ele seria o mesmo que pausar.
  const groupsByOptionName = useMemo(() => {
    const counts = new Map<string, Set<string>>();
    for (const group of groups)
      for (const modifier of group.modifiers) {
        const key = foldOptionName(modifier.name);
        const bucket = counts.get(key) ?? new Set<string>();
        bucket.add(group.id);
        counts.set(key, bucket);
      }
    return counts;
  }, [groups]);

  const selectedOptions = groups.flatMap((group) =>
    group.modifiers
      .filter((modifier) => selection.has(modifier.id))
      .map((modifier) => ({
        ...modifier,
        groupId: group.id,
        name: `${group.name} / ${modifier.name}`,
      })),
  );

  async function runBulk(action: BulkAction, priceCents?: number) {
    const signal = formRequests.current.signal;
    if (
      !canManage ||
      bulkRunning ||
      signal.aborted ||
      authenticationTransitionPending()
    )
      return;
    const targets = selectedOptions;
    setBulkRunning(true);
    setBulkFailures(null);
    try {
      const results = await runCatalogBulk(
        token,
        targets,
        action,
        signal,
        priceCents,
      );
      if (signal.aborted) return;
      const failed: BulkOutcome[] = [];
      results.forEach((result, index) => {
        if (result.status === "rejected")
          failed.push({
            productId: targets[index].id,
            name: targets[index].name,
            reason: getMenuErrorMessage(result.reason),
          });
      });
      setBulkFailures(failed.length ? failed : null);
      setSelection(new Set(failed.map((failure) => failure.productId)));
      setMessage(
        t("menu.workspace.bulk.partial", {
          done: targets.length - failed.length,
          total: targets.length,
        }),
      );
      await refresh();
    } catch (error) {
      if (!signal.aborted) setMessage(getMenuErrorMessage(error));
    } finally {
      if (!signal.aborted) setBulkRunning(false);
    }
  }

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["modifier-groups"] }),
      queryClient.invalidateQueries({ queryKey: ["products"] }),
      queryClient.invalidateQueries({ queryKey: ["product-detail"] }),
    ]);
  }

  async function saveGroup(input: ModifierGroupInput) {
    const signal = formRequests.current.signal;
    if (signal.aborted || authenticationTransitionPending()) return false;
    setSaving(true);
    setMessage(null);
    try {
      await catalogFormApi.group(
        token,
        editingGroup?.id ?? null,
        input,
        signal,
      );
      if (signal.aborted) return false;
      if (editingGroup) {
        setMessage(t("modifiers.center.toasts.groupUpdated"));
      } else {
        setMessage(t("modifiers.center.toasts.groupCreated"));
      }
      await refresh();
      if (signal.aborted) return false;
      return true;
    } catch (error) {
      setMessage(getMenuErrorMessage(error));
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function saveModifier(input: ModifierInput) {
    const signal = formRequests.current.signal;
    if (!editingModifier || signal.aborted || authenticationTransitionPending())
      return false;
    setSaving(true);
    setMessage(null);
    try {
      await catalogFormApi.modifier(
        token,
        editingModifier.group.id,
        editingModifier.modifier?.id ?? null,
        input,
        signal,
      );
      if (signal.aborted) return false;
      if (editingModifier.modifier) {
        setMessage(t("modifiers.center.toasts.optionUpdated"));
      } else {
        setMessage(t("modifiers.center.toasts.optionCreated"));
      }
      await refresh();
      if (signal.aborted) return false;
      return true;
    } catch (error) {
      setMessage(getMenuErrorMessage(error));
      return false;
    } finally {
      setSaving(false);
    }
  }

  /**
   * O "86" do COMPLEMENTO na tela (03/09/2026).
   *
   * Pausar aqui e o mesmo gesto que pausar o produto: a API escreve
   * PAUSE_CATALOG_OPTION / RESUME_CATALOG_OPTION no diario de comandos, na
   * mesma transacao da mudanca, e o escoamento leva o PATCH
   * `/options/status` ao canal que publicou o complemento. Sem este botao, a
   * unica saida para "acabou o bacon" era republicar o cardapio inteiro.
   *
   * A mensagem fala dos canais no plural sem prometer quantos: quem sabe
   * quais conexoes receberam comando e o diario, nao a tela.
   */
  async function toggleModifier(group: ModifierGroup, modifier: Modifier) {
    setTogglingId(modifier.id);
    setMessage(null);
    try {
      await api.updateModifier(token, group.id, modifier.id, {
        isActive: !modifier.isActive,
      });
      setMessage(
        modifier.isActive
          ? t("modifiers.center.toasts.optionPaused")
          : t("modifiers.center.toasts.optionResumed"),
      );
      await refresh();
    } catch (error) {
      setMessage(getMenuErrorMessage(error));
    } finally {
      setTogglingId(null);
    }
  }

  /**
   * Esgotar (ou voltar a vender) em todo lugar: toda opcao com este nome nos
   * grupos do mesmo cardapio. A mensagem diz quantos lugares mudaram, que e o
   * que o servidor contou, e nao o que a tela imagina.
   */
  async function toggleEverywhere(group: ModifierGroup, modifier: Modifier) {
    const signal = formRequests.current.signal;
    if (
      !canManage ||
      bulkRunning ||
      everywhereId !== null ||
      signal.aborted ||
      authenticationTransitionPending()
    )
      return;
    setEverywhereId(modifier.id);
    setMessage(null);
    try {
      const result = await api.setOptionAvailabilityByName(
        token,
        { name: modifier.name, isActive: !modifier.isActive, groupId: group.id },
        { signal },
      );
      if (signal.aborted) return;
      setMessage(
        result.changed === 0
          ? t("modifiers.center.toasts.everywhereUnchanged", { name: result.name })
          : t(
              result.isActive
                ? "modifiers.center.toasts.everywhereResumed"
                : "modifiers.center.toasts.everywherePaused",
              { name: result.name, count: result.changed },
            ),
      );
      await refresh();
    } catch (error) {
      if (!signal.aborted) setMessage(getMenuErrorMessage(error));
    } finally {
      if (!signal.aborted) setEverywhereId(null);
    }
  }

  async function syncAvailability(group: ModifierGroup, modifier: Modifier) {
    const signal = formRequests.current.signal;
    if (
      !canManage ||
      bulkRunning ||
      syncing.current ||
      signal.aborted ||
      authenticationTransitionPending()
    )
      return;
    syncing.current = true;
    setSyncingId(modifier.id);
    setMessage(null);
    try {
      const result = await api.syncModifierAvailability(
        token,
        group.id,
        modifier.id,
        { signal },
      );
      if (signal.aborted) return;
      setMessage(
        result.enqueued > 0
          ? t("modifiers.center.toasts.availabilitySyncQueued", {
              count: result.enqueued,
              skipped: result.skipped,
            })
          : t("modifiers.center.toasts.availabilitySyncEmpty"),
      );
    } catch (error) {
      if (!signal.aborted) setMessage(getMenuErrorMessage(error));
    } finally {
      syncing.current = false;
      if (!signal.aborted) setSyncingId(null);
    }
  }

  return (
    <section className="modifier-center">
      {canManage && selectedOptions.length > 0 && (
        <BulkBar
          kind="options"
          selected={selectedOptions}
          running={bulkRunning}
          failures={bulkFailures}
          onRun={(action, priceCents) => void runBulk(action, priceCents)}
          onClear={() => setSelection(new Set())}
          onDismissFailures={() => setBulkFailures(null)}
        />
      )}
      <div className="modifier-toolbar">
        <label className="modifier-search">
          <Search size={16} />
          <input
            disabled={bulkRunning}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t("modifiers.center.searchPlaceholder")}
          />
        </label>

        <select
          disabled={bulkRunning}
          value={activeFilter}
          onChange={(event) =>
            setActiveFilter(event.target.value as typeof activeFilter)
          }
        >
          <option value="ALL">{t("modifiers.center.statusAll")}</option>
          <option value="ACTIVE">{t("modifiers.center.statusActive")}</option>
          <option value="INACTIVE">
            {t("modifiers.center.statusInactive")}
          </option>
        </select>

        <button
          type="button"
          className="modifier-refresh-button"
          onClick={() => void groupsQuery.refetch()}
          title={t("modifiers.center.refresh")}
        >
          <RefreshCw size={16} />
        </button>

        <button
          type="button"
          className="modifier-refresh-button"
          disabled={Boolean(deferredSearch) || groups.length === 0}
          onClick={() =>
            setExpanded(
              openIds.size > 0 ? new Set() : new Set(groups.map((g) => g.id)),
            )
          }
          title={
            openIds.size > 0
              ? t("modifiers.center.collapseAll")
              : t("modifiers.center.expandAll")
          }
          aria-label={
            openIds.size > 0
              ? t("modifiers.center.collapseAll")
              : t("modifiers.center.expandAll")
          }
        >
          {openIds.size > 0 ? (
            <ChevronsDownUp size={16} />
          ) : (
            <ChevronsUpDown size={16} />
          )}
        </button>

        {canManage && (
          <button
            type="button"
            className="modifier-new-button"
            onClick={() => setEditingGroup(null)}
          >
            <CirclePlus size={17} />
            {t("modifiers.center.newGroup")}
          </button>
        )}
      </div>

      <div className="modifier-metrics">
        <div>
          <span>{t("modifiers.center.metrics.groups")}</span>
          <strong>{metrics.groups}</strong>
        </div>
        <div>
          <span>{t("modifiers.center.metrics.required")}</span>
          <strong>{metrics.required}</strong>
        </div>
        <div>
          <span>{t("modifiers.center.metrics.options")}</span>
          <strong>{metrics.options}</strong>
        </div>
        <div>
          <span>{t("modifiers.center.metrics.linkedProducts")}</span>
          <strong>{metrics.products}</strong>
        </div>
      </div>

      <div className="modifier-workspace">
        <section
          className="modifier-groups-list"
          aria-labelledby="modifier-groups-list-title"
        >
          <h2 id="modifier-groups-list-title" className="ros-sr-only">
            {t("modifiers.center.listTitle")}
          </h2>
          {groupsQuery.isLoading && (
            <div className="modifier-empty">
              {t("modifiers.center.loading")}
            </div>
          )}

          {!groupsQuery.isLoading && groups.length === 0 && (
            <div className="modifier-empty">
              <Settings2 size={24} />
              <strong>{t("modifiers.center.emptyTitle")}</strong>
              <span>{t("modifiers.center.emptyHint")}</span>
            </div>
          )}

          {groups.map((group) => {
            const open = Boolean(deferredSearch) || openIds.has(group.id);
            const paused = group.modifiers.filter((m) => !m.isActive).length;
            const productNames = [
              ...new Set(
                (group.products ?? [])
                  .map((link) => link.product?.name)
                  .filter(Boolean),
              ),
            ];
            return (
            <article
              key={group.id}
              className={[
                "modifier-group-row",
                group.isActive ? "" : "is-inactive",
                open ? "is-open" : "is-collapsed",
              ]
                .filter(Boolean)
                .join(" ")}
            >
              <header>
                <div>
                  <div className="modifier-group-title">
                    <button
                      type="button"
                      className="modifier-group-toggle"
                      aria-expanded={open}
                      disabled={Boolean(deferredSearch)}
                      onClick={() => toggleExpanded(group.id)}
                    >
                      <ChevronDown size={16} aria-hidden="true" />
                      <strong>{group.name}</strong>
                    </button>
                    <span>
                      {group.isRequired
                        ? t("modifiers.center.required")
                        : t("modifiers.center.optional")}
                    </span>
                    {!group.isActive && (
                      <span>{t("modifiers.center.inactive")}</span>
                    )}
                  </div>
                  <p className="modifier-group-summary">
                    {t("modifiers.center.summary", {
                      count: group.modifiers.length,
                    })}
                    {paused > 0 &&
                      ` · ${t("modifiers.center.pausedCount", { count: paused })}`}
                    {productNames.length > 0 &&
                      ` · ${productNames.join(", ")}`}
                  </p>
                  <p>
                    {group.description ||
                      t("modifiers.center.choicesRange", {
                        min: group.minSelected,
                        max: group.maxSelected,
                      })}
                  </p>
                </div>
                {canManage && (
                  <div className="modifier-row-actions">
                    <button
                      type="button"
                      onClick={() => setEditingGroup(group)}
                      title={t("modifiers.center.editGroup")}
                    >
                      <Pencil size={15} />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setEditingModifier({ group, modifier: null })
                      }
                    >
                      <CirclePlus size={15} />
                      {t("modifiers.center.option")}
                    </button>
                  </div>
                )}
              </header>

              {open && (
              <div className="modifier-options-list">
                {group.modifiers.length === 0 && (
                  <span className="modifier-no-options">
                    {t("modifiers.center.noOptions")}
                  </span>
                )}
                {group.modifiers.map((modifier) => (
                  <div
                    key={modifier.id}
                    className={
                      modifier.isActive
                        ? "modifier-option-cell"
                        : "modifier-option-cell is-inactive"
                    }
                  >
                    {canManage && (
                      <input
                        type="checkbox"
                        checked={selection.has(modifier.id)}
                        disabled={bulkRunning}
                        aria-label={t("menu.workspace.bulk.selectOption", {
                          name: modifier.name,
                          group: group.name,
                        })}
                        onChange={(event) =>
                          setSelection((current) => {
                            const next = new Set(current);
                            if (event.target.checked) next.add(modifier.id);
                            else next.delete(modifier.id);
                            return next;
                          })
                        }
                      />
                    )}
                    <button
                      type="button"
                      className="modifier-option-open"
                      disabled={!canManage || bulkRunning}
                      onClick={() => setEditingModifier({ group, modifier })}
                    >
                      <span>
                        <strong>{modifier.name}</strong>
                        <small>
                          {modifier.isActive
                            ? t("modifiers.center.optionAvailable")
                            : t("modifiers.center.optionInactive")}
                          {modifier.description
                            ? ` · ${modifier.description}`
                            : ""}
                        </small>
                      </span>
                      <b>
                        {modifier.priceCents > 0
                          ? `+ ${formatMenuMoney(modifier.priceCents)}`
                          : t("modifiers.center.noSurcharge")}
                      </b>
                    </button>
                    {canManage && (
                      <button
                        type="button"
                        className="modifier-option-pause"
                        aria-pressed={!modifier.isActive}
                        disabled={
                          bulkRunning ||
                          togglingId === modifier.id ||
                          syncingId === modifier.id
                        }
                        title={t(
                          modifier.isActive
                            ? "modifiers.center.pauseOption"
                            : "modifiers.center.resumeOption",
                          { name: modifier.name },
                        )}
                        onClick={() => void toggleModifier(group, modifier)}
                      >
                        {modifier.isActive ? (
                          <Pause size={14} aria-hidden="true" />
                        ) : (
                          <Play size={14} aria-hidden="true" />
                        )}
                        <span className="ros-sr-only">
                          {t(
                            modifier.isActive
                              ? "modifiers.center.pauseOption"
                              : "modifiers.center.resumeOption",
                            { name: modifier.name },
                          )}
                        </span>
                      </button>
                    )}
                    {canManage &&
                      (groupsByOptionName.get(foldOptionName(modifier.name))
                        ?.size ?? 0) > 1 && (
                        <button
                          type="button"
                          className="modifier-option-pause"
                          aria-pressed={!modifier.isActive}
                          disabled={
                            bulkRunning ||
                            everywhereId !== null ||
                            togglingId === modifier.id ||
                            syncingId === modifier.id
                          }
                          title={t(
                            modifier.isActive
                              ? "modifiers.center.pauseEverywhere"
                              : "modifiers.center.resumeEverywhere",
                            {
                              name: modifier.name,
                              count:
                                groupsByOptionName.get(
                                  foldOptionName(modifier.name),
                                )?.size ?? 0,
                            },
                          )}
                          onClick={() => void toggleEverywhere(group, modifier)}
                        >
                          <Layers size={14} aria-hidden="true" />
                          <span className="ros-sr-only">
                            {t(
                              modifier.isActive
                                ? "modifiers.center.pauseEverywhere"
                                : "modifiers.center.resumeEverywhere",
                              {
                                name: modifier.name,
                                count:
                                  groupsByOptionName.get(
                                    foldOptionName(modifier.name),
                                  )?.size ?? 0,
                              },
                            )}
                          </span>
                        </button>
                      )}
                    {canManage && (
                      <button
                        type="button"
                        className="modifier-option-pause"
                        disabled={
                          bulkRunning ||
                          syncingId !== null ||
                          togglingId === modifier.id
                        }
                        title={t("modifiers.center.syncAvailability", {
                          name: modifier.name,
                        })}
                        onClick={() => void syncAvailability(group, modifier)}
                      >
                        <RefreshCw size={14} aria-hidden="true" />
                        <span className="ros-sr-only">
                          {t("modifiers.center.syncAvailability", {
                            name: modifier.name,
                          })}
                        </span>
                      </button>
                    )}
                  </div>
                ))}
              </div>

              )}

              {open && (
              <footer>
                <span>
                  {group.minSelected === group.maxSelected
                    ? t("modifiers.center.choicesExact", {
                        count: group.minSelected,
                      })
                    : t("modifiers.center.choicesBetween", {
                        min: group.minSelected,
                        max: group.maxSelected,
                      })}
                </span>
                <span>
                  {t("modifiers.center.productCount", {
                    count:
                      group._count?.products ?? group.products?.length ?? 0,
                  })}
                </span>
              </footer>
              )}
            </article>
            );
          })}
        </section>

        {editingGroup !== undefined && (
          <ModifierGroupForm
            group={editingGroup}
            saving={saving}
            onSave={saveGroup}
            onCancel={() => setEditingGroup(undefined)}
          />
        )}
      </div>

      <DialogPresence>
        {editingModifier && (
          <Modal
            title={
              editingModifier.modifier
                ? t("modifiers.optionForm.editTitle")
                : t("modifiers.optionForm.newTitle")
            }
            subtitle={t("modifiers.center.dialogGroup", {
              name: editingModifier.group.name,
            })}
            size="lg"
            onClose={() => setEditingModifier(null)}
            className="modifier-dialog-v2"
            bodyClassName="modifier-dialog-v2-body"
            footerClassName="modifier-dialog-v2-foot"
            footer={
              <>
                <button type="button" onClick={() => setEditingModifier(null)}>
                  {t("modifiers.common.cancel")}
                </button>
                <button
                  type="submit"
                  form={modifierFormId}
                  className="is-primary"
                  disabled={saving}
                >
                  <Check size={15} />
                  {saving
                    ? t("modifiers.common.saving")
                    : t("modifiers.optionForm.save")}
                </button>
              </>
            }
          >
            <ModifierForm
              modifier={editingModifier.modifier}
              builderRole={editingModifier.group.builderRole}
              saving={saving}
              onSave={saveModifier}
              onCancel={() => setEditingModifier(null)}
              formId={modifierFormId}
              chromeless
            />
          </Modal>
        )}
      </DialogPresence>

      {message && <div className="menu-message">{message}</div>}
    </section>
  );
}
