import "./substrate.css";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronDown, ChevronUp, Settings2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../auth/use-auth";
import { api, type Product } from "../../lib/api";
import {
  authorizationFingerprint,
  onAuthenticationTransition,
  readAuthenticationTransition,
} from "../../lib/authorization-session";
import { useCatalogFormRequests } from "../menu/catalog-form-request";
import { getMenuErrorMessage } from "../menu/menu.utils";
import { explicitBuilderGroupsReady } from "./product-builder-groups";
import "./product-modifier-groups.css";
import { useMenuEditorGuard, useMenuNavigation } from "../menu/menu-navigation";

type PanelProps = {
  token: string;
  product: Product;
  canManage: boolean;
};

export function ProductModifierGroupsPanel(props: PanelProps) {
  const { user, authorizationIdentity } = useAuth();
  const { t } = useTranslation();
  const [, setTransitionPulse] = useState(0);
  useEffect(
    () =>
      onAuthenticationTransition(() =>
        setTransitionPulse((value) => value + 1),
      ),
    [],
  );
  const fingerprint = user ? authorizationFingerprint(user) : null;
  const [phase, confirmedFingerprint, generation] =
    readAuthenticationTransition();
  if (
    !user ||
    phase !== 0 ||
    confirmedFingerprint !== fingerprint ||
    props.product.tenantId !== user.tenantId ||
    props.product.branchId !== user.branchId ||
    !user.permissions.includes("product.view")
  ) {
    return <p role="status">{t("menu.storefrontFields.identityTransition")}</p>;
  }
  return (
    <ProductGroupsEditor
      key={`${authorizationIdentity}:${fingerprint}:${props.product.id}`}
      {...props}
      canManage={props.canManage && user.permissions.includes("product.manage")}
      fingerprint={fingerprint!}
      generation={generation}
    />
  );
}

function ProductGroupsEditor({
  token,
  product,
  canManage,
  fingerprint,
  generation,
}: PanelProps & { fingerprint: string; generation: number }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const formRequests = useCatalogFormRequests();
  const busy = useRef(false);
  const permission = useRef(canManage);
  permission.current = canManage;
  const [editing, setEditing] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const groupsQuery = useQuery({
    queryKey: ["modifier-groups", "product-panel", fingerprint],
    queryFn: ({ signal }) => api.modifierGroups(token, undefined, { signal }),
  });
  const associationsQuery = useQuery({
    queryKey: ["product-modifier-groups", product.id, fingerprint],
    queryFn: ({ signal }) =>
      api.productModifierGroups(token, product.id, { signal }),
  });

  const groups = groupsQuery.data ?? [];
  const associations = associationsQuery.data ?? [];
  const navigate = useMenuNavigation();
  useMenuEditorGuard(editing && JSON.stringify(selectedIds) !== JSON.stringify(associations.map(link => link.modifierGroupId)), saving);

  useEffect(() => {
    if (!editing && associationsQuery.data) {
      setSelectedIds(
        associationsQuery.data.map((link) => link.modifierGroupId),
      );
    }
  }, [associationsQuery.data, editing]);

  useEffect(() => {
    if (!canManage) {
      formRequests.current.abort();
      setEditing(false);
    }
  }, [canManage, formRequests]);

  function identityCurrent() {
    const current = readAuthenticationTransition();
    return (
      current[0] === 0 &&
      current[1] === fingerprint &&
      current[2] === generation &&
      !formRequests.current.signal.aborted
    );
  }

  const dataReady = groupsQuery.isSuccess && associationsQuery.isSuccess;
  function editable() {
    return (
      permission.current && dataReady && identityCurrent() && !busy.current
    );
  }

  function configure() {
    if (!editable()) return;
    if (editing) { navigate(() => setEditing(false)); return; }
    setSelectedIds(associations.map((link) => link.modifierGroupId));
    setMessage(null);
    setEditing((current) => !current);
  }

  function toggle(groupId: string) {
    if (!editable()) return;
    setSelectedIds((current) =>
      current.includes(groupId)
        ? current.filter((id) => id !== groupId)
        : [...current, groupId],
    );
  }

  function move(groupId: string, direction: -1 | 1) {
    if (!editable()) return;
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
    if (!editable() || !editing || !selectionComplete || !builderReadyToSave)
      return;
    busy.current = true;
    const signal = formRequests.current.signal;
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
        { signal },
      );
      if (!identityCurrent() || !permission.current) return;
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
      if (!identityCurrent() || !permission.current) return;
      setEditing(false);
      setMessage(t("modifiers.productPanel.updated"));
    } catch (error) {
      if (identityCurrent() && permission.current)
        setMessage(getMenuErrorMessage(error));
    } finally {
      busy.current = false;
      if (identityCurrent()) setSaving(false);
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
  const builderReady = explicitBuilderGroupsReady(shownGroups);
  const selectionComplete = selectedGroups.length === selectedIds.length;
  // Meio a meio antigo: ja tem grupos ligados, sem papel declarado. O servidor
  // aceita, e travar aqui impediria ate adicionar uma borda. Sem grupo nenhum,
  // continua exigindo os papeis.
  const builderReadyToSave =
    product.builderKind !== "HALF_AND_HALF" ||
    builderReady ||
    (!explicitBuilder && associations.length > 0 && shownGroups.length > 0);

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
            disabled={!dataReady || saving}
            aria-expanded={editing}
            onClick={configure}
          >
            <Settings2 size={14} />
            {editing
              ? t("modifiers.productPanel.close")
              : t("modifiers.productPanel.configure")}
          </button>
        )}
      </header>
      {!dataReady && (
        <p className="product-modifier-message" role="status">
          {groupsQuery.isError || associationsQuery.isError
            ? t("modifiers.productPanel.loadFailed")
            : t("modifiers.productPanel.loading")}
        </p>
      )}
      {product.builderKind === "HALF_AND_HALF" && (
        <p className="product-modifier-message" role="status">
          {t(
            `menu.storefrontFields.${!editing && !explicitBuilder && associations.length > 0 ? "builderLegacy" : builderReady ? "builderGroupsReady" : "builderGroupsMissing"}`,
          )}
        </p>
      )}

      {!editing || !canManage ? (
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
                    disabled={saving || (!group.isActive && !selected)}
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
                      {!group.isActive &&
                        ` · ${t("modifiers.productPanel.inactive")}`}
                    </small>
                  </span>
                </label>
                {selected && (
                  <span className="product-modifier-order">
                    <button
                      type="button"
                      disabled={saving || position === 0}
                      onClick={() => move(group.id, -1)}
                      title={t("modifiers.productPanel.moveUp")}
                    >
                      <ChevronUp size={14} />
                    </button>
                    <button
                      type="button"
                      disabled={
                        saving || position === selectedGroups.length - 1
                      }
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

          <p className="product-modifier-message">
            {t("modifiers.productPanel.editorHint")}
          </p>

          <button
            type="button"
            className="product-modifier-save"
            disabled={
              saving || !dataReady || !selectionComplete || !builderReadyToSave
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
