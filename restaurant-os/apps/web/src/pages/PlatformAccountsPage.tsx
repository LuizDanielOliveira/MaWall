import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Building2, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { useAuth } from "../auth/auth-context";
import { api, ApiError } from "../lib/api";
import { Button, EmptyState, Field, Input } from "../ui/components";
import "./platform-accounts.css";

const empty = {
  name: "",
  ownerName: "",
  ownerEmail: "",
  ownerPassword: "",
  branchName: "Matriz",
};

export function PlatformAccountsPage() {
  const { token, user } = useAuth();
  const queryClient = useQueryClient();
  const [form, setForm] = useState(empty);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);

  const tenantsQuery = useQuery({
    queryKey: ["platform-tenants"],
    queryFn: () => api.platformTenants(token ?? ""),
    enabled: Boolean(token && user?.isSuperAdmin),
  });

  const provision = useMutation({
    mutationFn: () =>
      api.provisionTenant(token ?? "", {
        name: form.name.trim(),
        ownerName: form.ownerName.trim(),
        ownerEmail: form.ownerEmail.trim(),
        ownerPassword: form.ownerPassword,
        branchName: form.branchName.trim() || undefined,
      }),
    onSuccess: (result) => {
      setError(null);
      setCreated(`${result.name} (${result.ownerEmail})`);
      setForm(empty);
      void queryClient.invalidateQueries({ queryKey: ["platform-tenants"] });
    },
    onError: (err) =>
      setError(
        err instanceof ApiError ? err.message : "Não foi possível criar a conta.",
      ),
  });

  if (!user?.isSuperAdmin) {
    return (
      <div className="pa-denied">
        <ShieldCheck size={28} />
        <strong>Área restrita</strong>
        <p>Somente o super-admin da plataforma acessa a criação de contas.</p>
        <a className="ds-btn ds-btn-primary" href="/">
          Voltar ao sistema
        </a>
      </div>
    );
  }

  const valid =
    form.name.trim().length >= 2 &&
    form.ownerName.trim().length >= 2 &&
    /.+@.+\..+/.test(form.ownerEmail) &&
    form.ownerPassword.length >= 6;

  const tenants = tenantsQuery.data ?? [];

  return (
    <div className="pa-shell">
      <header className="pa-header">
        <a className="pa-back" href="/" title="Voltar ao sistema">
          <ArrowLeft size={18} />
        </a>
        <div>
          <span className="pa-kicker">
            <ShieldCheck size={13} /> Plataforma
          </span>
          <strong>Contas de clientes</strong>
        </div>
      </header>

      <div className="pa-grid">
        <section className="pa-card">
          <h2>Criar nova conta</h2>
          <p className="pa-hint">
            Cada conta é isolada: dados, mesas, produtos e usuários próprios. O
            dono já entra com acesso total à conta dele.
          </p>

          <form
            className="pa-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (valid) provision.mutate();
            }}
          >
            <Field label="Nome da conta / restaurante">
              <Input
                value={form.name}
                placeholder="Ex.: Bar do Zé"
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </Field>
            <Field label="Nome da filial inicial">
              <Input
                value={form.branchName}
                placeholder="Matriz"
                onChange={(e) =>
                  setForm({ ...form, branchName: e.target.value })
                }
              />
            </Field>
            <Field label="Nome do dono">
              <Input
                value={form.ownerName}
                placeholder="Ex.: José Silva"
                onChange={(e) => setForm({ ...form, ownerName: e.target.value })}
              />
            </Field>
            <Field label="E-mail do dono (login)">
              <Input
                type="email"
                value={form.ownerEmail}
                placeholder="dono@empresa.com"
                onChange={(e) =>
                  setForm({ ...form, ownerEmail: e.target.value })
                }
              />
            </Field>
            <Field label="Senha inicial do dono">
              <Input
                type="password"
                value={form.ownerPassword}
                placeholder="mín. 6 caracteres"
                onChange={(e) =>
                  setForm({ ...form, ownerPassword: e.target.value })
                }
              />
            </Field>

            {error && <div className="pa-error">{error}</div>}
            {created && (
              <div className="pa-success">Conta criada: {created}</div>
            )}

            <Button type="submit" disabled={!valid || provision.isPending}>
              {provision.isPending ? "Criando conta..." : "Criar conta"}
            </Button>
          </form>
        </section>

        <section className="pa-card">
          <h2>Contas ({tenants.length})</h2>
          {tenantsQuery.isLoading ? (
            <p className="pa-hint">Carregando...</p>
          ) : tenants.length === 0 ? (
            <EmptyState
              title="Nenhuma conta ainda"
              description="Crie a primeira conta de cliente ao lado."
            />
          ) : (
            <ul className="pa-list">
              {tenants.map((tenant) => (
                <li key={tenant.id} className="pa-row">
                  <span className="pa-row-icon">
                    <Building2 size={18} />
                  </span>
                  <div className="pa-row-main">
                    <strong>{tenant.name}</strong>
                    <span>{tenant.slug}</span>
                  </div>
                  <div className="pa-row-meta">
                    <span>{tenant._count.users} usuário(s)</span>
                    <span>{tenant._count.branches} filial(is)</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
