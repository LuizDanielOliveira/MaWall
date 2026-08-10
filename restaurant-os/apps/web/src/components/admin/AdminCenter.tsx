import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { formatDateTime as fmtDateTime } from "../../ui/formatters";
import {
  Ban,
  KeyRound,
  Lock,
  LogOut,
  Plus,
  Shield,
  ShieldAlert,
  ToggleRight,
  UserPlus,
  Users,
  ShoppingBag,
} from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import i18n from "../../i18n";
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
import { FeatureFlagsPanel } from "./FeatureFlagsPanel";
import { Modal } from "../../ui/components";

type Props = {
  token: string | null;
  canViewUsers: boolean;
  canManageUsers: boolean;
  canViewRoles: boolean;
  canManageRoles: boolean;
  /** `tenant.manage`: ligar e desligar recurso da conta inteira. */
  canManageTenant: boolean;
};

type Tab = "users" | "roles" | "flags";

export function AdminCenter({
  token,
  canViewUsers,
  canManageUsers,
  canViewRoles,
  canManageRoles,
  canManageTenant,
}: Props) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<Tab>(
    canViewUsers ? "users" : canViewRoles ? "roles" : "flags",
  );
  const [banner, setBanner] = useState<string | null>(null);

  function notify(message: string) {
    setBanner(message);
    window.setTimeout(() => setBanner(null), 4000);
  }

  if (!canViewUsers && !canViewRoles && !canManageTenant) {
    return (
      <div className="cc-empty-card">
        <Lock size={26} />
        <strong>{t("common.accessRestricted")}</strong>
        <span>{t("admin.restrictedBody")}</span>
      </div>
    );
  }

  return (
    <div className="adm-page">
      <header className="adm-head">
        <div>
          <span className="cc-kicker">
            <Shield size={13} />
            {t("admin.kicker")}
          </span>
          <h2>{t("admin.title")}</h2>
          <p>{t("admin.subtitle")}</p>
        </div>
      </header>

      <div className="rsv-tabs">
        {canViewUsers && (
          <button
            className={tab === "users" ? "is-active" : ""}
            onClick={() => setTab("users")}
          >
            <Users size={15} />
            {t("admin.tabs.users")}
          </button>
        )}
        {canViewRoles && (
          <button
            className={tab === "roles" ? "is-active" : ""}
            onClick={() => setTab("roles")}
          >
            <Shield size={15} />
            {t("admin.tabs.roles")}
          </button>
        )}
        {/*
          Recursos fica atras de `tenant.manage`, a mesma permissao que o
          backend exige no PATCH. Mostrar a aba para quem levaria 403 ao clicar
          seria pior do que esconde-la: o dono aprenderia que o botao mente.
        */}
        {canManageTenant && (
          <button
            className={tab === "flags" ? "is-active" : ""}
            onClick={() => setTab("flags")}
          >
            <ToggleRight size={15} />
            {t("admin.tabs.flags")}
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
      ) : tab === "flags" ? (
        <FeatureFlagsPanel
          token={token as string}
          canManage={canManageTenant}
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
  const { t } = useTranslation();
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
          <strong>{t("admin.users.count", { count: users.length })}</strong>
          {canManage && (
            <button className="cust-primary adm-sm" onClick={() => setCreating(true)}>
              <UserPlus size={15} />
              {t("admin.common.new")}
            </button>
          )}
        </div>
        <div className="adm-list">
          {usersQuery.isLoading ? (
            <div className="cust-muted">{t("common.loading")}</div>
          ) : users.length === 0 ? (
            <div className="cust-muted">{t("admin.users.empty")}</div>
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
            <strong>{t("admin.users.selectTitle")}</strong>
            <span>{t("admin.users.selectBody")}</span>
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
            onNotify(t("admin.users.created"));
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
  const { t } = useTranslation();
  const tone =
    status === "ACTIVE" ? "success" : status === "BLOCKED" ? "danger" : "muted";
  const label =
    status === "ACTIVE"
      ? t("admin.status.active")
      : status === "BLOCKED"
        ? t("admin.status.blocked")
        : t("admin.status.inactive");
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
  const { t } = useTranslation();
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
              <span>{t("admin.users.lastLogin", { date: formatDateTime(user.lastLoginAt) })}</span>
            )}
          </div>
        </div>
        {canManage && (
          <div className="adm-detail-actions">
            <button className="cust-ghost" onClick={() => setPwOpen((v) => !v)}>
              <KeyRound size={14} /> {t("admin.users.password")}
            </button>
            {/* O GESTO DO MEIO entre nao fazer nada e tirar a pessoa do
                sistema. Desativar ja derrubava as sessoes, mas desativar tira
                a pessoa do ar; o caso comum e outro — o celular sumiu, a conta
                ficou aberta no computador do salao, alguem emprestou o login.
                Corta agora e a pessoa volta com a mesma senha. */}
            <button
              className="cust-ghost"
              onClick={() =>
                action.mutate(() => api.revokeUserSessions(token, user.id))
              }
            >
              <LogOut size={14} /> {t("admin.users.revokeSessions")}
            </button>
            {/* Visao de rua: recorte de TELA, nao de autoridade. Fica junto de
                Ativar/Desativar porque e a mesma natureza de decisao (muda o
                que a pessoa encontra ao entrar), e usa o mesmo PATCH protegido
                por user.manage + segundo fator. Nao mexe em cargo nem em
                permissao: desligar devolve o produto inteiro na hora. */}
            <button
              className={user.operationalView === "STREET" ? "adm-danger" : "cust-ghost"}
              onClick={() =>
                action.mutate(() =>
                  api.updateUser(token, user.id, {
                    operationalView:
                      user.operationalView === "STREET" ? "FULL" : "STREET",
                  }),
                )
              }
            >
              <ShoppingBag size={14} />{" "}
              {user.operationalView === "STREET"
                ? t("admin.users.streetViewOff")
                : t("admin.users.streetViewOn")}
            </button>
            <button
              className={user.status === "ACTIVE" ? "adm-danger" : "cust-ghost"}
              onClick={() =>
                action.mutate(() =>
                  api.setUserActive(token, user.id, user.status !== "ACTIVE"),
                )
              }
            >
              {user.status === "ACTIVE" ? t("admin.users.deactivate") : t("admin.users.activate")}
            </button>
            {/* BLOQUEAR so aparece para quem ainda nao esta bloqueado — para
                voltar, o botao acima ja e "Ativar". O estado BLOCKED existia no
                banco e a pilula ja era desenhada aqui, mas nenhuma rota o
                escrevia: a tela sabia mostrar um estado que o sistema nao sabia
                atingir. */}
            {user.status !== "BLOCKED" && (
              <button
                className="adm-danger"
                onClick={() =>
                  action.mutate(() => api.blockUser(token, user.id))
                }
                title={t("admin.users.blockHint")}
              >
                <Ban size={14} /> {t("admin.users.block")}
              </button>
            )}
          </div>
        )}
      </div>

      {pwOpen && canManage && (
        <div className="adm-pw-row">
          <input
            type="password"
            value={pw}
            onChange={(e) => setPw(e.target.value)}
            placeholder={t("admin.users.newPasswordPlaceholder")}
          />
          <button
            className="cust-primary adm-sm"
            disabled={pw.length < 8}
            onClick={() =>
              action.mutate(async () => {
                await api.resetUserPassword(token, user.id, pw);
                setPw("");
                setPwOpen(false);
                onNotify(t("admin.users.passwordSaved"));
              })
            }
          >
            {t("admin.users.savePassword")}
          </button>
        </div>
      )}

      <div className="cust-section">
        <span className="cc-kicker">
          <Shield size={13} />
          {t("admin.users.rolesKicker")}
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
                onNotify(t("admin.users.rolesSaved"));
              })
            }
          >
            {t("admin.users.saveRoles")}
          </button>
        )}
      </div>

      <div className="cust-section">
        <span className="cc-kicker">{t("admin.users.effectivePermissions", { count: user.permissions.length })}</span>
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
  const { t } = useTranslation();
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
      title={t("admin.userForm.title")}
      subtitle={t("admin.userForm.subtitle")}
      size="md"
      onClose={onClose}
      className="cust-modal cust-modal-v2"
      bodyClassName="cust-modal-ds-body"
      footerClassName="cust-modal-ds-foot"
      footer={
        <>
          <button type="button" className="cust-ghost" onClick={onClose}>
            {t("admin.common.cancel")}
          </button>
          <button
            type="submit"
            form={formId}
            className="cust-primary"
            disabled={save.isPending}
          >
            {save.isPending ? t("admin.userForm.creating") : t("admin.userForm.create")}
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
            setError(t("admin.userForm.selectRole"));
            return;
          }
          save.mutate();
        }}
      >
          <label>
            {t("admin.userForm.name")}
            <input autoFocus value={name} onChange={(e) => setName(e.target.value)} required />
          </label>
          <label>
            {t("admin.userForm.email")}
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </label>
          <label>
            {t("admin.userForm.initialPassword")}
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              minLength={8}
              required
            />
          </label>
          <div className="adm-modal-section">
            <span>{t("admin.userForm.roles")}</span>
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
  const { t } = useTranslation();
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
          <strong>{t("admin.roles.count", { count: roles.length })}</strong>
          {canManage && (
            <button className="cust-primary adm-sm" onClick={() => setCreating(true)}>
              <Plus size={15} />
              {t("admin.common.new")}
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
                <small>{role.description || t("admin.roles.noDescription")}</small>
              </div>
              <div className="adm-role-row-meta">
                <span>{t("admin.roles.usersCount", { count: role.usersCount })}</span>
                <span>{t("admin.roles.permissionsCount", { count: role.permissionsCount })}</span>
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
            <strong>{t("admin.roles.selectTitle")}</strong>
            <span>{t("admin.roles.selectBody")}</span>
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
            onNotify(t("admin.roles.created"));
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
  const { t } = useTranslation();
  const [selected, setSelected] = useState<Set<string>>(new Set(role.permissionIds));
  useEffect(() => setSelected(new Set(role.permissionIds)), [role.id, role.permissionIds]);

  const groups = useMemo(() => groupPermissionsByModule(t, permissions), [t, permissions]);
  const dirty = useMemo(() => {
    const current = new Set(role.permissionIds);
    return current.size !== selected.size || [...selected].some((id) => !current.has(id));
  }, [selected, role.permissionIds]);

  const editable = canManage && !role.protected;

  /**
   * SEGREGACAO DE FUNCAO NO CAIXA (P0-06). Conta nova ja nasce com o cargo
   * Caixa sem `cash_register.adjust`; conta que JA EXISTIA manteve a chave por
   * compatibilidade — ninguem podia perder poder no meio do turno. Para essas, a
   * unica saida e alguem PERCEBER, e este aviso e o empurrao: aparece enquanto
   * as duas chaves estiverem marcadas juntas e some no instante em que o ajuste
   * e desmarcado, que e exatamente a acao recomendada.
   *
   * Cargo protegido (administrador) fica de fora: tem tudo por definicao, e o
   * aviso seria ruido permanente.
   */
  const cashSegregationWarning = useMemo(() => {
    if (role.protected) return false;
    const marcadas = new Set(
      permissions.filter((perm) => selected.has(perm.id)).map((perm) => perm.key),
    );
    return marcadas.has("cash_register.manage") && marcadas.has("cash_register.adjust");
  }, [permissions, selected, role.protected]);

  const save = useMutation({
    mutationFn: () => api.setRolePermissions(token, role.id, [...selected]),
    onSuccess: () => {
      onChanged();
      onNotify(t("admin.roles.savePermissionsDone"));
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
                <Lock size={11} /> {t("admin.roles.protected")}
              </span>
            )}
          </h2>
          <p>{role.description || t("admin.roles.markPermissions")}</p>
        </div>
        {editable && dirty && (
          <button className="cust-primary" disabled={save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? t("admin.roles.saving") : t("admin.roles.savePermissions")}
          </button>
        )}
      </div>

      {role.protected && (
        <div className="cust-form-error" style={{ background: "var(--ros-color-ivory-200)", color: "var(--ros-text-muted)", borderColor: "var(--ros-border)" }}>
          {t("admin.roles.protectedNote")}
        </div>
      )}

      {cashSegregationWarning && (
        <div className="cust-form-error" role="note" style={{ display: "flex", gap: 10, alignItems: "flex-start", textAlign: "left" }}>
          <ShieldAlert size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          <span>
            <strong>{t("admin.roles.cashSegregationTitle")}</strong>
            <br />
            {t("admin.roles.cashSegregationBody")}
          </span>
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
                      <span className="adm-sensitive" title={t("admin.roles.sensitiveTitle")}>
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
  const { t } = useTranslation();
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
      title={t("admin.roleForm.title")}
      subtitle={t("admin.roleForm.subtitle")}
      size="md"
      onClose={onClose}
      className="cust-modal cust-modal-v2"
      bodyClassName="cust-modal-ds-body"
      footerClassName="cust-modal-ds-foot"
      footer={
        <>
          <button type="button" className="cust-ghost" onClick={onClose}>
            {t("admin.common.cancel")}
          </button>
          <button
            type="submit"
            form={formId}
            className="cust-primary"
            disabled={save.isPending}
          >
            {save.isPending ? t("admin.roleForm.creating") : t("admin.roleForm.create")}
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
            {t("admin.roleForm.name")}
            <input autoFocus value={name} onChange={(e) => setName(e.target.value)} required />
          </label>
          <label>
            {t("admin.roleForm.description")}
            <input value={description} onChange={(e) => setDescription(e.target.value)} />
          </label>
          <p className="cust-muted" style={{ textAlign: "left", padding: 0 }}>
            {t("admin.roleForm.afterCreate")}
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
  return error instanceof Error ? error.message : i18n.t("admin.errors.unexpected");
}
import "../../customers.css";
