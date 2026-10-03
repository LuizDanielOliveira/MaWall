import { operatorErrorMessage } from "../../lib/operator-error";
import { useEffect, useState, type ReactNode } from "react";
import {
  useMutation,
  useQueryClient,
  type UseQueryResult,
} from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  CircleAlert,
  Info,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import {
  api,
  type StorefrontOpeningException,
  type StorefrontOpeningHours,
} from "../../lib/api";
import {
  currentBranchDateKey,
  formatDateWithWeekday,
} from "../../ui/formatters";
import { wallClock } from "../../lib/storefront-availability";
import { WeekTimeline } from "./storefront/hours/WeekTimeline";
import {
  EXCEPTION_NOTE_MAX,
  HHMM,
  MAX_WINDOWS,
  PAUSE_PRESETS,
  PAUSE_REASON_MAX,
  nextKey,
  openingHoursKey,
  useExceptionDraft,
  useHoursLifetimeSignal,
  useOpeningHours,
  useWeekDraft,
  type ExceptionDraft,
  type HoursAccess,
  type WeekDraft,
} from "./storefront-hours-state";

/**
 * HORARIO DE FUNCIONAMENTO DA LOJA PUBLICA (C1) — Semana, Datas especiais e
 * Pausa (SPEC §3.1, D9-D11; redesenho R2).
 *
 * Sem faixa cadastrada a loja cai no fallback de turno do PDV
 * (`branch-opening-hours.ts`) — abre e fecha junto com o CAIXA, um horario
 * que nenhum cliente conhece. O aviso de grade vazia existe por isso.
 *
 * A SEMANA SALVA COM BOTAO ("Salvar semana", no rodape da gaveta). O DTO
 * substitui a semana INTEIRA numa transacao; salvar faixa a faixa mandaria a
 * semana toda a cada campo e gravaria uma digitacao pela metade.
 *
 * `closesAt` MENOR que `opensAt` NAO e erro: e a faixa que atravessa a
 * meia-noite ("18:00 as 02:00"). O servidor nao valida essa ordem de
 * proposito, e validar aqui fecharia todo bar deste sistema.
 *
 * SEM AVISO FLUTUANTE (R2): o resultado de cada gravacao mora no elemento —
 * o rodape diz "Salvo as 19:41" ou o motivo da recusa; a pausa diz "Volta as
 * 20:12" no proprio quadro; uma data removida some da lista.
 *
 * Os rascunhos (semana e nova data) sao HOOKS e moram em
 * `storefront-hours-state.ts`: o painel Horarios os cria e desenha o rodape
 * da gaveta com eles. Sem painel (uso solto), o bloco cria o proprio
 * rascunho e o botao de salvar fica embaixo do formulario.
 */

type BlockProps = HoursAccess;

/**
 * CARGA QUE FALHOU NAO E CARGA QUE CONTINUA — o mesmo contrato do painel pai:
 * falha aparece como falha, com o motivo do servidor e um botao de repetir.
 */
function HoursFallback({
  query,
}: {
  query: UseQueryResult<StorefrontOpeningHours, Error>;
}) {
  const { t } = useTranslation();

  if (query.isLoading) {
    return (
      <p className="sfx-phint" role="status">
        {t("settings.storefront.loading")}
      </p>
    );
  }

  // O motivo do servidor (por codigo/frase), nunca "Erro HTTP ... em /path";
  // sem motivo util, o paragrafo de dica nao aparece.
  const detail = query.error ? operatorErrorMessage(query.error, t, "") : null;
  return (
    <div className="sfx-note sfx-note--bad" role="alert">
      <TriangleAlert size={16} aria-hidden="true" />
      <span className="sfx-note__text">
        <span>{t("settings.storefront.hours.loadFailed")}</span>
        {detail ? <span>{detail}</span> : null}
        <button
          type="button"
          className="sfx-linkbtn"
          onClick={() => void query.refetch()}
          disabled={query.isFetching}
        >
          <RefreshCw size={14} aria-hidden="true" />
          {query.isFetching
            ? t("settings.storefront.loading")
            : t("common.retry")}
        </button>
      </span>
    </div>
  );
}

/**
 * Horarios › Semana (D9) e › Datas especiais (D10) sao duas abas da casa
 * nova; `part` escolhe uma. A pausa (D11) mora no bloco proprio logo abaixo.
 */
export function StorefrontHoursBlock({
  token,
  canManage,
  branchId,
  part,
  week,
  exceptionDraft,
  head,
  now,
}: BlockProps & {
  part: "week" | "exceptions";
  /** Rascunho da semana criado pelo painel (rodape da gaveta). */
  week?: WeekDraft;
  exceptionDraft?: ExceptionDraft;
  /** O selo de situacao acima da linha do tempo. */
  head?: ReactNode;
  now?: Date;
}) {
  const { t } = useTranslation();
  const ownWeek = useWeekDraft({ token, canManage, branchId });
  const ownException = useExceptionDraft({ token, canManage, branchId });
  const query = useOpeningHours(token, branchId);

  if (query.isLoading || query.isError || !query.data) {
    return <HoursFallback query={query} />;
  }

  const data = query.data;
  if (part === "exceptions") {
    return (
      <ExceptionsSection
        token={token}
        canManage={canManage}
        branchId={branchId}
        data={data}
        draft={exceptionDraft ?? ownException}
        inline={!exceptionDraft}
      />
    );
  }

  const draft = week ?? ownWeek;
  return (
    <div className="sfx-part">
      {/* O aviso mais importante do bloco: grade vazia nao e "sem horario", e
          a loja abrindo e fechando junto com o TURNO DO CAIXA. Decide pelo
          estado GRAVADO, nao pelo rascunho em edicao. */}
      {data.windows.length === 0 ? (
        <p className="sfx-note sfx-note--warn" role="status">
          <TriangleAlert size={16} aria-hidden="true" />
          <span>{t("settings.storefront.hours.emptyWarning")}</span>
        </p>
      ) : null}
      <WeekTimeline
        windows={draft.windows}
        timezone={data.timezone}
        now={now ?? new Date()}
        canManage={canManage}
        editing={draft.editing}
        onEdit={draft.setEditing}
        onChange={draft.setWindows}
        issues={draft.issues}
        attempted={draft.attempted}
        maxWindows={MAX_WINDOWS}
        head={head}
        newKey={nextKey}
      />
      {draft.tooMany ? (
        <p className="sfx-field__error" role="alert">
          <CircleAlert size={15} aria-hidden="true" />
          <span>
            {t("settings.storefront.hours.errors.tooMany", {
              max: MAX_WINDOWS,
            })}
          </span>
        </p>
      ) : null}
      {!week ? (
        <div className="sfx-inline-save">
          {draft.error ? (
            <p className="sfx-field__error" role="alert">
              <CircleAlert size={15} aria-hidden="true" />
              <span>{draft.error}</span>
            </p>
          ) : null}
          <button
            type="button"
            className="sfx-btn sfx-btn--primary"
            disabled={!canManage || !draft.dirty || draft.saving}
            onClick={draft.save}
          >
            {draft.saving
              ? t("settings.storefront.hours.saving")
              : t("storefrontV5.ops.horarios.saveWeek")}
          </button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * EXCECOES POR DATA — feriado fechado ou um dia em horario especial. No dia
 * marcado, a excecao vale e a grade nao.
 */
function ExceptionsSection({
  token,
  canManage,
  branchId,
  data,
  draft,
  inline,
}: BlockProps & {
  data: StorefrontOpeningHours;
  draft: ExceptionDraft;
  inline: boolean;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const signal = useHoursLifetimeSignal();
  const queryKey = openingHoursKey(branchId);
  const [removeError, setRemoveError] = useState<string | null>(null);

  const remove = useMutation({
    mutationFn: (exceptionDate: string) =>
      api.storefront.deleteOpeningException(
        token as string,
        exceptionDate,
        signal.current.signal,
      ),
    onMutate: () => setRemoveError(null),
    onSuccess: (snapshot) => {
      if (signal.current.signal.aborted) return;
      queryClient.setQueryData(queryKey, snapshot);
    },
    onError: (failure: unknown) => {
      if (signal.current.signal.aborted) return;
      setRemoveError(
        operatorErrorMessage(failure, t, t("settings.storefront.saveFailed")),
      );
    },
  });

  return (
    <div className="sfx-part">
      <section className="sfx-psec">
        <h4 className="sfx-psec__title">
          {t("storefrontV5.ops.horarios.upcoming")}
        </h4>
        {data.exceptions.length === 0 ? (
          <p className="sfx-phint">
            {t("settings.storefront.hours.exceptions.empty")}
          </p>
        ) : (
          <ul className="sfx-list">
            {data.exceptions.map((exception) => (
              <ExceptionRow
                key={exception.id}
                exception={exception}
                timezone={data.timezone}
                canManage={canManage}
                removing={
                  remove.isPending && remove.variables === exception.date
                }
                onRemove={() => remove.mutate(exception.date)}
              />
            ))}
          </ul>
        )}
        {removeError ? (
          <p className="sfx-field__error" role="alert">
            <CircleAlert size={15} aria-hidden="true" />
            <span>{removeError}</span>
          </p>
        ) : null}
      </section>

      <section className="sfx-psec">
        <h4 className="sfx-psec__title">
          {t("storefrontV5.ops.horarios.newDate")}
        </h4>
        <div className="sfx-row2">
          <div
            className={`sfx-field${draft.attempted && draft.dateMissing ? " is-error" : ""}`}
          >
            <label className="sfx-field__label" htmlFor="sfp-exception-date">
              {t("settings.storefront.hours.exceptions.dateLabel")}
            </label>
            <div className="sfx-inp">
              <input
                id="sfp-exception-date"
                type="date"
                value={draft.date}
                min={currentBranchDateKey()}
                disabled={!canManage}
                aria-invalid={
                  (draft.attempted && draft.dateMissing) || undefined
                }
                onChange={(event) => draft.setDate(event.target.value)}
              />
            </div>
            {draft.attempted && draft.dateMissing ? (
              <p className="sfx-field__error" role="alert">
                <CircleAlert size={15} aria-hidden="true" />
                <span>
                  {t("settings.storefront.hours.exceptions.errors.date")}
                </span>
              </p>
            ) : null}
          </div>
          <div className="sfx-field">
            <label className="sfx-field__label" htmlFor="sfp-exception-note">
              {t("settings.storefront.hours.exceptions.noteLabel")}
            </label>
            <div className="sfx-inp">
              <input
                id="sfp-exception-note"
                type="text"
                value={draft.note}
                maxLength={EXCEPTION_NOTE_MAX}
                disabled={!canManage}
                placeholder={t(
                  "settings.storefront.hours.exceptions.notePlaceholder",
                )}
                onChange={(event) => draft.setNote(event.target.value)}
              />
            </div>
          </div>
        </div>
        <div
          className="sfx-seg"
          role="radiogroup"
          aria-label={t("settings.storefront.hours.exceptions.kindLabel")}
        >
          {[true, false].map((value) => (
            <button
              key={String(value)}
              type="button"
              role="radio"
              aria-checked={draft.closed === value}
              disabled={!canManage}
              onClick={() => draft.setClosed(value)}
            >
              {t(
                value
                  ? "settings.storefront.hours.exceptions.kindClosed"
                  : "settings.storefront.hours.exceptions.kindSpecial",
              )}
            </button>
          ))}
        </div>
        {!draft.closed ? (
          <div className="sfx-row2">
            {(["opensAt", "closesAt"] as const).map((key) => (
              <div className="sfx-field" key={key}>
                <label
                  className="sfx-field__label"
                  htmlFor={`sfh-exception-${key}`}
                >
                  {t(`settings.storefront.hours.${key}`)}
                </label>
                <div className="sfx-inp">
                  <input
                    id={`sfh-exception-${key}`}
                    type="time"
                    value={key === "opensAt" ? draft.opensAt : draft.closesAt}
                    disabled={!canManage}
                    aria-invalid={
                      (draft.attempted &&
                        !HHMM.test(
                          key === "opensAt" ? draft.opensAt : draft.closesAt,
                        )) ||
                      undefined
                    }
                    onChange={(event) =>
                      key === "opensAt"
                        ? draft.setOpensAt(event.target.value)
                        : draft.setClosesAt(event.target.value)
                    }
                  />
                </div>
              </div>
            ))}
          </div>
        ) : null}
        {draft.attempted && draft.timesMissing ? (
          <p className="sfx-field__error" role="alert">
            <CircleAlert size={15} aria-hidden="true" />
            <span>
              {t("settings.storefront.hours.exceptions.errors.times")}
            </span>
          </p>
        ) : null}
        <p className="sfx-field__hint">
          {t("settings.storefront.hours.exceptions.hint")}
        </p>
      </section>
      {inline ? (
        <div className="sfx-inline-save">
          {draft.error ? (
            <p className="sfx-field__error" role="alert">
              <CircleAlert size={15} aria-hidden="true" />
              <span>{draft.error}</span>
            </p>
          ) : null}
          <button
            type="button"
            className="sfx-btn sfx-btn--primary"
            disabled={!canManage || draft.saving}
            onClick={draft.save}
          >
            <Plus size={16} aria-hidden="true" />
            {draft.saving
              ? t("settings.storefront.hours.exceptions.adding")
              : t("storefrontV5.ops.horarios.addDate")}
          </button>
        </div>
      ) : null}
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
  const { t, i18n } = useTranslation();
  const when = formatDateWithWeekday(exception.date, timezone);
  const day = exception.date.slice(8, 10);
  const month = new Intl.DateTimeFormat(i18n.language, {
    month: "short",
    timeZone: "UTC",
  }).format(new Date(`${exception.date.slice(0, 10)}T12:00:00Z`));
  return (
    <li className="sfx-li sfx-li--static">
      <span className="sfx-datechip" aria-hidden="true">
        <b>{day}</b>
        {month.replace(".", "")}
      </span>
      <span className="sfx-li__t">
        <b>{exception.note || when}</b>
        <small>
          {exception.note ? `${when} · ` : ""}
          {exception.closed
            ? t("settings.storefront.hours.exceptions.closedBadge")
            : t("storefrontV5.ops.horarios.specialHours", {
                opens: exception.opensAt,
                closes: exception.closesAt,
              })}
        </small>
      </span>
      <button
        type="button"
        className="sfx-btn sfx-btn--ghost sfx-btn--icon"
        disabled={!canManage || removing}
        aria-label={t("settings.storefront.hours.exceptions.remove", {
          date: when,
        })}
        onClick={onRemove}
      >
        <Trash2 size={16} aria-hidden="true" />
      </button>
    </li>
  );
}

/**
 * PAUSA TEMPORARIA — "estamos lotados, volto em 40 min". A MESMA pausa do
 * Inicio: mexer aqui ou la da no mesmo.
 *
 * A pausa EXPIRA SOZINHA (decisao do servidor): nao existe estado "pausada
 * para sempre" que dependa de alguem lembrar de despausar. `minutes: 0` e o
 * reabrir explicito, pelo MESMO endpoint — duas rotas dariam a tela a chance
 * de chamar uma e esquecer a outra.
 *
 * O MOTIVO NAO CHEGA AO CLIENTE: texto livre de configuracao nao entra na
 * rota anonima, senao o campo viraria publicacao aberta. A frase diz isso.
 */
export function StorefrontPauseBlock({
  token,
  canManage,
  branchId,
}: BlockProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const query = useOpeningHours(token, branchId);
  const signal = useHoursLifetimeSignal();
  const queryKey = openingHoursKey(branchId);
  const [reason, setReason] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const pause = useMutation({
    mutationFn: (input: { minutes: number; reason?: string }) =>
      api.storefront.pause(
        token as string,
        input.minutes,
        input.reason,
        signal.current.signal,
      ),
    onMutate: () => setFailure(null),
    onSuccess: (snapshot) => {
      if (signal.current.signal.aborted) return;
      queryClient.setQueryData(queryKey, snapshot);
      setReason("");
    },
    onError: (error: unknown) => {
      if (signal.current.signal.aborted) return;
      setFailure(
        operatorErrorMessage(error, t, t("settings.storefront.pause.failed")),
      );
    },
  });

  if (query.isLoading || query.isError || !query.data) {
    return <HoursFallback query={query} />;
  }

  const data = query.data;
  const until = data.pause ? new Date(data.pause.until) : null;
  const left = until
    ? Math.max(0, Math.round((until.getTime() - now) / 60_000))
    : 0;

  return (
    <div className="sfx-part">
      <p className="sfx-note">
        <Info size={16} aria-hidden="true" />
        <span>{t("storefrontV5.ops.horarios.pauseSame")}</span>
      </p>
      {until && data.pause ? (
        <div className="sfx-paused" role="status">
          <div className="sfx-paused__line">
            <span className="sfx-paused__big">
              {t("storefrontV5.ops.horarios.backAt", {
                time: wallClock(until, data.timezone),
              })}
            </span>
            <span className="sfx-paused__left">
              {t("storefrontV5.ops.horarios.leftMinutes", { count: left })}
            </span>
          </div>
          <span className="sfx-field__hint">
            {data.pause.reason
              ? t("storefrontV5.ops.horarios.reasonShown", {
                  reason: data.pause.reason,
                })
              : t("storefrontV5.ops.horarios.noReason")}
          </span>
          <div className="sfx-paused__row" data-pause-actions="">
            <button
              type="button"
              className="sfx-btn sfx-btn--primary"
              disabled={!canManage || pause.isPending}
              onClick={() => pause.mutate({ minutes: 0 })}
            >
              <Play size={16} aria-hidden="true" />
              {t("settings.storefront.pause.resume")}
            </button>
            <button
              type="button"
              className="sfx-btn"
              disabled={!canManage || pause.isPending || left + 15 > 480}
              onClick={() => pause.mutate({ minutes: left + 15 })}
            >
              <Plus size={16} aria-hidden="true" />
              {t("storefrontV5.ops.horarios.plus15")}
            </button>
          </div>
        </div>
      ) : (
        <>
          <p className="sfx-phint" role="status">
            {t("storefrontV5.ops.horarios.notPaused")}
          </p>
          <div className="sfx-field">
            <label className="sfx-field__label" htmlFor="sfp-pause-reason">
              {t("settings.storefront.pause.reasonLabel")}
            </label>
            <div className="sfx-inp">
              <input
                id="sfp-pause-reason"
                type="text"
                value={reason}
                maxLength={PAUSE_REASON_MAX}
                disabled={!canManage}
                placeholder={t("settings.storefront.pause.reasonPlaceholder")}
                aria-describedby="sfp-pause-reason-hint"
                onChange={(event) => setReason(event.target.value)}
              />
            </div>
            <p className="sfx-field__hint" id="sfp-pause-reason-hint">
              {t("settings.storefront.pause.reasonHint")}
            </p>
          </div>
          <div className="sfx-pausegrid" data-pause-actions="">
            {PAUSE_PRESETS.map((minutes) => (
              <button
                key={minutes}
                type="button"
                className="sfx-pausebtn"
                disabled={!canManage || pause.isPending}
                onClick={() =>
                  pause.mutate({
                    minutes,
                    ...(reason.trim() ? { reason: reason.trim() } : {}),
                  })
                }
              >
                <Pause size={16} aria-hidden="true" />
                <b>
                  {minutes >= 60
                    ? t("storefrontV5.ops.horarios.hours", {
                        count: minutes / 60,
                      })
                    : t("storefrontV5.ops.horarios.minutesShort", {
                        count: minutes,
                      })}
                </b>
              </button>
            ))}
          </div>
          <p className="sfx-field__hint">
            {t("storefrontV5.ops.horarios.pauseHint")}
          </p>
        </>
      )}
      {failure ? (
        <p className="sfx-field__error" role="alert">
          <CircleAlert size={15} aria-hidden="true" />
          <span>{failure}</span>
        </p>
      ) : null}
    </div>
  );
}
