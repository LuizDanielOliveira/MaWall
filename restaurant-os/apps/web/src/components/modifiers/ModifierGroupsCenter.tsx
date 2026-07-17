import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CirclePlus,
  Pencil,
  Search,
  Settings2,
  SlidersHorizontal,
  Check,
} from "lucide-react";
import { useDeferredValue, useId, useMemo, useState } from "react";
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
import { Modal } from "../../ui/components";
import "./modifier-dialog.css";

export function ModifierGroupsCenter({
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
  const [message, setMessage] = useState<string | null>(null);
  const modifierFormId = useId();
  const deferredSearch = useDeferredValue(search.trim());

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

  const groups = groupsQuery.data ?? [];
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

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["modifier-groups"] }),
      queryClient.invalidateQueries({ queryKey: ["products"] }),
      queryClient.invalidateQueries({ queryKey: ["product-detail"] }),
    ]);
  }

  async function saveGroup(input: ModifierGroupInput) {
    setSaving(true);
    setMessage(null);
    try {
      if (editingGroup) {
        await api.updateModifierGroup(token, editingGroup.id, input);
        setMessage(t("modifiers.center.toasts.groupUpdated"));
      } else {
        await api.createModifierGroup(token, input);
        setMessage(t("modifiers.center.toasts.groupCreated"));
      }
      await refresh();
      return true;
    } catch (error) {
      setMessage(getMenuErrorMessage(error));
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function saveModifier(input: ModifierInput) {
    if (!editingModifier) return false;
    setSaving(true);
    setMessage(null);
    try {
      if (editingModifier.modifier) {
        await api.updateModifier(
          token,
          editingModifier.group.id,
          editingModifier.modifier.id,
          input,
        );
        setMessage(t("modifiers.center.toasts.optionUpdated"));
      } else {
        await api.createModifier(token, editingModifier.group.id, input);
        setMessage(t("modifiers.center.toasts.optionCreated"));
      }
      await refresh();
      return true;
    } catch (error) {
      setMessage(getMenuErrorMessage(error));
      return false;
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="modifier-center">
      <div className="modifier-toolbar">
        <label className="modifier-search">
          <Search size={16} />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t("modifiers.center.searchPlaceholder")}
          />
        </label>

        <select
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
          <SlidersHorizontal size={16} />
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
        <section className="modifier-groups-list" aria-labelledby="modifier-groups-list-title">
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

          {groups.map((group) => (
            <article
              key={group.id}
              className={
                group.isActive
                  ? "modifier-group-row"
                  : "modifier-group-row is-inactive"
              }
            >
              <header>
                <div>
                  <div className="modifier-group-title">
                    <strong>{group.name}</strong>
                    <span>
                      {group.isRequired
                        ? t("modifiers.center.required")
                        : t("modifiers.center.optional")}
                    </span>
                    {!group.isActive && (
                      <span>{t("modifiers.center.inactive")}</span>
                    )}
                  </div>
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

              <div className="modifier-options-list">
                {group.modifiers.length === 0 && (
                  <span className="modifier-no-options">
                    {t("modifiers.center.noOptions")}
                  </span>
                )}
                {group.modifiers.map((modifier) => (
                  <button
                    key={modifier.id}
                    type="button"
                    className={modifier.isActive ? "" : "is-inactive"}
                    disabled={!canManage}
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
                ))}
              </div>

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
            </article>
          ))}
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
            saving={saving}
            onSave={saveModifier}
            onCancel={() => setEditingModifier(null)}
            formId={modifierFormId}
            chromeless
          />
        </Modal>
      )}

      {message && <div className="menu-message">{message}</div>}
    </section>
  );
}
