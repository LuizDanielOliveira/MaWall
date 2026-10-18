import { DialogPresence } from "../../ui/dialog-presence";
import { i18nTranslate, operatorErrorMessage } from "../../lib/operator-error";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { formatDateTime as fmtDateTime } from "../../ui/formatters";
import {
  AlertTriangle,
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
  Search,
} from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import i18n from "../../i18n";
import { useAuth } from "../../auth/use-auth";
import {
  api,
  type AdminRole,
  type AdminRoleDetail,
  type AdminUser,
  type AdminUserDetail,
  type PermissionDef,
} from "../../lib/api";
import {
  groupPermissionsByModule,
  moduleLabel,
  sensitivePermissions,
} from "./admin.utils";
import { FeatureFlagsPanel } from "./FeatureFlagsPanel";
import { UserPrivacyActions } from "../privacy/PersonalDataActions";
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
          canViewRoles={canViewRoles}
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

/* ------------------------------------------------- Estados honestos comuns */

/**
 * LEITURA QUE FALHOU NAO E LISTA VAZIA.
 *
 * Os quatro paineis desta tela tinham o mesmo buraco: erro de rede, 403 ou
 * corpo vazio caiam no ramo de vazio e viravam uma AFIRMACAO categorica
 * ("Nenhum usuario cadastrado", "0 cargos") sobre um dado que ninguem leu.
 * Numa conta nova a mentira e ainda mais convincente e ainda mais falsa: todo
 * tenant nasce com o dono e com os cargos clonados do molde.
 *
 * Um bloco so, com `role="alert"`, o motivo que o `ApiError` ja traz traduzido
 * e o botao que refaz a leitura — porque estado de erro sem saida continua
 * sendo beco, so que com texto.
 */
function LoadFailure({
  title,
  detail,
  onRetry,
  retrying,
}: {
  title: string;
  detail: string;
  onRetry: () => void;
  retrying: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className="adm-state is-error" role="alert">
      <strong>
        <AlertTriangle size={15} aria-hidden="true" />
        {title}
      </strong>
      <span>{detail}</span>
      <button
        type="button"
        className="cust-ghost adm-sm"
        onClick={onRetry}
        disabled={retrying}
      >
        {retrying ? t("common.loading") : t("common.retry")}
      </button>
    </div>
  );
}

/**
 * Vazio que a regra do sistema torna IMPOSSIVEL.
 *
 * Um tenant sempre tem o dono e sempre tem cargos (o provisionamento aborta
 * sem conta-modelo com cargos). Entao lista vazia com fetch OK nao e "nada
 * cadastrado": e uma leitura que nao bate com o sistema, e a tela precisa
 * dizer isso em vez de inventar um fato sobre a conta.
 */
function UnexpectedEmpty({
  detail,
  onRetry,
  retrying,
}: {
  detail: string;
  onRetry: () => void;
  retrying: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className="adm-state" role="status">
      <span>{detail}</span>
      <button
        type="button"
        className="cust-ghost adm-sm"
        onClick={onRetry}
        disabled={retrying}
      >
        {retrying ? t("common.loading") : t("common.retry")}
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ Users */

function UsersPanel({
  token,
  canManage,
  canViewRoles,
  onNotify,
}: {
  token: string;
  canManage: boolean;
  canViewRoles: boolean;
  onNotify: (m: string) => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");

  const usersQuery = useQuery({
    queryKey: ["admin-users"],
    queryFn: () => api.adminUsers(token),
  });
  // O manifesto abre esta aba com `user.view`, mas o catalogo de cargos exige
  // `role.view` no servidor. Sem `enabled`, o cargo customizado "gerente de
  // pessoas" dispara um GET que ja se sabe reprovado e o 403 volta como lista
  // vazia — a pessoa aparece "sem cargo nenhum".
  const rolesQuery = useQuery({
    queryKey: ["admin-roles"],
    queryFn: () => api.adminRoles(token),
    enabled: canViewRoles,
  });
  // Regra da casa: `?? []` e so para sucesso-com-lista-vazia. Enquanto o
  // catalogo estiver indisponivel (sem permissao OU falha de leitura), nenhum
  // consumidor pode receber uma lista vazia como se fosse a verdade do tenant.
  const rolesUnavailable = !canViewRoles || rolesQuery.isError;

  const users = usersQuery.data ?? [];
  const needle = search.trim().toLocaleLowerCase();
  const visibleUsers = users.filter((person) =>
    (statusFilter === "all" || person.status === statusFilter) &&
    (!needle || [person.name, person.email, ...person.roles.map((role) => role.name)]
      .some((value) => value.toLocaleLowerCase().includes(needle))),
  );
  const activeUsers = users.filter((person) => person.status === "ACTIVE").length;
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

  const canCreate = canManage && !rolesUnavailable;
  // O motivo importa: "recarregue os cargos" nao ajuda quem simplesmente nao
  // tem `role.view`, e mandar tentar de novo seria uma instrucao que nunca
  // funciona.
  const createBlockReason = canViewRoles
    ? t("admin.users.createNeedsRoles")
    : t("admin.users.createNeedsRoleView");

  return (
    <div className="adm-workspace">
      {usersQuery.isSuccess && users.length > 0 && (
        <section className="adm-directory-overview" aria-label={t("settings.businessWorkspace.team.directory")}>
          <div className="adm-directory-intro">
            <Users size={24} aria-hidden="true" />
            <div><h3>{t("settings.businessWorkspace.team.directory")}</h3><p>{t("settings.businessWorkspace.team.directoryHint")}</p></div>
          </div>
          <dl className="adm-directory-metrics">
            <div><dt>{t("settings.businessWorkspace.team.people")}</dt><dd>{users.length}</dd></div>
            <div><dt>{t("settings.businessWorkspace.team.activeCount")}</dt><dd>{activeUsers}</dd></div>
            <div><dt>{t("settings.businessWorkspace.team.otherCount")}</dt><dd>{users.length - activeUsers}</dd></div>
          </dl>
        </section>
      )}
    <div className="adm-body">
      <section className="adm-list-panel">
        <div className="adm-list-head">
          <strong>
            {usersQuery.isSuccess
              ? t("admin.users.count", { count: users.length })
              : t("admin.users.countUnknown")}
          </strong>
          {canManage && (
            <button
              className="cust-primary adm-sm"
              onClick={() => setCreating(true)}
              disabled={!canCreate}
              title={canCreate ? undefined : createBlockReason}
            >
              <UserPlus size={15} />
              {t("admin.common.new")}
            </button>
          )}
        </div>
        <div className="adm-directory-filters">
          <label className="adm-directory-search"><Search size={16} aria-hidden="true" /><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} aria-label={t("settings.businessWorkspace.team.search")} placeholder={t("settings.businessWorkspace.team.search")} /></label>
          <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} aria-label={t("settings.businessWorkspace.team.filter")}>
            <option value="all">{t("settings.businessWorkspace.team.all")}</option>
            <option value="ACTIVE">{t("settings.businessWorkspace.team.active")}</option>
            <option value="INACTIVE">{t("settings.businessWorkspace.team.inactive")}</option>
            <option value="BLOCKED">{t("settings.businessWorkspace.team.blocked")}</option>
          </select>
        </div>
        {canManage && rolesUnavailable && (
          <p className="adm-state" role="status">
            {createBlockReason}
          </p>
        )}
        <div className="adm-list">
          {/* Ordem obrigatoria: `isError` ANTES de `isPending`. Depois do
              `retry` estourar, react-query v5 devolve `isLoading` false com
              `isError` true — testar carregando primeiro devolveria o erro
              para o ramo de vazio, que e exatamente o defeito original. */}
          {usersQuery.isError ? (
            <LoadFailure
              title={t("admin.users.loadError")}
              detail={errorMessage(usersQuery.error)}
              onRetry={() => void usersQuery.refetch()}
              retrying={usersQuery.isFetching}
            />
          ) : usersQuery.isPending ? (
            <div className="cust-muted">{t("common.loading")}</div>
          ) : users.length === 0 ? (
            <UnexpectedEmpty
              detail={t("admin.users.unexpectedEmpty")}
              onRetry={() => void usersQuery.refetch()}
              retrying={usersQuery.isFetching}
            />
          ) : (
            visibleUsers.length === 0 ? <div className="adm-state" role="status"><span>{t("settings.businessWorkspace.team.noResults")}</span><button type="button" className="cust-ghost adm-sm" onClick={() => {setSearch(""); setStatusFilter("all");}}>{t("settings.businessWorkspace.team.clear")}</button></div> : visibleUsers.map((user) => (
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
        {/* Quatro estados, nao dois. "Selecione um usuario" so vale quando
            ninguem esta selecionado; com a linha marcada como ativa, essa
            frase era a tela se contradizendo. */}
        {detailQuery.data ? (
          <UserDetail
            token={token}
            user={detailQuery.data}
            roles={rolesQuery.data ?? []}
            rolesUnavailable={rolesUnavailable}
            rolesLoading={rolesQuery.isPending && canViewRoles}
            canViewRoles={canViewRoles}
            canManage={canManage}
            onChanged={() => refresh(detailQuery.data!.id)}
            onNotify={onNotify}
          />
        ) : detailQuery.isError ? (
          <LoadFailure
            title={t("admin.users.detailLoadError")}
            detail={errorMessage(detailQuery.error)}
            onRetry={() => void detailQuery.refetch()}
            retrying={detailQuery.isFetching}
          />
        ) : selectedId ? (
          <div className="cust-muted">{t("common.loading")}</div>
        ) : (
          <div className="cust-empty">
            <Users size={26} />
            <strong>{t("admin.users.selectTitle")}</strong>
            <span>{t("admin.users.selectBody")}</span>
          </div>
        )}
      </section>

      <DialogPresence>{creating && (
        <UserForm
          token={token}
          roles={rolesQuery.data ?? []}
          rolesUnavailable={rolesUnavailable}
          blockReason={createBlockReason}
          onClose={() => setCreating(false)}
          onSaved={(u) => {
            setCreating(false);
            refresh(u.id);
            setSelectedId(u.id);
            onNotify(t("admin.users.created"));
          }}
        />
      )}</DialogPresence>
    </div>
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
    <button type="button" aria-pressed={active} className={active ? "cust-row is-active" : "cust-row"} onClick={onClick}>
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
  rolesUnavailable,
  rolesLoading,
  canViewRoles,
  canManage,
  onChanged,
  onNotify,
}: {
  token: string;
  user: AdminUserDetail;
  roles: AdminRole[];
  rolesUnavailable: boolean;
  rolesLoading: boolean;
  canViewRoles: boolean;
  canManage: boolean;
  onChanged: () => void;
  onNotify: (m: string) => void;
}) {
  const { t } = useTranslation();
  const { user: me, logout } = useAuth();
  const [roleIds, setRoleIds] = useState<string[]>(user.roles.map((r) => r.id));
  const [pwOpen, setPwOpen] = useState(false);
  const [pw, setPw] = useState("");
  const [confirmSelfRevoke, setConfirmSelfRevoke] = useState(false);

  /**
   * A REGRA DA IDENTIDADE, DITA ANTES DO GESTO.
   *
   * Numa conta nova o unico usuario e o dono, e o efeito de auto-selecao
   * seleciona ele mesmo. `assertCanAssignRoles` recusa a troca do proprio
   * cargo com 403 — regra certa, que a tela nao contava: os checkboxes
   * abriam, o botao aparecia, e o dono so descobria depois de gastar a acao.
   */
  const isSelf = me?.id === user.id;

  useEffect(() => {
    setRoleIds(user.roles.map((r) => r.id));
    setPwOpen(false);
    setPw("");
    setConfirmSelfRevoke(false);
  }, [user.id, user.roles]);

  const dirtyRoles = useMemo(() => {
    const current = new Set(user.roles.map((r) => r.id));
    return (
      roleIds.length !== current.size || roleIds.some((id) => !current.has(id))
    );
  }, [roleIds, user.roles]);

  // PISO DE CARGO, dito na tela antes do submit. O servidor ja recusa salvar
  // um usuario sem nenhum cargo (`UsersService.setRoles`), e o gesto de
  // "remover" que a tela oferece e justamente desmarcar tudo. Some com o
  // botao sem explicar seria trocar o 400 por um dead-end mudo.
  const rolesEmptied = dirtyRoles && roleIds.length === 0;
  const canEditRoles = canManage && !isSelf && !rolesUnavailable;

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
          <details className="adm-person-actions">
            <summary>{t("settings.businessWorkspace.team.actions")}</summary>
            <p>{t("settings.businessWorkspace.team.actionHint")}</p>
          <div className="adm-detail-actions">
            <button className="cust-ghost" onClick={() => setPwOpen((v) => !v)}>
              <KeyRound size={14} /> {t("admin.users.password")}
            </button>
            {/* O GESTO DO MEIO entre nao fazer nada e tirar a pessoa do
                sistema. Desativar ja derrubava as sessoes, mas desativar tira
                a pessoa do ar; o caso comum e outro — o celular sumiu, a conta
                ficou aberta no computador do salao, alguem emprestou o login.
                Corta agora e a pessoa volta com a mesma senha.

                SOBRE SI MESMO o gesto continua legitimo (a conta do dono
                tambem fica aberta no computador do salao) — mas o servidor
                apaga TODOS os refresh tokens e incrementa o authVersion, entao
                ele derruba tambem a sessao de onde o clique partiu. Rotular de
                "minhas outras sessoes" seria promessa quebrada; o que falta e
                dizer a consequencia ANTES e fechar o loop DEPOIS, com logout
                explicito em vez de um 401 misterioso no proximo refetch. */}
            {isSelf ? (
              <button
                className="adm-danger"
                onClick={() => setConfirmSelfRevoke(true)}
                disabled={confirmSelfRevoke}
              >
                <LogOut size={14} /> {t("admin.users.revokeSessionsSelf")}
              </button>
            ) : (
              <button
                className="cust-ghost"
                onClick={() =>
                  action.mutate(() => api.revokeUserSessions(token, user.id))
                }
              >
                <LogOut size={14} /> {t("admin.users.revokeSessions")}
              </button>
            )}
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
                disabled={isSelf}
                title={isSelf ? t("admin.users.blockSelf") : t("admin.users.blockHint")}
              >
                <Ban size={14} /> {t("admin.users.block")}
              </button>
            )}
            {/* DIREITO DO TITULAR sobre esta pessoa (LGPD art. 18, II, V e VI).
                Fica atras de `user.manage` e nao de `user.view` porque as duas
                rotas exigem manage no servidor: `view` opera a lista na tela, a
                exportacao produz um documento que sai do sistema. */}
            <UserPrivacyActions
              token={token}
              userId={user.id}
              userName={user.name}
              isSelf={isSelf}
              onAnonymized={onChanged}
            />
          </div>
          </details>
        )}
      </div>

      {/* A CONSEQUENCIA ANTES DO CLIQUE, nao depois do 401. */}
      {confirmSelfRevoke && canManage && (
        <div className="adm-state is-error" role="alert">
          <strong>
            <AlertTriangle size={15} aria-hidden="true" />
            {t("admin.users.revokeSessionsSelfConfirmTitle")}
          </strong>
          <span>{t("admin.users.revokeSessionsSelfConfirmBody")}</span>
          <div className="adm-state-actions">
            <button
              className="adm-danger adm-sm"
              disabled={action.isPending}
              onClick={() =>
                action.mutate(async () => {
                  await api.revokeUserSessions(token, user.id);
                  // Fecha o loop: o servidor acabou de apagar o refresh token
                  // desta sessao. Sem isto o proximo refetch bate num 401 e o
                  // dono ve uma "sessao expirada" sem relacao com o que fez.
                  logout();
                })
              }
            >
              {action.isPending
                ? t("common.loading")
                : t("admin.users.revokeSessionsSelfConfirmYes")}
            </button>
            <button
              className="cust-ghost adm-sm"
              disabled={action.isPending}
              onClick={() => setConfirmSelfRevoke(false)}
            >
              {t("admin.common.cancel")}
            </button>
          </div>
        </div>
      )}

      {isSelf && canManage && (
        <p className="adm-state" role="note">
          {t("admin.users.selfNotice")}
        </p>
      )}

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
        {/* QUATRO ESTADOS, e nenhum deles pode ser desenhado como "sem cargo".
            Sem o catalogo (falta `role.view` ou a leitura falhou) a matriz de
            caixinhas vazia afirmava que a pessoa nao tem cargo nenhum; o que a
            rota /users/:id sempre devolve — os cargos ATUAIS dela — vira chip
            somente-leitura, com o motivo de a edicao estar fora. */}
        {rolesUnavailable ? (
          <>
            <p className="adm-state" role="status">
              {canViewRoles
                ? t("admin.users.rolesLoadError")
                : t("admin.users.rolesNeedRoleView")}
            </p>
            <div className="adm-perm-chips">
              {user.roles.length === 0 ? (
                <span className="cust-muted">{t("admin.users.noRoles")}</span>
              ) : (
                user.roles.map((role) => <code key={role.id}>{role.name}</code>)
              )}
            </div>
          </>
        ) : rolesLoading ? (
          <div className="cust-muted">{t("common.loading")}</div>
        ) : roles.length === 0 ? (
          <p className="adm-state" role="status">
            {t("admin.roles.unexpectedEmpty")}
          </p>
        ) : (
          <div className="adm-role-checks">
            {roles.map((role) => (
              <label key={role.id} className="adm-check">
                <input
                  type="checkbox"
                  disabled={!canEditRoles}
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
        )}
        {canManage && isSelf && !rolesUnavailable && (
          <p className="adm-state" role="note">
            {t("admin.users.selfRoleLocked")}
          </p>
        )}
        {canEditRoles && rolesEmptied && (
          <p className="adm-state is-error" role="alert">
            {t("admin.users.rolesFloor")}
          </p>
        )}
        {canEditRoles && dirtyRoles && !rolesEmptied && (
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
        <p className="adm-effective-hint">{t("settings.businessWorkspace.team.permissionsHint")}</p>
        <div className="adm-effective-groups">
          {Object.entries(user.permissions.reduce<Record<string, string[]>>((groups, permission) => {
            const area = permission.split(".")[0];
            (groups[area] ??= []).push(permission);
            return groups;
          }, {})).map(([area, permissions]) => <details key={area} className="adm-effective-group"><summary><span>{moduleLabel(t, area)}</span><small>{t("settings.businessWorkspace.team.permissionCount", {count: permissions.length})}</small></summary><div className="adm-perm-chips">{permissions.map((permission) => <code key={permission}>{permission}</code>)}</div></details>)}
        </div>
      </div>
    </>
  );
}

function UserForm({
  token,
  roles,
  rolesUnavailable,
  blockReason,
  onClose,
  onSaved,
}: {
  token: string;
  roles: AdminRole[];
  rolesUnavailable: boolean;
  blockReason: string;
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

  // Criar exige ao menos um cargo (`@ArrayNotEmpty` em CreateUserDto). Sem o
  // catalogo, a exigencia e impossivel de satisfazer: o modal abriria com zero
  // caixinhas e o submit bateria para sempre em "Selecione ao menos um cargo".
  // Bloqueio explicito, com motivo, em vez de um botao que nunca funciona.
  const blocked = rolesUnavailable || roles.length === 0;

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
            disabled={save.isPending || blocked}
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
          if (blocked) {
            setError(blockReason);
            return;
          }
          if (roleIds.length === 0) {
            setError(t("admin.userForm.selectRole"));
            return;
          }
          save.mutate();
        }}
      >
          {blocked && (
            <div className="adm-state is-error" role="alert">
              {blockReason}
            </div>
          )}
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
          {/* "0 cargos" com a leitura falhando era afirmacao categorica falsa:
              o provisionamento aborta sem conta-modelo COM cargos, entao
              tenant nenhum nasce sem cargo. Enquanto nao houver leitura boa, o
              contador nao afirma numero. */}
          <strong>
            {rolesQuery.isSuccess
              ? t("admin.roles.count", { count: roles.length })
              : t("admin.roles.countUnknown")}
          </strong>
          {canManage && (
            <button className="cust-primary adm-sm" onClick={() => setCreating(true)}>
              <Plus size={15} />
              {t("admin.common.new")}
            </button>
          )}
        </div>
        <div className="adm-list">
          {rolesQuery.isError ? (
            <LoadFailure
              title={t("admin.roles.loadError")}
              detail={errorMessage(rolesQuery.error)}
              onRetry={() => void rolesQuery.refetch()}
              retrying={rolesQuery.isFetching}
            />
          ) : rolesQuery.isPending ? (
            <div className="cust-muted">{t("common.loading")}</div>
          ) : roles.length === 0 ? (
            <UnexpectedEmpty
              detail={t("admin.roles.unexpectedEmpty")}
              onRetry={() => void rolesQuery.refetch()}
              retrying={rolesQuery.isFetching}
            />
          ) : (
            roles.map((role) => (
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
            ))
          )}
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
        ) : detailQuery.isError ? (
          <LoadFailure
            title={t("admin.roles.detailLoadError")}
            detail={errorMessage(detailQuery.error)}
            onRetry={() => void detailQuery.refetch()}
            retrying={detailQuery.isFetching}
          />
        ) : permsQuery.isError ? (
          <LoadFailure
            title={t("admin.roles.permissionsLoadError")}
            detail={errorMessage(permsQuery.error)}
            onRetry={() => void permsQuery.refetch()}
            retrying={permsQuery.isFetching}
          />
        ) : selectedId ? (
          <div className="cust-muted">{t("common.loading")}</div>
        ) : (
          <div className="cust-empty">
            <Shield size={26} />
            <strong>{t("admin.roles.selectTitle")}</strong>
            <span>{t("admin.roles.selectBody")}</span>
          </div>
        )}
      </section>

      <DialogPresence>{creating && (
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
      )}</DialogPresence>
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
  const { user: me } = useAuth();
  const [selected, setSelected] = useState<Set<string>>(new Set(role.permissionIds));
  const [confirmSelfRole, setConfirmSelfRole] = useState(false);
  useEffect(() => {
    setSelected(new Set(role.permissionIds));
    setConfirmSelfRole(false);
  }, [role.id, role.permissionIds]);

  const groups = useMemo(() => groupPermissionsByModule(t, permissions), [t, permissions]);
  const dirty = useMemo(() => {
    const current = new Set(role.permissionIds);
    return current.size !== selected.size || [...selected].some((id) => !current.has(id));
  }, [selected, role.permissionIds]);

  const editable = canManage && !role.protected;
  // `AuthUser.roles` sao CHAVES de cargo (findAuthUserById devolve `r."key"`),
  // entao a comparacao e direta. Freio de acidente, nao de seguranca: a
  // autoridade que impede a conta ficar sem administrador mora no servidor
  // (`RolesService.setPermissions`). Aqui so avisa que a sessao vai cair e as
  // permissoes de quem clicou vao mudar junto.
  const wearingThisRole = Boolean(me?.roles.includes(role.key));

  /**
   * SEGREGACAO DE FUNCAO NO CAIXA (P0-06). Conta nova ja nasce com o cargo
   * Caixa sem `cash_register.adjust`; conta que JA EXISTIA manteve a chave por
   * compatibilidade — ninguem podia perder poder no meio do turno. Para essas, a
   * unica saida e alguem PERCEBER, e este aviso e o empurrao: aparece enquanto
   * as duas chaves estiverem marcadas juntas e some no instante em que o ajuste
   * e desmarcado, que e exatamente a acao recomendada.
   *
   * Cargo protegido (administrador) fica de fora: o provisionamento garante o
   * catalogo INTEIRO no cargo `owner` do tenant novo (ver `cloneTemplateRoles`)
   * e a tela nao deixa edita-lo, entao o aviso seria ruido permanente. Nao e
   * mais uma crenca: o clone de snapshot do molde — que podia entregar um owner
   * incompleto — foi trocado pela reconciliacao com PERMISSION_KEYS.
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
        {editable && dirty && !confirmSelfRole && (
          <button
            className="cust-primary"
            disabled={save.isPending}
            onClick={() => {
              // Editar o cargo que voce mesmo veste derruba a sua sessao e
              // muda as SUAS permissoes. Dizer isso antes e barato; descobrir
              // depois custa a administracao da conta.
              if (wearingThisRole) {
                setConfirmSelfRole(true);
                return;
              }
              save.mutate();
            }}
          >
            {save.isPending ? t("admin.roles.saving") : t("admin.roles.savePermissions")}
          </button>
        )}
      </div>

      {confirmSelfRole && (
        <div className="adm-state is-error" role="alert">
          <strong>
            <AlertTriangle size={15} aria-hidden="true" />
            {t("admin.roles.selfRoleConfirmTitle")}
          </strong>
          <span>{t("admin.roles.selfRoleConfirmBody")}</span>
          <div className="adm-state-actions">
            <button
              className="adm-danger adm-sm"
              disabled={save.isPending}
              onClick={() => save.mutate()}
            >
              {save.isPending
                ? t("admin.roles.saving")
                : t("admin.roles.selfRoleConfirmYes")}
            </button>
            <button
              className="cust-ghost adm-sm"
              disabled={save.isPending}
              onClick={() => setConfirmSelfRole(false)}
            >
              {t("admin.common.cancel")}
            </button>
          </div>
        </div>
      )}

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
                    {/* A CAIXINHA LE O DADO, SEMPRE.
                        Para cargo protegido ela era desenhada marcada sem
                        consultar `role.permissionIds` — a tela afirmava que o
                        dono TEM a chave enquanto a rota devolvia 403, e o cargo
                        protegido e justamente o que a tela nao deixa corrigir.
                        `disabled={!editable}` ja bloqueia o clique, `toggle` e
                        inalcancavel e `dirty` compara contra o dado, entao a
                        mudanca e puramente de verdade: nenhum PUT novo nasce. */}
                    <input
                      type="checkbox"
                      disabled={!editable}
                      checked={selected.has(perm.id)}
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
  return operatorErrorMessage(
    error,
    i18nTranslate(i18n),
    i18n.t("admin.errors.unexpected"),
  );
}
import "../../customers.css";
