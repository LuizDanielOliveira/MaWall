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
        setMessage("Grupo atualizado.");
      } else {
        await api.createModifierGroup(token, input);
        setMessage("Grupo criado.");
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
        setMessage("Opção atualizada.");
      } else {
        await api.createModifier(token, editingModifier.group.id, input);
        setMessage("Opção criada.");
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
            placeholder="Buscar grupo ou opção"
          />
        </label>

        <select
          value={activeFilter}
          onChange={(event) =>
            setActiveFilter(event.target.value as typeof activeFilter)
          }
        >
          <option value="ALL">Todos os status</option>
          <option value="ACTIVE">Ativos</option>
          <option value="INACTIVE">Inativos</option>
        </select>

        <button
          type="button"
          className="modifier-refresh-button"
          onClick={() => void groupsQuery.refetch()}
          title="Atualizar modificadores"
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
            Novo grupo
          </button>
        )}
      </div>

      <div className="modifier-metrics">
        <div>
          <span>Grupos</span>
          <strong>{metrics.groups}</strong>
        </div>
        <div>
          <span>Obrigatórios</span>
          <strong>{metrics.required}</strong>
        </div>
        <div>
          <span>Opções</span>
          <strong>{metrics.options}</strong>
        </div>
        <div>
          <span>Produtos vinculados</span>
          <strong>{metrics.products}</strong>
        </div>
      </div>

      <div className="modifier-workspace">
        <section className="modifier-groups-list" aria-labelledby="modifier-groups-list-title">
          <h2 id="modifier-groups-list-title" className="ros-sr-only">
            Grupos de modificadores
          </h2>
          {groupsQuery.isLoading && (
            <div className="modifier-empty">Carregando modificadores...</div>
          )}

          {!groupsQuery.isLoading && groups.length === 0 && (
            <div className="modifier-empty">
              <Settings2 size={24} />
              <strong>Nenhum grupo encontrado</strong>
              <span>
                Crie escolhas reutilizáveis para os produtos do cardápio.
              </span>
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
                    <span>{group.isRequired ? "Obrigatório" : "Opcional"}</span>
                    {!group.isActive && <span>Inativo</span>}
                  </div>
                  <p>
                    {group.description ||
                      `${group.minSelected} a ${group.maxSelected} escolha(s)`}
                  </p>
                </div>
                {canManage && (
                  <div className="modifier-row-actions">
                    <button
                      type="button"
                      onClick={() => setEditingGroup(group)}
                      title="Editar grupo"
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
                      Opção
                    </button>
                  </div>
                )}
              </header>

              <div className="modifier-options-list">
                {group.modifiers.length === 0 && (
                  <span className="modifier-no-options">
                    Nenhuma opção cadastrada.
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
                        {modifier.isActive ? "Disponível" : "Inativa"}
                        {modifier.description
                          ? ` · ${modifier.description}`
                          : ""}
                      </small>
                    </span>
                    <b>
                      {modifier.priceCents > 0
                        ? `+ ${formatMenuMoney(modifier.priceCents)}`
                        : "Sem acréscimo"}
                    </b>
                  </button>
                ))}
              </div>

              <footer>
                <span>
                  {group.minSelected === group.maxSelected
                    ? `${group.minSelected} escolha(s)`
                    : `${group.minSelected} a ${group.maxSelected} escolhas`}
                </span>
                <span>
                  {group._count?.products ?? group.products?.length ?? 0}{" "}
                  produto(s)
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
          title={editingModifier.modifier ? "Editar opção" : "Nova opção"}
          subtitle={`Grupo ${editingModifier.group.name}`}
          size="lg"
          onClose={() => setEditingModifier(null)}
          className="modifier-dialog-v2"
          bodyClassName="modifier-dialog-v2-body"
          footerClassName="modifier-dialog-v2-foot"
          footer={
            <>
              <button type="button" onClick={() => setEditingModifier(null)}>
                Cancelar
              </button>
              <button
                type="submit"
                form={modifierFormId}
                className="is-primary"
                disabled={saving}
              >
                <Check size={15} />
                {saving ? "Salvando..." : "Salvar opção"}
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
