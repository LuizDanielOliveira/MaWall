import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronDown, ChevronUp, Settings2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { api, type Product } from "../../lib/api";
import { getMenuErrorMessage } from "../menu/menu.utils";

export function ProductModifierGroupsPanel({
  token,
  product,
  canManage,
}: {
  token: string;
  product: Product;
  canManage: boolean;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const groupsQuery = useQuery({
    queryKey: ["modifier-groups", "product-panel"],
    queryFn: () => api.modifierGroups(token),
  });
  const associationsQuery = useQuery({
    queryKey: ["product-modifier-groups", product.id],
    queryFn: () => api.productModifierGroups(token, product.id),
  });

  const groups = groupsQuery.data ?? [];
  const associations = associationsQuery.data ?? [];

  useEffect(() => {
    setSelectedIds(
      associations.map((association) => association.modifierGroupId),
    );
  }, [associations]);

  function toggle(groupId: string) {
    setSelectedIds((current) =>
      current.includes(groupId)
        ? current.filter((id) => id !== groupId)
        : [...current, groupId],
    );
  }

  function move(groupId: string, direction: -1 | 1) {
    setSelectedIds((current) => {
      const index = current.indexOf(groupId);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  async function save() {
    setSaving(true);
    setMessage(null);
    try {
      await api.updateProductModifierGroups(
        token,
        product.id,
        selectedIds.map((modifierGroupId, index) => ({
          modifierGroupId,
          sortOrder: index + 1,
        })),
      );
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ["product-modifier-groups", product.id],
        }),
        queryClient.invalidateQueries({
          queryKey: ["product-detail", product.id],
        }),
        queryClient.invalidateQueries({ queryKey: ["products"] }),
        queryClient.invalidateQueries({ queryKey: ["modifier-groups"] }),
      ]);
      setEditing(false);
      setMessage(t("modifiers.productPanel.updated"));
    } catch (error) {
      setMessage(getMenuErrorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  const selectedGroups = selectedIds
    .map((id) => groups.find((group) => group.id === id))
    .filter((group): group is NonNullable<typeof group> => Boolean(group));
  const shownGroups = (
    editing ? selectedGroups : associations.map((link) => link.modifierGroup)
  ).filter((group) => group.isActive);
  const explicitBuilder = shownGroups.some(
    (group) => group.builderRole && group.builderRole !== "STANDARD",
  );
  const builderReady =
    shownGroups.filter((group) => group.builderRole === "HALVES").length ===
      1 &&
    shownGroups.filter((group) => group.builderRole === "SIZE").length <= 1 &&
    shownGroups.every(
      (group) =>
        !group.isRequired || group.modifiers.some((option) => option.isActive),
    );

  return (
    <section className="product-modifier-panel">
      <header>
        <div>
          <strong>{t("modifiers.productPanel.title")}</strong>
          <span>
            {associations.length === 0
              ? t("modifiers.productPanel.noGroups")
              : t("modifiers.productPanel.linkedCount", {
                  count: associations.length,
                })}
          </span>
        </div>
        {canManage && (
          <button
            type="button"
            onClick={() => setEditing((current) => !current)}
          >
            <Settings2 size={14} />
            {editing
              ? t("modifiers.productPanel.close")
              : t("modifiers.productPanel.configure")}
          </button>
        )}
      </header>
      {product.builderKind === "HALF_AND_HALF" && (
        <p className="product-modifier-message" role="status">
          {t(
            `menu.storefrontFields.${!explicitBuilder ? "builderLegacy" : builderReady ? "builderGroupsReady" : "builderGroupsMissing"}`,
          )}
        </p>
      )}

      {!editing ? (
        <div className="product-modifier-summary">
          {associations.length === 0 && (
            <span>{t("modifiers.productPanel.noneLinked")}</span>
          )}
          {associations.map((association) => (
            <div key={association.id}>
              <strong>{association.modifierGroup.name}</strong>
              <small>
                {association.modifierGroup.isRequired
                  ? t("modifiers.productPanel.required")
                  : t("modifiers.productPanel.optional")}{" "}
                ·{" "}
                {t("modifiers.productPanel.optionCount", {
                  count: association.modifierGroup.modifiers.filter(
                    (item) => item.isActive,
                  ).length,
                })}
              </small>
            </div>
          ))}
        </div>
      ) : (
        <div className="product-modifier-editor">
          {groups.map((group) => {
            const selected = selectedIds.includes(group.id);
            const position = selectedIds.indexOf(group.id);
            return (
              <div key={group.id} className={selected ? "is-selected" : ""}>
                <label>
                  <input
                    type="checkbox"
                    checked={selected}
                    onChange={() => toggle(group.id)}
                  />
                  <span>
                    <strong>{group.name}</strong>
                    <small>
                      {group.builderRole === "SIZE"
                        ? t("menu.storefrontFields.roleSize")
                        : group.builderRole === "HALVES"
                          ? t("menu.storefrontFields.roleHalves")
                          : t("menu.storefrontFields.roleStandard")}
                      {" · "}
                      {group.isRequired
                        ? t("modifiers.productPanel.required")
                        : t("modifiers.productPanel.optional")}
                    </small>
                  </span>
                </label>
                {selected && (
                  <span className="product-modifier-order">
                    <button
                      type="button"
                      disabled={position === 0}
                      onClick={() => move(group.id, -1)}
                      title={t("modifiers.productPanel.moveUp")}
                    >
                      <ChevronUp size={14} />
                    </button>
                    <button
                      type="button"
                      disabled={position === selectedGroups.length - 1}
                      onClick={() => move(group.id, 1)}
                      title={t("modifiers.productPanel.moveDown")}
                    >
                      <ChevronDown size={14} />
                    </button>
                  </span>
                )}
              </div>
            );
          })}

          <button
            type="button"
            className="product-modifier-save"
            disabled={
              saving ||
              (product.builderKind === "HALF_AND_HALF" &&
                explicitBuilder &&
                !builderReady)
            }
            onClick={() => void save()}
          >
            <Check size={15} />
            {saving
              ? t("modifiers.common.saving")
              : t("modifiers.productPanel.saveGroups")}
          </button>
        </div>
      )}

      {message && <small className="product-modifier-message">{message}</small>}
    </section>
  );
}
