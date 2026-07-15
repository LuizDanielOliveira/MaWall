import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Ban,
  Check,
  Copy,
  Inbox,
  KeyRound,
  Pause,
  Play,
  Plus,
  RefreshCcw,
  RotateCcw,
  Send,
  ShieldCheck,
  Webhook,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import {
  ApiError,
  api,
  type PartnerCredentialOneTimeSecret,
  type WebhookDeliveryStatus,
  type WebhookEndpoint,
  type WebhookEndpointStatus,
  type WebhookOneTimeSecret,
} from "../../lib/api";
import {
  PUBLIC_WEBHOOK_EVENTS,
  buildWebhookEndpointPayload,
  canReplayWebhookDelivery,
  isWebhookDestinationShapeAllowed,
  safeWebhookUrlLabel,
  toWebhookDeliveryView,
} from "../../lib/webhook-ui";
import { PartnerApplicationManager } from "./PartnerApplicationManager";
import "./webhook-deliveries.css";

type Props = { token: string };
type SecretContext = {
  id: string;
  secret: string;
  displayedOnce: true;
  operation: "webhook-created" | "webhook-rotated" | "credential-created";
  subjectLabel: string;
  identifierLabel: "Chave de assinatura" | "Prefixo da chave";
  identifier: string;
  previousIdentifier?: string;
  previousValidUntil?: string;
};

const emptyDraft = {
  applicationId: "",
  url: "",
  description: "",
  eventTypes: ["order.sent"] as string[],
};

const eventLabels: Record<string, string> = {
  "order.created": "Pedido criado",
  "order.sent": "Pedido enviado",
  "order.cancelled": "Pedido cancelado",
  "bill.payment_registered": "Pagamento registrado",
  "bill.closed": "Conta fechada",
  "table_session.opened": "Mesa aberta",
  "table_session.closed": "Mesa fechada",
};

export function WebhookDeliveryPortal({ token }: Props) {
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [deliveryStatus, setDeliveryStatus] = useState<WebhookDeliveryStatus | undefined>();
  const [createOpen, setCreateOpen] = useState(false);
  const [draft, setDraft] = useState(emptyDraft);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [oneTimeSecret, setOneTimeSecret] = useState<SecretContext | null>(null);
  const [secretCopied, setSecretCopied] = useState(false);
  const [secretAcknowledged, setSecretAcknowledged] = useState(false);
  const [secretNotice, setSecretNotice] = useState<string | null>(null);
  const secretReturnFocus = useRef<HTMLElement | null>(null);

  const endpoints = useQuery({
    queryKey: ["webhooks", "endpoints"],
    queryFn: () => api.webhookEndpoints(token),
    staleTime: 20_000,
  });
  const applications = useQuery({
    queryKey: ["partner-applications"],
    queryFn: () => api.partnerApplications(token),
    staleTime: 60_000,
  });
  const selected = useMemo(
    () => endpoints.data?.find((endpoint) => endpoint.id === selectedId) ?? null,
    [endpoints.data, selectedId],
  );
  const activeApplications = useMemo(
    () => applications.data?.filter((application) => application.status === "ACTIVE") ?? [],
    [applications.data],
  );
  const deliveries = useQuery({
    queryKey: ["webhooks", selectedId, "deliveries", deliveryStatus ?? "ALL"],
    queryFn: () => api.webhookDeliveries(token, selectedId as string, deliveryStatus),
    enabled: Boolean(selectedId),
    staleTime: 10_000,
  });

  useEffect(() => {
    const rows = endpoints.data ?? [];
    if (rows.length === 0) {
      setSelectedId(null);
      return;
    }
    if (!selectedId || !rows.some((endpoint) => endpoint.id === selectedId)) {
      setSelectedId(rows[0]?.id ?? null);
    }
  }, [endpoints.data, selectedId]);

  useEffect(() => {
    if (draft.applicationId || activeApplications.length === 0) return;
    setDraft((current) => ({
      ...current,
      applicationId: activeApplications[0]?.id ?? "",
    }));
  }, [activeApplications, draft.applicationId]);

  function rememberSecretTrigger() {
    secretReturnFocus.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
  }

  function showError(value: unknown, fallback: string) {
    setNotice(null);
    setError(value instanceof ApiError ? value.message : fallback);
  }

  function showPartnerCredentialSecret(
    credential: PartnerCredentialOneTimeSecret,
    subjectLabel: string,
  ) {
    rememberSecretTrigger();
    setOneTimeSecret({
      id: credential.id,
      secret: credential.key,
      displayedOnce: true,
      operation: "credential-created",
      subjectLabel,
      identifierLabel: "Prefixo da chave",
      identifier: credential.prefix,
    });
    setSecretCopied(false);
    setSecretAcknowledged(false);
    setSecretNotice(null);
  }

  async function refreshEndpoints() {
    await queryClient.invalidateQueries({ queryKey: ["webhooks"] });
  }

  async function createEndpoint(event: FormEvent) {
    event.preventDefault();
    if (!activeApplications.some((application) => application.id === draft.applicationId)) {
      setError("Selecione uma aplicação parceira ativa.");
      return;
    }
    const payload = buildWebhookEndpointPayload(draft);
    if (payload.eventTypes.length === 0 || !isWebhookDestinationShapeAllowed(payload.url)) {
      setError("Informe uma URL HTTPS pública sem credenciais, query, fragmento ou porta alternativa e ao menos um evento público.");
      return;
    }
    rememberSecretTrigger();
    setBusy("create");
    setError(null);
    try {
      const created = await api.createWebhookEndpoint(token, payload);
      setOneTimeSecret(webhookSecretContext(created, "webhook-created", safeWebhookUrlLabel(payload.url)));
      setSecretCopied(false);
      setSecretAcknowledged(false);
      setSecretNotice(null);
      setCreateOpen(false);
      setDraft({ ...emptyDraft, applicationId: draft.applicationId });
      setNotice("Endpoint criado. Guarde agora o segredo de assinatura.");
      await refreshEndpoints();
      setSelectedId(created.id);
    } catch (value) {
      showError(value, "O endpoint não pôde ser criado.");
    } finally {
      setBusy(null);
    }
  }

  async function changeStatus(endpoint: WebhookEndpoint, status: WebhookEndpointStatus) {
    const destructive = status === "DISABLED";
    const prompt = destructive
      ? `Desabilitar ${safeWebhookUrlLabel(endpoint.url)}? Nenhuma nova entrega será enviada até uma reativação explícita.`
      : `${status === "ACTIVE" ? "Ativar" : "Pausar"} ${safeWebhookUrlLabel(endpoint.url)}?`;
    if (!window.confirm(prompt)) return;
    setBusy(`status:${endpoint.id}`);
    setError(null);
    try {
      await api.updateWebhookEndpoint(token, endpoint.id, { status });
      setNotice(`Endpoint ${endpointStatusLabel(status).toLowerCase()}.`);
      await refreshEndpoints();
    } catch (value) {
      showError(value, "O status do endpoint não pôde ser alterado.");
    } finally {
      setBusy(null);
    }
  }

  async function rotateSecret(endpoint: WebhookEndpoint) {
    if (!window.confirm(
      `Rotacionar o segredo de ${safeWebhookUrlLabel(endpoint.url)}? A chave atual continuará válida somente durante a carência informada pelo servidor.`,
    )) return;
    rememberSecretTrigger();
    setBusy(`rotate:${endpoint.id}`);
    setError(null);
    try {
      const rotated = await api.rotateWebhookSigningSecret(token, endpoint.id);
      setOneTimeSecret(webhookSecretContext(rotated, "webhook-rotated", safeWebhookUrlLabel(endpoint.url)));
      setSecretCopied(false);
      setSecretAcknowledged(false);
      setSecretNotice(null);
      setNotice("Segredo rotacionado. Atualize o consumidor dentro da carência.");
      await refreshEndpoints();
    } catch (value) {
      showError(value, "O segredo de assinatura não pôde ser rotacionado.");
    } finally {
      setBusy(null);
    }
  }

  async function replayDelivery(delivery: ReturnType<typeof toWebhookDeliveryView>) {
    if (!canReplayWebhookDelivery(delivery.status as WebhookDeliveryStatus)) return;
    if (!window.confirm(
      `Reenfileirar ${delivery.eventType} (${shortId(delivery.eventId)})? O destino poderá receber o evento novamente.`,
    )) return;
    setBusy(`replay:${delivery.id}`);
    setError(null);
    try {
      await api.replayWebhookDelivery(token, delivery.id);
      setNotice("Entrega reenfileirada com tentativas reiniciadas.");
      await queryClient.invalidateQueries({
        queryKey: ["webhooks", selectedId, "deliveries"],
      });
    } catch (value) {
      showError(value, "A entrega não pôde ser reenfileirada.");
    } finally {
      setBusy(null);
    }
  }

  async function copySecret() {
    if (!oneTimeSecret) return;
    try {
      await navigator.clipboard.writeText(oneTimeSecret.secret);
      setSecretCopied(true);
      setSecretNotice("Valor copiado para a área de transferência.");
    } catch {
      setSecretNotice("O navegador bloqueou a cópia. Selecione o valor manualmente antes de fechar.");
    }
  }

  function discardSecret() {
    if (!secretAcknowledged) return;
    setOneTimeSecret(null);
    setSecretCopied(false);
    setSecretAcknowledged(false);
    setSecretNotice(null);
    requestAnimationFrame(() => secretReturnFocus.current?.focus());
  }

  if (endpoints.isLoading) {
    return (
      <>
        <PartnerApplicationManager token={token} onCredentialSecret={showPartnerCredentialSecret} />
        <div className="webhook-state" role="status">Carregando endpoints e entregas…</div>
        {oneTimeSecret && (
          <OneTimeSecretDialog
            oneTimeSecret={oneTimeSecret}
            copied={secretCopied}
            acknowledged={secretAcknowledged}
            notice={secretNotice}
            onCopy={() => void copySecret()}
            onAcknowledge={setSecretAcknowledged}
            onDone={discardSecret}
          />
        )}
      </>
    );
  }
  if (endpoints.isError) {
    return (
      <>
        <PartnerApplicationManager token={token} onCredentialSecret={showPartnerCredentialSecret} />
        <div className="webhook-state is-error" role="alert">
          <AlertTriangle size={20} />
          <strong>O portal de webhooks não pôde ser carregado.</strong>
          <button className="cust-ghost" onClick={() => void endpoints.refetch()}>Tentar novamente</button>
        </div>
        {oneTimeSecret && (
          <OneTimeSecretDialog
            oneTimeSecret={oneTimeSecret}
            copied={secretCopied}
            acknowledged={secretAcknowledged}
            notice={secretNotice}
            onCopy={() => void copySecret()}
            onAcknowledge={setSecretAcknowledged}
            onDone={discardSecret}
          />
        )}
      </>
    );
  }

  const deliveryViews = (deliveries.data ?? []).map(toWebhookDeliveryView);
  return (
    <>
      <PartnerApplicationManager token={token} onCredentialSecret={showPartnerCredentialSecret} />
      <section id="webhook-deliveries" className="webhook-portal" aria-labelledby="webhook-title">
      <header className="webhook-head">
        <div>
          <span className="cc-kicker"><Webhook size={14} /> Partner Webhooks</span>
          <h2 id="webhook-title">Entregas e assinatura</h2>
          <p>Metadados operacionais, replay controlado e segredos efêmeros. O payload nunca é exibido.</p>
        </div>
        <div>
          <button className="cust-ghost" onClick={() => void refreshEndpoints()} disabled={endpoints.isFetching}>
            <RefreshCcw size={14} /> {endpoints.isFetching ? "Atualizando…" : "Atualizar"}
          </button>
          <button
            className="cust-primary"
            onClick={() => { setCreateOpen((open) => !open); setError(null); }}
            disabled={applications.isLoading || applications.isError || activeApplications.length === 0}
            aria-expanded={createOpen}
            aria-controls={createOpen ? "webhook-create-form" : undefined}
          >
            <Plus size={14} /> Novo endpoint
          </button>
        </div>
      </header>

      {endpoints.isFetching && <div className="commerce-stale" role="status">Atualizando endpoints; a última leitura permanece visível.</div>}
      {notice && <div className="commerce-notice" role="status"><Check size={15} /> {notice}</div>}
      {error && <div className="cust-form-error" role="alert">{error}</div>}
      {applications.isError && (
        <div className="webhook-inline-warning" role="alert">
          <AlertTriangle size={15} /> Aplicações parceiras indisponíveis; criar endpoint está bloqueado, mas a operação existente continua acessível.
        </div>
      )}
      {!applications.isLoading && !applications.isError && activeApplications.length === 0 && (
        <div className="webhook-inline-warning" role="status">
          <ShieldCheck size={15} /> Crie uma aplicação parceira na seção acima antes de cadastrar um webhook.
        </div>
      )}

      {createOpen && (
        <form id="webhook-create-form" className="webhook-create" onSubmit={(event) => void createEndpoint(event)}>
          <header><strong>Novo endpoint HTTPS</strong><span>O segredo aparecerá uma única vez após o step-up MFA.</span></header>
          <label>
            Aplicação parceira
            <select value={draft.applicationId} onChange={(event) => setDraft((current) => ({ ...current, applicationId: event.target.value }))} required autoFocus>
              <option value="">Selecione</option>
              {activeApplications.map((application) => (
                <option key={application.id} value={application.id}>{application.name}{application.branchId ? " · filial" : " · tenant"}</option>
              ))}
            </select>
          </label>
          <label className="is-wide">
            URL de destino HTTPS
            <input type="url" inputMode="url" pattern="https://.*" maxLength={2_048} placeholder="https://parceiro.exemplo.com/webhooks/restaurant-os" value={draft.url} onChange={(event) => setDraft((current) => ({ ...current, url: event.target.value }))} required />
          </label>
          <label className="is-wide">
            Descrição opcional
            <input maxLength={300} value={draft.description} onChange={(event) => setDraft((current) => ({ ...current, description: event.target.value }))} />
          </label>
          <fieldset className="webhook-events">
            <legend>Eventos públicos</legend>
            {PUBLIC_WEBHOOK_EVENTS.map((eventType) => (
              <label key={eventType}>
                <input
                  type="checkbox"
                  checked={draft.eventTypes.includes(eventType)}
                  onChange={(event) => setDraft((current) => ({
                    ...current,
                    eventTypes: event.target.checked
                      ? [...current.eventTypes, eventType]
                      : current.eventTypes.filter((item) => item !== eventType),
                  }))}
                />
                <span><strong>{eventLabels[eventType]}</strong><code>{eventType}.v1</code></span>
              </label>
            ))}
          </fieldset>
          <footer>
            <button type="button" className="cust-ghost" onClick={() => { setCreateOpen(false); setDraft({ ...emptyDraft, applicationId: draft.applicationId }); }}>Cancelar</button>
            <button type="submit" className="cust-primary" disabled={busy === "create" || !draft.applicationId || !draft.url || draft.eventTypes.length === 0}>
              <KeyRound size={14} /> {busy === "create" ? "Criando…" : "Criar e emitir segredo"}
            </button>
          </footer>
        </form>
      )}

      {(endpoints.data?.length ?? 0) === 0 ? (
        <div className="webhook-empty">
          <Inbox size={27} />
          <strong>Nenhum endpoint cadastrado</strong>
          <span>Vincule uma aplicação parceira ativa e comece por eventos estritamente públicos.</span>
        </div>
      ) : (
        <div className="webhook-workspace">
          <nav className="webhook-endpoints" aria-label="Endpoints de webhook">
            {endpoints.data?.map((endpoint) => (
              <button key={endpoint.id} type="button" className={endpoint.id === selectedId ? "is-active" : ""} onClick={() => setSelectedId(endpoint.id)} aria-current={endpoint.id === selectedId ? "true" : undefined}>
                <span className={`webhook-dot is-${endpoint.status.toLowerCase()}`} />
                <span><strong>{safeWebhookUrlLabel(endpoint.url)}</strong><small>{endpoint.subscriptions.length} eventos · {endpoint._count.deliveries} entregas</small></span>
                <em>{endpointStatusLabel(endpoint.status)}</em>
              </button>
            ))}
          </nav>

          {selected && (
            <article className="webhook-detail" aria-labelledby="webhook-endpoint-title">
              <header>
                <div><span>Chave {selected.signingKeyId}</span><h3 id="webhook-endpoint-title">{safeWebhookUrlLabel(selected.url)}</h3><p>{selected.description || "Sem descrição."}</p></div>
                <span className={`webhook-status is-${selected.status.toLowerCase()}`}>{endpointStatusLabel(selected.status)}</span>
              </header>
              <div className="webhook-actions" aria-label="Ações do endpoint">
                {selected.status === "ACTIVE" ? (
                  <button className="cust-ghost" onClick={() => void changeStatus(selected, "PAUSED")} disabled={busy !== null}><Pause size={14} /> Pausar</button>
                ) : (
                  <button className="cust-ghost" onClick={() => void changeStatus(selected, "ACTIVE")} disabled={busy !== null}><Play size={14} /> Ativar</button>
                )}
                {selected.status !== "DISABLED" && <button className="cust-danger" onClick={() => void changeStatus(selected, "DISABLED")} disabled={busy !== null}><Ban size={14} /> Desabilitar</button>}
                <button className="cust-ghost" onClick={() => void rotateSecret(selected)} disabled={busy !== null}><KeyRound size={14} /> Rotacionar segredo</button>
              </div>
              <dl className="webhook-facts">
                <div><dt>Falhas consecutivas</dt><dd>{selected.consecutiveFailures}</dd></div>
                <div><dt>Escopo</dt><dd>{selected.branchId ? "Filial" : "Tenant"}</dd></div>
                <div><dt>Atualizado</dt><dd>{formatDateTime(selected.updatedAt)}</dd></div>
                <div><dt>Assinaturas</dt><dd>{selected.subscriptions.map((subscription) => subscription.eventType).join(", ")}</dd></div>
              </dl>

              <section className="webhook-deliveries" aria-labelledby="webhook-deliveries-title">
                <header>
                  <div><span className="cc-kicker"><Send size={13} /> Journal</span><h4 id="webhook-deliveries-title">Últimas entregas</h4></div>
                  <label>Estado<select value={deliveryStatus ?? ""} onChange={(event) => setDeliveryStatus((event.target.value || undefined) as WebhookDeliveryStatus | undefined)}>
                    <option value="">Todos</option><option value="PENDING">Pendente</option><option value="PROCESSING">Processando</option><option value="DELIVERED">Entregue</option><option value="FAILED">Falhou</option><option value="DEAD_LETTER">Dead letter</option>
                  </select></label>
                </header>
                {deliveries.isLoading ? <div className="webhook-journal-state" role="status">Carregando metadados das entregas…</div> : deliveries.isError ? (
                  <div className="webhook-journal-state is-error" role="alert"><AlertTriangle size={16} /> Não foi possível carregar o journal.<button className="cust-ghost" onClick={() => void deliveries.refetch()}>Tentar novamente</button></div>
                ) : deliveryViews.length === 0 ? <div className="webhook-journal-state"><Inbox size={17} /> Nenhuma entrega neste filtro.</div> : (
                  <ol className="webhook-delivery-list">
                    {deliveryViews.map((delivery) => (
                      <li key={delivery.id}>
                        <span className={`webhook-delivery-status is-${delivery.status.toLowerCase()}`}>{deliveryStatusLabel(delivery.status)}</span>
                        <div><strong>{eventLabels[delivery.eventType] ?? delivery.eventType}</strong><small>{shortId(delivery.eventId)} · v{delivery.eventVersion} · {formatDateTime(delivery.createdAt)}</small></div>
                        <dl><div><dt>Tentativas</dt><dd>{delivery.attempts}</dd></div><div><dt>HTTP</dt><dd>{delivery.responseStatus ?? "—"}</dd></div><div><dt>Erro</dt><dd>{delivery.lastErrorCode ?? "—"}</dd></div></dl>
                        {canReplayWebhookDelivery(delivery.status as WebhookDeliveryStatus) && <button className="cust-ghost" onClick={() => void replayDelivery(delivery)} disabled={busy !== null}><RotateCcw size={13} /> {busy === `replay:${delivery.id}` ? "Reenfileirando…" : "Replay"}</button>}
                      </li>
                    ))}
                  </ol>
                )}
                <footer><ShieldCheck size={13} /> Somente metadados allowlisted. O corpo do evento não é solicitado nem renderizado.</footer>
              </section>
            </article>
          )}
        </div>
      )}

      {oneTimeSecret && (
        <OneTimeSecretDialog
          oneTimeSecret={oneTimeSecret}
          copied={secretCopied}
          acknowledged={secretAcknowledged}
          notice={secretNotice}
          onCopy={() => void copySecret()}
          onAcknowledge={setSecretAcknowledged}
          onDone={discardSecret}
        />
      )}
      </section>
    </>
  );
}

function OneTimeSecretDialog({
  oneTimeSecret,
  copied,
  acknowledged,
  notice,
  onCopy,
  onAcknowledge,
  onDone,
}: {
  oneTimeSecret: SecretContext;
  copied: boolean;
  acknowledged: boolean;
  notice: string | null;
  onCopy: () => void;
  onAcknowledge: (value: boolean) => void;
  onDone: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  function trapFocus(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = [...(dialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled])') ?? [])];
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  }
  return (
    <div className="webhook-secret-backdrop">
      <div ref={dialogRef} className="webhook-secret-dialog" role="dialog" aria-modal="true" aria-labelledby="webhook-secret-title" aria-describedby="webhook-secret-description" onKeyDown={trapFocus}>
        <span className="webhook-secret-icon"><KeyRound size={20} /></span>
        <span className="cc-kicker">Exibição única</span>
        <h3 id="webhook-secret-title">
          {oneTimeSecret.operation === "credential-created"
            ? "Chave da Partner API criada"
            : `Segredo de assinatura ${oneTimeSecret.operation === "webhook-rotated" ? "rotacionado" : "criado"}`}
        </h3>
        <p id="webhook-secret-description">Guarde este valor agora para <strong>{oneTimeSecret.subjectLabel}</strong>. Depois de fechar, ele não poderá ser recuperado.</p>
        <div className="webhook-secret-value"><code>{oneTimeSecret.secret}</code><button type="button" className="cust-primary" onClick={onCopy} autoFocus><Copy size={14} /> {copied ? "Copiado" : "Copiar com segurança"}</button></div>
        <dl>
          <div><dt>{oneTimeSecret.identifierLabel}</dt><dd>{oneTimeSecret.identifier}</dd></div>
          {oneTimeSecret.previousIdentifier && <div><dt>Chave anterior</dt><dd>{oneTimeSecret.previousIdentifier}</dd></div>}
          {oneTimeSecret.previousValidUntil && <div><dt>Carência da anterior</dt><dd>até {formatDateTime(oneTimeSecret.previousValidUntil)}</dd></div>}
        </dl>
        {notice && <p className="webhook-secret-notice" role="status">{notice}</p>}
        <label className="webhook-secret-confirm"><input type="checkbox" checked={acknowledged} onChange={(event) => onAcknowledge(event.target.checked)} /> Confirmo que armazenei este valor em um cofre seguro e entendo que ele será descartado.</label>
        <button type="button" className="cust-ghost" onClick={onDone} disabled={!acknowledged}>Concluir e apagar da tela</button>
      </div>
    </div>
  );
}

function endpointStatusLabel(status: WebhookEndpointStatus) {
  return ({ ACTIVE: "Ativo", PAUSED: "Pausado", DISABLED: "Desabilitado" } as const)[status];
}
function deliveryStatusLabel(status: string) {
  return ({ PENDING: "Pendente", PROCESSING: "Processando", DELIVERED: "Entregue", FAILED: "Falhou", DEAD_LETTER: "Dead letter" } as Record<string, string>)[status] ?? status;
}
function webhookSecretContext(
  value: WebhookOneTimeSecret,
  operation: SecretContext["operation"],
  subjectLabel: string,
): SecretContext {
  return {
    id: value.id,
    secret: value.secret,
    displayedOnce: true,
    identifier: value.signingKeyId,
    identifierLabel: "Chave de assinatura",
    ...(value.previousSigningKeyId
      ? { previousIdentifier: value.previousSigningKeyId }
      : {}),
    ...(value.previousKeyValidUntil
      ? { previousValidUntil: value.previousKeyValidUntil }
      : {}),
    operation,
    subjectLabel,
  };
}
function shortId(value: string) { return value.length > 14 ? `${value.slice(0, 8)}…${value.slice(-4)}` : value; }
function formatDateTime(value: string) { return new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" }).format(new Date(value)); }
