import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { formatDateTime as fmtDateTime } from "../../ui/formatters";
import {
  KeyRound,
  Lock,
  Plus,
  Shield,
  ShieldAlert,
  UserPlus,
  Users,
} from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import {
  ApiError,
  api,
  type AdminRole,
  type AdminRoleDetail,
  type AdminUser,
  type AdminUserDetail,
  type PermissionDef,
} from "../../lib/api";
import {
  groupPermissionsByModule,
  sensitivePermissions,
} from "./admin.utils";
import { Modal } from "../../ui/components";

type Props = {
  token: string | null;
  canViewUsers: boolean;
  canManageUsers: boolean;
  canViewRoles: boolean;
  canManageRoles: boolean;
};

type Tab = "users" | "roles";

export function AdminCenter({
  token,
  canViewUsers,
  canManageUsers,
  canViewRoles,
  canManageRoles,
}: Props) {
  const [tab, setTab] = useState<Tab>(canViewUsers ? "users" : "roles");
  const [banner, setBanner] = useState<string | null>(null);

  function notify(message: string) {
    setBanner(message);
    window.setTimeout(() => setBanner(null), 4000);
  }

  if (!canViewUsers && !canViewRoles) {
    return (
      <div className="cc-empty-card">
        <Lock size={26} />
        <strong>Acesso restrito</strong>
        <span>Você não tem permissão para acessar a administração.</span>
      </div>
    );
  }

  return (
    <div className="adm-page">
      <header className="adm-head">
        <div>
          <span className="cc-kicker">
            <Shield size={13} />
            Segurança
          </span>
          <h2>Usuários e cargos</h2>
          <p>Controle quem acessa o sistema e o que cada um pode fazer.</p>
        </div>
      </header>

      <div className="rsv-tabs">
        {canViewUsers && (
          <button
            className={tab === "users" ? "is-active" : ""}
            onClick={() => setTab("users")}
          >
            <Users size={15} />
            Usuários
          </button>
        )}
        {canViewRoles && (
          <button
            className={tab === "roles" ? "is-active" : ""}
            onClick={() => setTab("roles")}
          >
            <Shield size={15} />
            Cargos e permissões
          </button>
        )}
      </div>

      {banner && <div className="rsv-banner">{banner}</div>}

      {tab === "users" ? (
        <UsersPanel
          token={token as string}
          canManage={canManageUsers}
          onNotify={notify}
        />
      ) : (
        <RolesPanel
          token={token as string}
          canManage={canManageRoles}
          onNotify={notify}
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ Users */

function UsersPanel({
  token,
  canManage,
  onNotify,
}: {
  token: string;
  canManage: boolean;
  onNotify: (m: string) => void;
}) {
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const usersQuery = useQuery({
    queryKey: ["admin-users"],
    queryFn: () => api.adminUsers(token),
  });
  const rolesQuery = useQuery({
    queryKey: ["admin-roles"],
    queryFn: () => api.adminRoles(token),
  });

  const users = usersQuery.data ?? [];
  useEffect(() => {
    if (users.length && (!selectedId || !users.some((u) => u.id === selectedId)))
      setSelectedId(users[0].id);
  }, [users, selectedId]);

  const detailQuery = useQuery({
    queryKey: ["admin-user", selectedId],
    queryFn: () => api.adminUser(token, selectedId as string),
    enabled: Boolean(selectedId),
  });

  function refresh(id?: string | null) {
    void queryClient.invalidateQueries({ queryKey: ["admin-users"] });
    void queryClient.invalidateQueries({ queryKey: ["admin-roles"] });
    if (id) void queryClient.invalidateQueries({ queryKey: ["admin-user", id] });
  }

  return (
    <div className="adm-body">
      <section className="adm-list-panel">
        <div className="adm-list-head">
          <strong>{users.length} usuário(s)</strong>
          {canManage && (
            <button className="cust-primary adm-sm" onClick={() => setCreating(true)}>
              <UserPlus size={15} />
              Novo
            </button>
          )}
        </div>
        <div className="adm-list">
          {usersQuery.isLoading ? (
            <div className="cust-muted">Carregando…</div>
          ) : users.length === 0 ? (
            <div className="cust-muted">Nenhum usuário cadastrado.</div>
          ) : (
            users.map((user) => (
              <UserRow
                key={user.id}
                user={user}
                active={selectedId === user.id}
                onClick={() => setSelectedId(user.id)}
              />
            ))
          )}
        </div>
      </section>

      <section className="adm-detail-panel">
        {detailQuery.data ? (
          <UserDetail
            token={token}
            user={detailQuery.data}
            roles={rolesQuery.data ?? []}
            canManage={canManage}
            onChanged={() => refresh(detailQuery.data!.id)}
            onNotify={onNotify}
          />
        ) : (
          <div className="cust-empty">
            <Users size={26} />
            <strong>Selecione um usuário</strong>
            <span>Escolha um usuário para ver detalhes e cargos.</span>
          </div>
        )}
      </section>

      {creating && (
        <UserForm
          token={token}
          roles={rolesQuery.data ?? []}
          onClose={() => setCreating(false)}
          onSaved={(u) => {
            setCreating(false);
            refresh(u.id);
            setSelectedId(u.id);
            onNotify("Usuário criado.");
          }}
        />
      )}
    </div>
  );
}

function UserRow({
  user,
  active,
  onClick,
}: {
  user: AdminUser;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button className={active ? "cust-row is-active" : "cust-row"} onClick={onClick}>
      <span className="cust-avatar">{user.name.slice(0, 1).toUpperCase()}</span>
      <span className="cust-row-main">
        <strong>{user.name}</strong>
        <small>{user.email}</small>
      </span>
      <span className="cust-row-meta">
        <StatusPill status={user.status} />
        <em className="is-faded">{user.roles.map((r) => r.name).join(", ") || "—"}</em>
      </span>
    </button>
  );
}

function StatusPill({ status }: { status: string }) {
  const tone =
    status === "ACTIVE" ? "success" : status === "BLOCKED" ? "danger" : "muted";
  const label =
    status === "ACTIVE" ? "Ativo" : status === "BLOCKED" ? "Bloqueado" : "Inativo";
  return <span className={`rsv-pill tone-${tone}`}>{label}</span>;
}

function UserDetail({
  token,
  user,
  roles,
  canManage,
  onChanged,
  onNotify,
}: {
  token: string;
  user: AdminUserDetail;
  roles: AdminRole[];
  canManage: boolean;
  onChanged: () => void;
  onNotify: (m: string) => void;
}) {
  const [roleIds, setRoleIds] = useState<string[]>(user.roles.map((r) => r.id));
  const [pwOpen, setPwOpen] = useState(false);
  const [pw, setPw] = useState("");

  useEffect(() => {
    setRoleIds(user.roles.map((r) => r.id));
    setPwOpen(false);
    setPw("");
  }, [user.id, user.roles]);

  const dirtyRoles = useMemo(() => {
    const current = new Set(user.roles.map((r) => r.id));
    return (
      roleIds.length !== current.size || roleIds.some((id) => !current.has(id))
    );
  }, [roleIds, user.roles]);

  const action = useMutation({
    mutationFn: (fn: () => Promise<unknown>) => fn(),
    onSuccess: onChanged,
    onError: (e) => onNotify(errorMessage(e)),
  });

  return (
    <>
      <div className="cust-detail-head">
        <span className="cust-avatar is-lg">{user.name.slice(0, 1).toUpperCase()}</span>
        <div className="cust-detail-id">
          <h2>{user.name}</h2>
          <div className="cust-contacts">
            <span>{user.email}</span>
            <StatusPill status={user.status} />
            {user.lastLoginAt && (
              <span>Último acesso: {formatDateTime(user.lastLoginAt)}</span>
            )}
          </div>
        </div>
        {canManage && (
          <div className="adm-detail-actions">
            <button className="cust-ghost" onClick={() => setPwOpen((v) => !v)}>
              <KeyRound size={14} /> Senha
            </button>
            <button
              className={user.status === "ACTIVE" ? "adm-danger" : "cust-ghost"}
              onClick={() =>
                action.mutate(() =>
                  api.setUserActive(token, user.id, user.status !== "ACTIVE"),
                )
              }
            >
              {user.status === "ACTIVE" ? "Desativar" : "Ativar"}
            </button>
          </div>
        )}
      </div>

      {pwOpen && canManage && (
        <div className="adm-pw-row">
          <input
            type="password"
            value={pw}
            onChange={(e) => setPw(e.target.value)}
            placeholder="Nova senha (mín. 8 caracteres)"
          />
          <button
            className="cust-primary adm-sm"
            disabled={pw.length < 8}
            onClick={() =>
              action.mutate(async () => {
                await api.resetUserPassword(token, user.id, pw);
                setPw("");
                setPwOpen(false);
                onNotify("Senha redefinida.");
              })
            }
          >
            Salvar senha
          </button>
        </div>
      )}

      <div className="cust-section">
        <span className="cc-kicker">
          <Shield size={13} />
          Cargos
        </span>
        <div className="adm-role-checks">
          {roles.map((role) => (
            <label key={role.id} className="adm-check">
              <input
                type="checkbox"
                disabled={!canManage}
                checked={roleIds.includes(role.id)}
                onChange={(e) =>
                  setRoleIds((ids) =>
                    e.target.checked
                      ? [...ids, role.id]
                      : ids.filter((id) => id !== role.id),
                  )
                }
              />
              <span>{role.name}</span>
            </label>
          ))}
        </div>
        {canManage && dirtyRoles && (
          <button
            className="cust-primary adm-sm"
            onClick={() =>
              action.mutate(async () => {
                await api.setUserRoles(token, user.id, roleIds);
                onNotify("Cargos atualizados.");
              })
            }
          >
            Salvar cargos
          </button>
        )}
      </div>

      <div className="cust-section">
        <span className="cc-kicker">Permissões efetivas ({user.permissions.length})</span>
        <div className="adm-perm-chips">
          {user.permissions.map((p) => (
            <code key={p}>{p}</code>
          ))}
        </div>
      </div>
    </>
  );
}

function UserForm({
  token,
  roles,
  onClose,
  onSaved,
}: {
  token: string;
  roles: AdminRole[];
  onClose: () => void;
  onSaved: (u: AdminUserDetail) => void;
}) {
  const formId = useId();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [roleIds, setRoleIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: () =>
      api.createUser(token, { name: name.trim(), email: email.trim(), password, roleIds }),
    onSuccess: onSaved,
    onError: (e) => setError(errorMessage(e)),
  });

  return (
    <Modal
      title="Novo usuário"
      subtitle="Crie o acesso e defina os cargos iniciais"
      size="md"
      onClose={onClose}
      className="cust-modal cust-modal-v2"
      bodyClassName="cust-modal-ds-body"
      footerClassName="cust-modal-ds-foot"
      footer={
        <>
          <button type="button" className="cust-ghost" onClick={onClose}>
            Cancelar
          </button>
          <button
            type="submit"
            form={formId}
            className="cust-primary"
            disabled={save.isPending}
          >
            {save.isPending ? "Criando…" : "Criar usuário"}
          </button>
        </>
      }
    >
      <form
        id={formId}
        className="cust-modal-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (roleIds.length === 0) {
            setError("Selecione ao menos um cargo.");
            return;
          }
          save.mutate();
        }}
      >
          <label>
            Nome*
            <input autoFocus value={name} onChange={(e) => setName(e.target.value)} required />
          </label>
          <label>
            Email*
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </label>
          <label>
            Senha inicial* (mín. 8)
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              minLength={8}
              required
            />
          </label>
          <div className="adm-modal-section">
            <span>Cargos</span>
            <div className="adm-role-checks">
              {roles.map((role) => (
                <label key={role.id} className="adm-check">
                  <input
                    type="checkbox"
                    checked={roleIds.includes(role.id)}
                    onChange={(e) =>
                      setRoleIds((ids) =>
                        e.target.checked
                          ? [...ids, role.id]
                          : ids.filter((id) => id !== role.id),
                      )
                    }
                  />
                  <span>{role.name}</span>
                </label>
              ))}
            </div>
          </div>
        {error && <div className="cust-form-error" role="alert">{error}</div>}
      </form>
    </Modal>
  );
}

/* ------------------------------------------------------------------ Roles */

function RolesPanel({
  token,
  canManage,
  onNotify,
}: {
  token: string;
  canManage: boolean;
  onNotify: (m: string) => void;
}) {
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const rolesQuery = useQuery({
    queryKey: ["admin-roles"],
    queryFn: () => api.adminRoles(token),
  });
  const permsQuery = useQuery({
    queryKey: ["admin-permissions"],
    queryFn: () => api.permissions(token),
  });

  const roles = rolesQuery.data ?? [];
  useEffect(() => {
    if (roles.length && (!selectedId || !roles.some((r) => r.id === selectedId)))
      setSelectedId(roles[0].id);
  }, [roles, selectedId]);

  const detailQuery = useQuery({
    queryKey: ["admin-role", selectedId],
    queryFn: () => api.adminRole(token, selectedId as string),
    enabled: Boolean(selectedId),
  });

  function refresh(id?: string | null) {
    void queryClient.invalidateQueries({ queryKey: ["admin-roles"] });
    if (id) void queryClient.invalidateQueries({ queryKey: ["admin-role", id] });
  }

  return (
    <div className="adm-body">
      <section className="adm-list-panel">
        <div className="adm-list-head">
          <strong>{roles.length} cargo(s)</strong>
          {canManage && (
            <button className="cust-primary adm-sm" onClick={() => setCreating(true)}>
              <Plus size={15} />
              Novo
            </button>
          )}
        </div>
        <div className="adm-list">
          {roles.map((role) => (
            <button
              key={role.id}
              className={selectedId === role.id ? "adm-role-row is-active" : "adm-role-row"}
              onClick={() => setSelectedId(role.id)}
            >
              <div className="adm-role-row-main">
                <strong>
                  {role.name}
                  {role.protected && <Lock size={12} />}
                </strong>
                <small>{role.description || "Sem descrição"}</small>
              </div>
              <div className="adm-role-row-meta">
                <span>{role.usersCount} usuário(s)</span>
                <span>{role.permissionsCount} permissões</span>
              </div>
            </button>
          ))}
        </div>
      </section>

      <section className="adm-detail-panel">
        {detailQuery.data && permsQuery.data ? (
          <RoleMatrix
            token={token}
            role={detailQuery.data}
            permissions={permsQuery.data}
            canManage={canManage}
            onChanged={() => refresh(detailQuery.data!.id)}
            onNotify={onNotify}
          />
        ) : (
          <div className="cust-empty">
            <Shield size={26} />
            <strong>Selecione um cargo</strong>
            <span>Veja e edite as permissões do cargo.</span>
          </div>
        )}
      </section>

      {creating && (
        <RoleForm
          token={token}
          onClose={() => setCreating(false)}
          onSaved={(r) => {
            setCreating(false);
            refresh(r.id);
            setSelectedId(r.id);
            onNotify("Cargo criado.");
          }}
        />
      )}
    </div>
  );
}

function RoleMatrix({
  token,
  role,
  permissions,
  canManage,
  onChanged,
  onNotify,
}: {
  token: string;
  role: AdminRoleDetail;
  permissions: PermissionDef[];
  canManage: boolean;
  onChanged: () => void;
  onNotify: (m: string) => void;
}) {
  const [selected, setSelected] = useState<Set<string>>(new Set(role.permissionIds));
  useEffect(() => setSelected(new Set(role.permissionIds)), [role.id, role.permissionIds]);

  const groups = useMemo(() => groupPermissionsByModule(permissions), [permissions]);
  const dirty = useMemo(() => {
    const current = new Set(role.permissionIds);
    return current.size !== selected.size || [...selected].some((id) => !current.has(id));
  }, [selected, role.permissionIds]);

  const editable = canManage && !role.protected;

  const save = useMutation({
    mutationFn: () => api.setRolePermissions(token, role.id, [...selected]),
    onSuccess: () => {
      onChanged();
      onNotify("Permissões atualizadas.");
    },
    onError: (e) => onNotify(errorMessage(e)),
  });

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <>
      <div className="adm-matrix-head">
        <div>
          <h2>
            {role.name}
            {role.protected && (
              <span className="rsv-pill tone-muted">
                <Lock size={11} /> Protegido
              </span>
            )}
          </h2>
          <p>{role.description || "Marque as permissões deste cargo."}</p>
        </div>
        {editable && dirty && (
          <button className="cust-primary" disabled={save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? "Salvando…" : "Salvar permissões"}
          </button>
        )}
      </div>

      {role.protected && (
        <div className="cust-form-error" style={{ background: "var(--ros-color-ivory-200)", color: "var(--ros-text-muted)", borderColor: "var(--ros-border)" }}>
          O cargo de administrador é protegido e sempre tem acesso total.
        </div>
      )}

      <div className="adm-matrix">
        {groups.map((group) => (
          <div key={group.label} className="adm-matrix-group">
            <div className="adm-matrix-group-head">{group.label}</div>
            <div className="adm-matrix-perms">
              {group.permissions.map((perm) => {
                const sensitive = sensitivePermissions.has(perm.key);
                return (
                  <label
                    key={perm.id}
                    className={sensitive ? "adm-perm is-sensitive" : "adm-perm"}
                    title={perm.description ?? perm.key}
                  >
                    <input
                      type="checkbox"
                      disabled={!editable}
                      checked={role.protected || selected.has(perm.id)}
                      onChange={() => toggle(perm.id)}
                    />
                    <span className="adm-perm-name">{perm.name}</span>
                    {sensitive && (
                      <span className="adm-sensitive" title="Ação financeira ou administrativa sensível">
                        <ShieldAlert size={12} />
                      </span>
                    )}
                  </label>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

function RoleForm({
  token,
  onClose,
  onSaved,
}: {
  token: string;
  onClose: () => void;
  onSaved: (r: AdminRoleDetail) => void;
}) {
  const formId = useId();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: () =>
      api.createRole(token, { name: name.trim(), description: description.trim() || undefined }),
    onSuccess: onSaved,
    onError: (e) => setError(errorMessage(e)),
  });

  return (
    <Modal
      title="Novo cargo"
      subtitle="Crie o cargo e configure as permissões na matriz"
      size="md"
      onClose={onClose}
      className="cust-modal cust-modal-v2"
      bodyClassName="cust-modal-ds-body"
      footerClassName="cust-modal-ds-foot"
      footer={
        <>
          <button type="button" className="cust-ghost" onClick={onClose}>
            Cancelar
          </button>
          <button
            type="submit"
            form={formId}
            className="cust-primary"
            disabled={save.isPending}
          >
            {save.isPending ? "Criando…" : "Criar cargo"}
          </button>
        </>
      }
    >
      <form
        id={formId}
        className="cust-modal-form"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate();
        }}
      >
          <label>
            Nome do cargo*
            <input autoFocus value={name} onChange={(e) => setName(e.target.value)} required />
          </label>
          <label>
            Descrição
            <input value={description} onChange={(e) => setDescription(e.target.value)} />
          </label>
          <p className="cust-muted" style={{ textAlign: "left", padding: 0 }}>
            Depois de criar, marque as permissões na matriz.
          </p>
        {error && <div className="cust-form-error" role="alert">{error}</div>}
      </form>
    </Modal>
  );
}

function formatDateTime(value: string) {
  return fmtDateTime(value);
}

function errorMessage(error: unknown) {
  if (error instanceof ApiError) {
    const payload = error.payload as { message?: string } | undefined;
    return payload?.message ?? error.message;
  }
  return error instanceof Error ? error.message : "Erro inesperado.";
}
import "../../customers.css";
