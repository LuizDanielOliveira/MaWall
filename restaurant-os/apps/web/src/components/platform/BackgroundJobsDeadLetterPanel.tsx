import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
  api,
  ApiError,
  type BackgroundDeadLetterResolutionPreview,
  type BackgroundDeadLetterDiscardCategory,
  type PlatformBackgroundDeadLetter,
} from "../../lib/api";
import { Button, Input, Modal, Select } from "../../ui/components";
import "./background-jobs-dead-letter.css";

type DeadLetterGroup = {
  key: string;
  primary: PlatformBackgroundDeadLetter;
  items: PlatformBackgroundDeadLetter[];
};

const categoryLabels: Record<BackgroundDeadLetterDiscardCategory, string> = {
  DEPLOYMENT_VERSION_SKEW: "Incompatibilidade temporária de versões no deploy",
  OBSOLETE_JOB: "Job obsoleto após mudança operacional",
  INVALID_LEGACY_ENVELOPE: "Envelope legado inválido",
  OPERATOR_CONFIRMED_NO_REPLAY: "Operador confirmou que não deve reexecutar",
};

function groupDeadLetters(
  entries: PlatformBackgroundDeadLetter[],
): DeadLetterGroup[] {
  const grouped = new Map<string, PlatformBackgroundDeadLetter[]>();
  for (const entry of entries) {
    const data = entry.data;
    const key = data
      ? `${data.sourceQueue}:${data.sourceJobRef}:${data.attempts}`
      : `invalid:${entry.id ?? entry.queuedAt}`;
    const group = grouped.get(key) ?? [];
    group.push(entry);
    grouped.set(key, group);
  }

  return [...grouped.entries()]
    .map(([key, items]) => ({
      key,
      items,
      primary:
        items.find(
          (item) =>
            item.id &&
            item.data?.sourceJobName !== "unknown" &&
            item.actionable,
        ) ??
        items.find(
          (item) => item.id && item.data?.sourceJobName !== "unknown",
        ) ??
        items[0]!,
    }))
    .sort(
      (left, right) =>
        Date.parse(left.primary.queuedAt) - Date.parse(right.primary.queuedAt),
    );
}

function schemaSummary(entries: PlatformBackgroundDeadLetter[]): string {
  const counts = new Map<number, number>();
  for (const entry of entries) {
    if (!entry.data) continue;
    counts.set(
      entry.data.schemaVersion,
      (counts.get(entry.data.schemaVersion) ?? 0) + 1,
    );
  }
  return (
    [...counts.entries()]
      .sort(([left], [right]) => left - right)
      .map(([version, count]) => `v${version}: ${count}`)
      .join(" · ") || "schema indisponível"
  );
}

function dateTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Horário indisponível"
    : date.toLocaleString("pt-BR", {
        dateStyle: "short",
        timeStyle: "medium",
      });
}

function errorMessage(error: unknown): string {
  return error instanceof ApiError
    ? error.message
    : "Não foi possível concluir a resolução da DLQ.";
}

function ResolutionPreview({
  preview,
}: {
  preview: BackgroundDeadLetterResolutionPreview;
}) {
  const versions = preview.envelopes.reduce<Record<number, number>>(
    (counts, envelope) => ({
      ...counts,
      [envelope.schemaVersion]: (counts[envelope.schemaVersion] ?? 0) + 1,
    }),
    {},
  );

  return (
    <div className="pc-dlq-preview">
      {!preview.discardEnabled && (
        <div className="pc-dlq-error" role="alert">
          <AlertTriangle size={15} /> O kill switch de descarte está desligado.
          Nenhuma confirmação será enviada enquanto ele permanecer assim.
        </div>
      )}
      <dl className="pc-dlq-preview-grid">
        <div>
          <dt>Job</dt>
          <dd>{preview.sourceJobName}</dd>
        </div>
        <div>
          <dt>Referência sanitizada</dt>
          <dd>
            <code>{preview.sourceJobRef}</code>
          </dd>
        </div>
        <div>
          <dt>Escopo confirmado</dt>
          <dd>
            {preview.deadLetterCount} envelope(s) + {preview.sourceFailureCount}{" "}
            falha(s) fonte
          </dd>
        </div>
        <div>
          <dt>Tentativas</dt>
          <dd>{preview.attempts}</dd>
        </div>
        <div>
          <dt>Versões</dt>
          <dd>
            {Object.entries(versions)
              .map(([version, count]) => `v${version}: ${count}`)
              .join(" · ")}
          </dd>
        </div>
        <div>
          <dt>Revisão do escopo</dt>
          <dd>
            <code>{preview.scopeRevision.slice(0, 16)}</code>
          </dd>
        </div>
      </dl>
      <div className="pc-dlq-preview-errors">
        {preview.envelopes.map((envelope) => (
          <code key={envelope.id}>
            v{envelope.schemaVersion} · {envelope.errorType} ·{" "}
            {envelope.errorFingerprint.slice(0, 12)}
          </code>
        ))}
      </div>
      <div className="pc-dlq-confirmation-code">
        <span>Código de confirmação</span>
        <code>{preview.confirmation}</code>
      </div>
    </div>
  );
}

export function BackgroundJobsDeadLetterPanel({ token }: { token: string }) {
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<DeadLetterGroup | null>(null);
  const [category, setCategory] = useState<
    BackgroundDeadLetterDiscardCategory | ""
  >("");
  const [reason, setReason] = useState("");
  const [typedConfirmation, setTypedConfirmation] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  const deadLettersQuery = useQuery({
    queryKey: ["platform-background-dead-letter"],
    queryFn: () => api.platformBackgroundDeadLetters(token, 100),
    enabled: Boolean(token),
    refetchInterval: 15_000,
  });
  const groups = useMemo(
    () => groupDeadLetters(deadLettersQuery.data ?? []),
    [deadLettersQuery.data],
  );
  const selectedId = selected?.primary.id ?? null;
  const previewQuery = useQuery({
    queryKey: ["platform-background-dead-letter-preview", selectedId],
    queryFn: () => {
      if (!selectedId) throw new Error("Envelope sem identidade válida.");
      return api.platformBackgroundDeadLetterPreview(token, selectedId);
    },
    enabled: Boolean(token && selectedId),
    retry: false,
    refetchOnWindowFocus: false,
  });

  const discard = useMutation({
    mutationFn: async () => {
      const deadLetterId = selected?.primary.id;
      const preview = previewQuery.data;
      if (!deadLetterId || !preview || !category) {
        throw new Error("Preview autoritativo incompleto.");
      }
      return api.platformDiscardBackgroundDeadLetter(token, deadLetterId, {
        confirmation: typedConfirmation.trim(),
        expectedGroupKey: preview.groupKey,
        expectedScopeRevision: preview.scopeRevision,
        reason: reason.trim(),
        category,
      });
    },
    onSuccess: (result) => {
      setNotice(
        result.alreadyResolved
          ? "A decisão já estava concluída; o fence e a ausência dos artefatos foram revalidados."
          : `${result.removedDeadLetterCount} envelope(s) e ${result.removedSourceCount} falha(s) fonte foram resolvidos com auditoria.`,
      );
      setSelected(null);
      setCategory("");
      setReason("");
      setTypedConfirmation("");
      void queryClient.invalidateQueries({
        queryKey: ["platform-background-dead-letter"],
      });
    },
  });

  const canConfirm =
    Boolean(previewQuery.data?.discardEnabled) &&
    Boolean(category) &&
    typedConfirmation.trim() === previewQuery.data?.confirmation &&
    reason.trim().length >= 8 &&
    !discard.isPending;

  return (
    <section
      className="ds-card pc-dlq"
      aria-labelledby="pc-dlq-title"
      aria-live="polite"
    >
      <div className="pc-dlq-head">
        <div>
          <div className="pc-dlq-title-row">
            <span className="pc-dlq-icon">
              <ShieldAlert size={17} />
            </span>
            <strong id="pc-dlq-title">Resolução operacional da DLQ</strong>
            <span
              className={`pc-dlq-count ${groups.length > 0 ? "is-alert" : "is-clear"}`}
            >
              {groups.length} grupo{groups.length === 1 ? "" : "s"}
            </span>
          </div>
          <p>
            Falhas terminais agrupadas por identidade sanitizada. Descartar não
            reexecuta efeitos e preserva journal e auditoria permanentes.
          </p>
        </div>
        <Button
          size="sm"
          variant="ghost"
          icon={<RefreshCw size={14} />}
          onClick={() => void deadLettersQuery.refetch()}
          disabled={deadLettersQuery.isFetching}
        >
          Atualizar
        </Button>
      </div>

      {notice && (
        <div className="pc-dlq-notice" role="status">
          <CheckCircle2 size={15} /> {notice}
        </div>
      )}

      {deadLettersQuery.isLoading ? (
        <div className="pc-dlq-state">Consultando a fila protegida…</div>
      ) : deadLettersQuery.isError ? (
        <div className="pc-dlq-error" role="alert">
          <AlertTriangle size={15} /> {errorMessage(deadLettersQuery.error)}
        </div>
      ) : groups.length === 0 ? (
        <div className="pc-dlq-empty">
          <CheckCircle2 size={20} />
          <div>
            <strong>DLQ vazia</strong>
            <span>Nenhuma falha terminal aguarda decisão do operador.</span>
          </div>
        </div>
      ) : (
        <div className="pc-dlq-list">
          {groups.map((group) => {
            const data = group.primary.data;
            const actionable = Boolean(
              group.primary.id && data && group.primary.actionable,
            );
            return (
              <article className="pc-dlq-row" key={group.key}>
                <div className="pc-dlq-row-main">
                  <div className="pc-dlq-job">
                    {data?.sourceJobName ?? "Envelope inválido"}
                  </div>
                  <div className="pc-dlq-meta">
                    <span>{group.items.length} envelope(s)</span>
                    <span>{data?.attempts ?? "—"} tentativa(s)</span>
                    <span>
                      {dateTime(data?.failedAt ?? group.primary.queuedAt)}
                    </span>
                    <span>{schemaSummary(group.items)}</span>
                  </div>
                  {data && (
                    <code title={data.errorFingerprint}>
                      erro {data.errorType} ·{" "}
                      {data.errorFingerprint.slice(0, 12)}
                    </code>
                  )}
                </div>
                <Button
                  size="sm"
                  variant="danger-outline"
                  icon={<Trash2 size={14} />}
                  disabled={!actionable}
                  onClick={() => {
                    setNotice(null);
                    setSelected(group);
                    setCategory("");
                    setReason("");
                    setTypedConfirmation("");
                    discard.reset();
                  }}
                >
                  Resolver sem replay
                </Button>
              </article>
            );
          })}
        </div>
      )}

      {selected && (
        <Modal
          title="Descartar grupo da DLQ"
          subtitle="Ação terminal protegida por superadmin, MFA e escopo congelado"
          icon={<ShieldAlert size={18} />}
          size="md"
          onClose={() => {
            if (!discard.isPending) setSelected(null);
          }}
          footer={
            <>
              <Button
                variant="ghost"
                disabled={discard.isPending}
                onClick={() => setSelected(null)}
              >
                Cancelar
              </Button>
              <Button
                variant="danger"
                icon={<Trash2 size={15} />}
                disabled={!canConfirm}
                onClick={() => discard.mutate()}
              >
                {discard.isPending
                  ? "Registrando resolução…"
                  : "Descartar com auditoria"}
              </Button>
            </>
          }
        >
          <div className="pc-dlq-dialog">
            {previewQuery.isLoading ? (
              <div className="pc-dlq-state" role="status">
                Calculando o escopo autoritativo…
              </div>
            ) : previewQuery.isError ? (
              <div className="pc-dlq-error" role="alert">
                <AlertTriangle size={15} /> {errorMessage(previewQuery.error)}
              </div>
            ) : previewQuery.data ? (
              <ResolutionPreview preview={previewQuery.data} />
            ) : null}
            <div className="pc-dlq-warning">
              <AlertTriangle size={17} />
              <p>
                O número acima vem diretamente do backend. Se o grupo mudar
                antes do envio, a operação será recusada sem remover nada.
              </p>
            </div>
            <Select
              label="Categoria operacional"
              required
              value={category}
              onChange={(event) =>
                setCategory(
                  event.target.value as BackgroundDeadLetterDiscardCategory,
                )
              }
            >
              <option value="">Selecione a causa comprovada</option>
              {Object.entries(categoryLabels).map(([value, label]) => (
                <option value={value} key={value}>
                  {label}
                </option>
              ))}
            </Select>
            <Input
              label="Motivo auditável"
              required
              minLength={8}
              maxLength={200}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Ex.: incompatibilidade de versão durante o deploy, sem falhas após a atualização do worker."
              hint={`${reason.trim().length}/200 caracteres`}
            />
            <Input
              label="Confirmação exata"
              required
              value={typedConfirmation}
              onChange={(event) => setTypedConfirmation(event.target.value)}
              autoComplete="off"
              spellCheck={false}
              hint={
                previewQuery.data
                  ? `Digite exatamente: ${previewQuery.data.confirmation}`
                  : "Aguarde o preview autoritativo."
              }
            />
            {discard.isError && (
              <div className="pc-dlq-error" role="alert">
                <AlertTriangle size={15} /> {errorMessage(discard.error)}
              </div>
            )}
          </div>
        </Modal>
      )}
    </section>
  );
}
