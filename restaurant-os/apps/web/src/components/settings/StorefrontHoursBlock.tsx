import { operatorErrorMessage } from "../../lib/operator-error";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Plus, TriangleAlert, X } from "lucide-react";
import {
  api,
  type StorefrontOpeningException,
  type StorefrontOpeningExceptionInput,
  type StorefrontOpeningHours,
  type StorefrontOpeningWindowInput,
} from "../../lib/api";
import {
  currentBranchDateKey,
  formatDateTime,
  formatDateWithWeekday,
} from "../../ui/formatters";
import { useToast } from "../../ui/components";
import {
  authenticationTransitionPending,
  onAuthenticationTransition,
} from "../../lib/authorization-session";

/**
 * HORARIO DE FUNCIONAMENTO DA LOJA PUBLICA (C1) — a tela que faltava.
 *
 * O backend inteiro existia (grade, excecoes, pausa) sem UM campo na tela, e a
 * consequencia nao era neutra: sem faixa cadastrada a loja cai no fallback de
 * turno do PDV (`branch-opening-hours.ts`) — abre e fecha junto com o CAIXA,
 * que e um horario que nenhum cliente conhece. O aviso de grade vazia abaixo
 * existe por isso, e some sozinho quando a primeira faixa e salva.
 *
 * A GRADE SALVA COM BOTAO, e nao no blur como o resto do painel. O DTO
 * substitui a semana INTEIRA numa transacao (ou a semana nova toda vale, ou a
 * antiga continua) — salvar faixa a faixa no blur mandaria a semana toda a
 * cada campo e transformaria uma digitacao pela metade em grade gravada pela
 * metade. Rascunho local + um salvamento explicito espelha a atomicidade do
 * servidor.
 *
 * `closesAt` MENOR que `opensAt` NAO e erro: e a faixa que atravessa a
 * meia-noite ("18:00 as 02:00"). O servidor nao valida essa ordem de
 * proposito, e validar aqui fecharia todo bar deste sistema.
 */

const openingHoursKey = (branchId: string | null) =>
  ["storefront-opening-hours", branchId] as const;

/** A identidade do pai remonta os editores; abort evita retries com a sessao nova. */
function useHoursLifetimeSignal() {
  const controller = useRef(new AbortController());
  useEffect(() => {
    const active = new AbortController();
    controller.current = active;
    const unsubscribe = onAuthenticationTransition(() => {
      if (authenticationTransitionPending()) controller.current.abort();
    });
    return () => {
      unsubscribe();
      active.abort();
    };
  }, []);
  return controller;
}

/** O MESMO formato do DTO e do CHECK do banco: "HH:MM" em 24 h. */
const HHMM = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

/** Teto do `ReplaceOpeningHoursDto`: 21 = tres faixas por dia. */
const MAX_WINDOWS = 21;

/** Teto do `PauseStorefrontDto.reason` (e o `slice` do servidor). */
const PAUSE_REASON_MAX = 140;

/** Teto do `OpeningExceptionDto.note`. */
const EXCEPTION_NOTE_MAX = 120;

/** Os atalhos de pausa. Todos dentro do teto de 480 min do DTO. */
const PAUSE_PRESETS = [15, 30, 60, 120] as const;

/** Segunda a domingo: a semana como restaurante pensa, nao como `getDay()`. */
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

type DraftWindow = {
  key: string;
  weekday: number;
  opensAt: string;
  closesAt: string;
};

let draftSeq = 0;
function nextKey() {
  draftSeq += 1;
  return `w${draftSeq}`;
}

/**
 * Uma query para os DOIS blocos: mesma chave, um fetch, cache compartilhado.
 * Toda mutacao devolve o retrato completo e o grava com `setQueryData` — a
 * tela nunca costura o proprio estado a partir de respostas parciais.
 */
function useOpeningHours(token: string | null, branchId: string | null) {
  return useQuery({
    queryKey: openingHoursKey(branchId),
    queryFn: ({ signal }) =>
      api.storefront.openingHours(token as string, signal),
    enabled: Boolean(token),
  });
}

type BlockProps = {
  token: string | null;
  canManage: boolean;
  branchId: string | null;
};

/**
 * CARGA QUE FALHOU NAO E CARGA QUE CONTINUA — o mesmo contrato do painel pai:
 * falha aparece como falha, com o motivo do servidor e um botao de repetir.
 */
function HoursFallback({
  title,
  query,
}: {
  title: string;
  query: UseQueryResult<StorefrontOpeningHours, Error>;
}) {
  const { t } = useTranslation();

  if (query.isLoading) {
    return (
      <section className="sfp__block">
        <p className="sfp__loading">{t("settings.storefront.loading")}</p>
      </section>
    );
  }

  // O motivo do servidor (por codigo/frase), nunca "Erro HTTP ... em /path";
  // sem motivo util, o paragrafo de dica nao aparece.
  const detail = query.error ? operatorErrorMessage(query.error, t, "") : null;
  return (
    <section className="sfp__block">
      <div className="sfp__section-head">
        <h4>{title}</h4>
      </div>
      <p className="sfp__failure" role="alert">
        <TriangleAlert size={14} /> {t("settings.storefront.hours.loadFailed")}
      </p>
      {detail ? <p className="sfp__hint">{detail}</p> : null}
      <button
        type="button"
        className="sfp__btn sfp__btn--primary sfp__retry"
        onClick={() => void query.refetch()}
        disabled={query.isFetching}
      >
        {query.isFetching
          ? t("settings.storefront.loading")
          : t("common.retry")}
      </button>
    </section>
  );
}

/** A forma canonica de uma grade, para saber se o rascunho difere do servidor. */
function signatureOf(
  windows: Array<{ weekday: number; opensAt: string; closesAt: string }>,
) {
  return JSON.stringify(
    windows
      .map((window) => [window.weekday, window.opensAt, window.closesAt])
      .sort((a, b) => String(a).localeCompare(String(b))),
  );
}

export function StorefrontHoursBlock({
  token,
  canManage,
  branchId,
}: BlockProps) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const query = useOpeningHours(token, branchId);
  const signal = useHoursLifetimeSignal();
  const queryKey = openingHoursKey(branchId);

  const [draft, setDraft] = useState<DraftWindow[] | null>(null);
  const [attempted, setAttempted] = useState(false);
  const [syncedSignature, setSyncedSignature] = useState<string | null>(null);

  // Re-sincroniza o rascunho quando o SERVIDOR muda (carga inicial, resposta
  // de mutacao, mudanca vinda de outro aparelho) — e so entao: um reset a cada
  // render devolveria o rascunho ao passado no meio da digitacao. E DURANTE o
  // render, nao num efeito: com efeito havia um quadro em que o dado ja
  // existia e o rascunho ainda nao, e a tela desenhava "fechado" nos sete dias
  // com o botao de salvar aceso — um estado que nunca foi verdade.
  const serverWindows = query.data?.windows;
  if (serverWindows) {
    const signature = signatureOf(serverWindows);
    if (syncedSignature !== signature) {
      setSyncedSignature(signature);
      setAttempted(false);
      setDraft(
        serverWindows.map((window) => ({
          key: nextKey(),
          weekday: window.weekday,
          opensAt: window.opensAt,
          closesAt: window.closesAt,
        })),
      );
    }
  }

  const save = useMutation({
    mutationFn: (windows: StorefrontOpeningWindowInput[]) =>
      api.storefront.saveOpeningHours(
        token as string,
        windows,
        signal.current.signal,
      ),
    onSuccess: (snapshot, sent) => {
      if (signal.current.signal.aborted) return;
      queryClient.setQueryData(queryKey, snapshot);
      toast.success(
        sent.length === 0
          ? t("settings.storefront.hours.savedEmpty")
          : t("settings.storefront.hours.saved"),
      );
    },
    onError: (error: unknown) => {
      if (signal.current.signal.aborted) return;
      toast.danger(
        operatorErrorMessage(error, t, t("settings.storefront.saveFailed")),
      );
    },
  });

  const issues = useMemo(() => {
    const map = new Map<
      string,
      { opensAt: boolean; closesAt: boolean; duplicate: boolean }
    >();
    if (!draft) return map;
    const starts = new Map<string, number>();
    for (const window of draft) {
      const startKey = `${window.weekday}:${window.opensAt}`;
      starts.set(startKey, (starts.get(startKey) ?? 0) + 1);
    }
    for (const window of draft) {
      map.set(window.key, {
        opensAt: !HHMM.test(window.opensAt),
        closesAt: !HHMM.test(window.closesAt),
        duplicate:
          HHMM.test(window.opensAt) &&
          (starts.get(`${window.weekday}:${window.opensAt}`) ?? 0) > 1,
      });
    }
    return map;
  }, [draft]);

  if (query.isLoading || query.isError || !query.data) {
    return (
      <HoursFallback
        title={t("settings.storefront.hours.title")}
        query={query}
      />
    );
  }

  const data = query.data;
  const windows = draft ?? [];
  const tooMany = windows.length > MAX_WINDOWS;
  const hasFieldIssue = [...issues.values()].some(
    (issue) => issue.opensAt || issue.closesAt || issue.duplicate,
  );
  const dirty = signatureOf(windows) !== signatureOf(data.windows);

  function patchWindow(
    key: string,
    patch: Partial<Pick<DraftWindow, "opensAt" | "closesAt">>,
  ) {
    setDraft((current) =>
      current
        ? current.map((window) =>
            window.key === key ? { ...window, ...patch } : window,
          )
        : current,
    );
  }

  function submit() {
    if (hasFieldIssue || tooMany) {
      // O clique nao vai a rede: ele acende os erros apontando cada campo.
      setAttempted(true);
      return;
    }
    save.mutate(
      windows.map(({ weekday, opensAt, closesAt }) => ({
        weekday,
        opensAt,
        closesAt,
      })),
    );
  }

  return (
    <section className="sfp__block" aria-labelledby="sfp-hours-title">
      <div className="sfp__section-head">
        <h4 id="sfp-hours-title">{t("settings.storefront.hours.title")}</h4>
        <p className="sfp__hint">{t("settings.storefront.hours.subtitle")}</p>
      </div>

      {/* O aviso mais importante do bloco: grade vazia nao e "sem horario", e
          a loja abrindo e fechando junto com o TURNO DO CAIXA. */}
      {data.windows.length === 0 ? (
        <p className="sfp__note" role="status">
          <TriangleAlert size={14} aria-hidden="true" />
          {t("settings.storefront.hours.emptyWarning")}
        </p>
      ) : null}

      <p className="sfp__hint">
        {t("settings.storefront.hours.timezone", { tz: data.timezone })}{" "}
        {t("settings.storefront.hours.midnightHint")}
      </p>

      <div className="sfp__hours-grid">
        {WEEK_ORDER.map((weekday) => {
          const dayWindows = windows.filter(
            (window) => window.weekday === weekday,
          );
          return (
            <div key={weekday} className="sfp__hours-day">
              <div className="sfp__hours-day-head">
                <span className="sfp__hours-day-name">
                  {t(`settings.storefront.hours.days.${weekday}`)}
                </span>
                <button
                  type="button"
                  className="sfp__btn sfp__btn--ghost"
                  disabled={!canManage || windows.length >= MAX_WINDOWS}
                  onClick={() =>
                    setDraft((current) =>
                      current
                        ? [
                            ...current,
                            {
                              key: nextKey(),
                              weekday,
                              opensAt: "",
                              closesAt: "",
                            },
                          ]
                        : current,
                    )
                  }
                >
                  <Plus size={14} aria-hidden="true" />
                  {t("settings.storefront.hours.addWindow")}
                </button>
              </div>

              {dayWindows.length === 0 ? (
                <p className="sfp__hours-closed">
                  {t("settings.storefront.hours.closedDay")}
                </p>
              ) : (
                <div className="sfp__hours-windows">
                  {dayWindows.map((window) => {
                    const issue = issues.get(window.key);
                    const opensInvalid =
                      Boolean(issue?.opensAt) &&
                      (attempted || window.opensAt !== "");
                    const closesInvalid =
                      Boolean(issue?.closesAt) &&
                      (attempted || window.closesAt !== "");
                    return (
                      <div key={window.key} className="sfp__hours-window">
                        <label className="sfp__hours-time">
                          <span className="sfp__hours-time-label">
                            {t("settings.storefront.hours.opensAt")}
                          </span>
                          <input
                            type="time"
                            className="sfp__control"
                            value={window.opensAt}
                            disabled={!canManage}
                            aria-invalid={
                              opensInvalid || issue?.duplicate || undefined
                            }
                            onChange={(event) =>
                              patchWindow(window.key, {
                                opensAt: event.target.value,
                              })
                            }
                          />
                        </label>
                        <span className="sfp__hours-sep" aria-hidden="true">
                          –
                        </span>
                        <label className="sfp__hours-time">
                          <span className="sfp__hours-time-label">
                            {t("settings.storefront.hours.closesAt")}
                          </span>
                          <input
                            type="time"
                            className="sfp__control"
                            value={window.closesAt}
                            disabled={!canManage}
                            aria-invalid={closesInvalid || undefined}
                            onChange={(event) =>
                              patchWindow(window.key, {
                                closesAt: event.target.value,
                              })
                            }
                          />
                        </label>
                        <button
                          type="button"
                          className="sfp__btn sfp__btn--ghost sfp__btn--icon"
                          disabled={!canManage}
                          aria-label={t(
                            "settings.storefront.hours.removeWindow",
                          )}
                          onClick={() =>
                            setDraft((current) =>
                              current
                                ? current.filter(
                                    (item) => item.key !== window.key,
                                  )
                                : current,
                            )
                          }
                        >
                          <X size={14} aria-hidden="true" />
                        </button>
                        {(opensInvalid || closesInvalid) && (
                          <p className="sfp__field-error" role="alert">
                            {t("settings.storefront.hours.errors.time")}
                          </p>
                        )}
                        {issue?.duplicate ? (
                          <p className="sfp__field-error" role="alert">
                            {t("settings.storefront.hours.errors.duplicate")}
                          </p>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {tooMany ? (
        <p className="sfp__field-error" role="alert">
          {t("settings.storefront.hours.errors.tooMany", { max: MAX_WINDOWS })}
        </p>
      ) : null}

      {dirty ? (
        <button
          type="button"
          className="sfp__btn sfp__btn--primary"
          disabled={!canManage || save.isPending}
          onClick={submit}
        >
          {save.isPending
            ? t("settings.storefront.hours.saving")
            : t("settings.storefront.hours.save")}
        </button>
      ) : null}

      <ExceptionsSection
        token={token}
        canManage={canManage}
        branchId={branchId}
        data={data}
      />
    </section>
  );
}

/**
 * EXCECOES POR DATA — feriado fechado ou um dia em horario especial.
 *
 * Mora dentro do bloco de horarios (e nao num bloco proprio) porque decide a
 * MESMA pergunta da grade — "a loja esta aberta agora?" — so que com
 * precedencia: no dia marcado, a excecao vale e a grade nao.
 */
function ExceptionsSection({
  token,
  canManage,
  branchId,
  data,
}: BlockProps & { data: StorefrontOpeningHours }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const signal = useHoursLifetimeSignal();
  const queryKey = openingHoursKey(branchId);

  const [date, setDate] = useState("");
  const [closed, setClosed] = useState(true);
  const [opensAt, setOpensAt] = useState("");
  const [closesAt, setClosesAt] = useState("");
  const [note, setNote] = useState("");
  const [attempted, setAttempted] = useState(false);

  const upsert = useMutation({
    mutationFn: (exception: StorefrontOpeningExceptionInput) =>
      api.storefront.saveOpeningException(
        token as string,
        exception,
        signal.current.signal,
      ),
    onSuccess: (snapshot) => {
      if (signal.current.signal.aborted) return;
      queryClient.setQueryData(queryKey, snapshot);
      toast.success(t("settings.storefront.hours.exceptions.added"));
      setDate("");
      setClosed(true);
      setOpensAt("");
      setClosesAt("");
      setNote("");
      setAttempted(false);
    },
    onError: (error: unknown) => {
      if (signal.current.signal.aborted) return;
      toast.danger(
        operatorErrorMessage(error, t, t("settings.storefront.saveFailed")),
      );
    },
  });

  const remove = useMutation({
    mutationFn: (exceptionDate: string) =>
      api.storefront.deleteOpeningException(
        token as string,
        exceptionDate,
        signal.current.signal,
      ),
    onSuccess: (snapshot) => {
      if (signal.current.signal.aborted) return;
      queryClient.setQueryData(queryKey, snapshot);
      toast.success(t("settings.storefront.hours.exceptions.removed"));
    },
    onError: (error: unknown) => {
      if (signal.current.signal.aborted) return;
      toast.danger(
        operatorErrorMessage(error, t, t("settings.storefront.saveFailed")),
      );
    },
  });

  const dateMissing = !/^\d{4}-\d{2}-\d{2}$/.test(date);
  // O DTO exige os DOIS horarios quando o dia abre em horario especial.
  const timesMissing = !closed && (!HHMM.test(opensAt) || !HHMM.test(closesAt));

  function submit() {
    if (dateMissing || timesMissing) {
      setAttempted(true);
      return;
    }
    upsert.mutate({
      date,
      closed,
      ...(closed ? {} : { opensAt, closesAt }),
      ...(note.trim() ? { note: note.trim() } : {}),
    });
  }

  return (
    <div className="sfp__exception-form">
      <div className="sfp__section-head sfp__section-head--sub">
        <h5>{t("settings.storefront.hours.exceptions.title")}</h5>
        <p className="sfp__hint">
          {t("settings.storefront.hours.exceptions.hint")}
        </p>
      </div>

      {data.exceptions.length === 0 ? (
        <p className="sfp__hint">
          {t("settings.storefront.hours.exceptions.empty")}
        </p>
      ) : (
        <ul className="sfp__exceptions">
          {data.exceptions.map((exception) => (
            <ExceptionRow
              key={exception.id}
              exception={exception}
              timezone={data.timezone}
              canManage={canManage}
              removing={remove.isPending && remove.variables === exception.date}
              onRemove={() => remove.mutate(exception.date)}
            />
          ))}
        </ul>
      )}

      <div className="sfp__pair">
        <div className="sfp__field">
          <label className="sfp__label" htmlFor="sfp-exception-date">
            {t("settings.storefront.hours.exceptions.dateLabel")}
          </label>
          <input
            id="sfp-exception-date"
            type="date"
            className="sfp__control"
            value={date}
            min={currentBranchDateKey()}
            disabled={!canManage}
            aria-invalid={(attempted && dateMissing) || undefined}
            onChange={(event) => setDate(event.target.value)}
          />
          {attempted && dateMissing ? (
            <p className="sfp__field-error" role="alert">
              {t("settings.storefront.hours.exceptions.errors.date")}
            </p>
          ) : null}
        </div>

        <div className="sfp__field">
          <label className="sfp__label" htmlFor="sfp-exception-note">
            {t("settings.storefront.hours.exceptions.noteLabel")}
          </label>
          <input
            id="sfp-exception-note"
            type="text"
            className="sfp__control"
            value={note}
            maxLength={EXCEPTION_NOTE_MAX}
            disabled={!canManage}
            placeholder={t(
              "settings.storefront.hours.exceptions.notePlaceholder",
            )}
            onChange={(event) => setNote(event.target.value)}
          />
        </div>
      </div>

      <fieldset className="sfp__theme" disabled={!canManage}>
        <legend className="sfp__label">
          {t("settings.storefront.hours.exceptions.kindLabel")}
        </legend>
        <div className="sfp__theme-options">
          <label className="sfp__theme-option">
            <input
              type="radio"
              name="sfp-exception-kind"
              checked={closed}
              onChange={() => setClosed(true)}
            />
            <span>{t("settings.storefront.hours.exceptions.kindClosed")}</span>
          </label>
          <label className="sfp__theme-option">
            <input
              type="radio"
              name="sfp-exception-kind"
              checked={!closed}
              onChange={() => setClosed(false)}
            />
            <span>{t("settings.storefront.hours.exceptions.kindSpecial")}</span>
          </label>
        </div>
      </fieldset>

      {!closed ? (
        <div className="sfp__hours-window">
          <label className="sfp__hours-time">
            <span className="sfp__hours-time-label">
              {t("settings.storefront.hours.opensAt")}
            </span>
            <input
              type="time"
              className="sfp__control"
              value={opensAt}
              disabled={!canManage}
              aria-invalid={(attempted && !HHMM.test(opensAt)) || undefined}
              onChange={(event) => setOpensAt(event.target.value)}
            />
          </label>
          <span className="sfp__hours-sep" aria-hidden="true">
            –
          </span>
          <label className="sfp__hours-time">
            <span className="sfp__hours-time-label">
              {t("settings.storefront.hours.closesAt")}
            </span>
            <input
              type="time"
              className="sfp__control"
              value={closesAt}
              disabled={!canManage}
              aria-invalid={(attempted && !HHMM.test(closesAt)) || undefined}
              onChange={(event) => setClosesAt(event.target.value)}
            />
          </label>
          {attempted && timesMissing ? (
            <p className="sfp__field-error" role="alert">
              {t("settings.storefront.hours.exceptions.errors.times")}
            </p>
          ) : null}
        </div>
      ) : null}

      <button
        type="button"
        className="sfp__btn sfp__btn--ghost"
        disabled={!canManage || upsert.isPending}
        onClick={submit}
      >
        {upsert.isPending
          ? t("settings.storefront.hours.exceptions.adding")
          : t("settings.storefront.hours.exceptions.add")}
      </button>
    </div>
  );
}

function ExceptionRow({
  exception,
  timezone,
  canManage,
  removing,
  onRemove,
}: {
  exception: StorefrontOpeningException;
  timezone: string;
  canManage: boolean;
  removing: boolean;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const when = formatDateWithWeekday(exception.date, timezone);

  return (
    <li className="sfp__exception">
      <div className="sfp__exception-body">
        <span className="sfp__exception-when">
          {when}
          {exception.closed ? (
            <span className="sfp__badge" data-tone="stops">
              {t("settings.storefront.hours.exceptions.closedBadge")}
            </span>
          ) : (
            <span className="sfp__badge">
              {exception.opensAt}–{exception.closesAt}
            </span>
          )}
        </span>
        {exception.note ? (
          <p className="sfp__exception-note">{exception.note}</p>
        ) : null}
      </div>
      <button
        type="button"
        className="sfp__btn sfp__btn--ghost sfp__btn--icon"
        disabled={!canManage || removing}
        aria-label={t("settings.storefront.hours.exceptions.remove", {
          date: when,
        })}
        onClick={onRemove}
      >
        <X size={14} aria-hidden="true" />
      </button>
    </li>
  );
}

/**
 * PAUSA TEMPORARIA — "estamos lotados, volto em 40 min".
 *
 * A pausa EXPIRA SOZINHA (decisao do servidor): nao existe estado "pausada
 * para sempre" que dependa de alguem lembrar de despausar. `minutes: 0` e o
 * reabrir explicito, pelo MESMO endpoint — duas rotas dariam a tela a chance
 * de chamar uma e esquecer a outra.
 *
 * O MOTIVO NAO CHEGA AO CLIENTE. O servidor e explicito nos dois lados
 * (`storefront-admin.service.ts`, `branch-opening-hours.ts`): texto livre de
 * configuracao nao entra na rota anonima, senao o campo viraria publicacao
 * aberta. O hint diz isso — prometer o contrario aqui seria mentir sobre o
 * que o cliente ve.
 */
export function StorefrontPauseBlock({
  token,
  canManage,
  branchId,
}: BlockProps) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const query = useOpeningHours(token, branchId);
  const signal = useHoursLifetimeSignal();
  const queryKey = openingHoursKey(branchId);
  const [reason, setReason] = useState("");

  const pause = useMutation({
    mutationFn: (input: { minutes: number; reason?: string }) =>
      api.storefront.pause(
        token as string,
        input.minutes,
        input.reason,
        signal.current.signal,
      ),
    onSuccess: (snapshot, input) => {
      if (signal.current.signal.aborted) return;
      queryClient.setQueryData(queryKey, snapshot);
      if (input.minutes === 0 || !snapshot.pause) {
        toast.success(t("settings.storefront.pause.resumedToast"));
      } else {
        toast.success(
          t("settings.storefront.pause.pausedToast", {
            until: formatDateTime(snapshot.pause.until, snapshot.timezone),
          }),
        );
      }
      setReason("");
    },
    onError: (error: unknown) => {
      if (signal.current.signal.aborted) return;
      toast.danger(
        operatorErrorMessage(error, t, t("settings.storefront.pause.failed")),
      );
    },
  });

  if (query.isLoading || query.isError || !query.data) {
    return (
      <HoursFallback
        title={t("settings.storefront.pause.title")}
        query={query}
      />
    );
  }

  const data = query.data;
  const paused = data.pause !== null;

  return (
    <section className="sfp__block" aria-labelledby="sfp-pause-title">
      <div className="sfp__section-head">
        <h4 id="sfp-pause-title">{t("settings.storefront.pause.title")}</h4>
        <p className="sfp__hint">{t("settings.storefront.pause.subtitle")}</p>
      </div>

      {data.pause ? (
        <p className="sfp__note" role="status">
          <TriangleAlert size={14} aria-hidden="true" />
          <span>
            {t("settings.storefront.pause.statusPaused", {
              until: formatDateTime(data.pause.until, data.timezone),
            })}
            {data.pause.reason
              ? ` ${t("settings.storefront.pause.reasonShown", {
                  reason: data.pause.reason,
                })}`
              : ""}
          </span>
        </p>
      ) : (
        <p className="sfp__hint" role="status">
          {t("settings.storefront.pause.statusActive")}
        </p>
      )}

      <div className="sfp__field">
        <label className="sfp__label" htmlFor="sfp-pause-reason">
          {t("settings.storefront.pause.reasonLabel")}
        </label>
        <input
          id="sfp-pause-reason"
          type="text"
          className="sfp__control"
          value={reason}
          maxLength={PAUSE_REASON_MAX}
          disabled={!canManage}
          placeholder={t("settings.storefront.pause.reasonPlaceholder")}
          aria-describedby="sfp-pause-reason-hint"
          onChange={(event) => setReason(event.target.value)}
        />
        <p className="sfp__hint" id="sfp-pause-reason-hint">
          {t("settings.storefront.pause.reasonHint")}
        </p>
      </div>

      <div className="sfp__pause-actions">
        {PAUSE_PRESETS.map((minutes) => (
          <button
            key={minutes}
            type="button"
            className="sfp__btn sfp__btn--ghost"
            disabled={!canManage || pause.isPending}
            onClick={() =>
              pause.mutate({
                minutes,
                ...(reason.trim() ? { reason: reason.trim() } : {}),
              })
            }
          >
            {t("settings.storefront.pause.minutes", { minutes })}
          </button>
        ))}
        {paused ? (
          <button
            type="button"
            className="sfp__btn sfp__btn--primary"
            disabled={!canManage || pause.isPending}
            onClick={() => pause.mutate({ minutes: 0 })}
          >
            {t("settings.storefront.pause.resume")}
          </button>
        ) : null}
      </div>
    </section>
  );
}
