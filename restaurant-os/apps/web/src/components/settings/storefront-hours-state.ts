import { useEffect, useMemo, useRef, useState } from "react";
import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  api,
  type StorefrontOpeningExceptionInput,
  type StorefrontOpeningHours,
  type StorefrontOpeningWindowInput,
} from "../../lib/api";
import {
  authenticationTransitionPending,
  onAuthenticationTransition,
} from "../../lib/authorization-session";
import { operatorErrorMessage } from "../../lib/operator-error";
import type { DraftWindow, WindowIssue } from "./storefront/hours/WeekTimeline";

/**
 * O ESTADO DO HORARIO DA LOJA (C1, R2 Onda 1): a query compartilhada, os
 * tetos dos DTOs e os dois rascunhos (semana e data especial).
 *
 * Mora fora de `StorefrontHoursBlock.tsx` porque o painel Horarios cria os
 * rascunhos e desenha o rodape da gaveta com eles, e um arquivo de componente
 * que tambem exporta ganchos quebra o recarregamento a quente
 * (`react-refresh/only-export-components`, regra bloqueante do lint). O
 * contrato de horario le os dois arquivos juntos: os tetos continuam presos
 * aos DTOs, so mudaram de casa.
 */

/** Quem pode ler e gravar o horario: a sessao, a permissao e a filial. */
export type HoursAccess = {
  token: string | null;
  canManage: boolean;
  branchId: string | null;
};

export const openingHoursKey = (branchId: string | null) =>
  ["storefront-opening-hours", branchId] as const;

/** A identidade do pai remonta os editores; abort evita retries com a sessao nova. */
export function useHoursLifetimeSignal() {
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
export const HHMM = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

/** Teto do `ReplaceOpeningHoursDto`: 21 = tres faixas por dia. */
export const MAX_WINDOWS = 21;

/** Teto do `PauseStorefrontDto.reason` (e o `slice` do servidor). */
export const PAUSE_REASON_MAX = 140;

/** Teto do `OpeningExceptionDto.note`. */
export const EXCEPTION_NOTE_MAX = 120;

/** Os atalhos de pausa. Todos dentro do teto de 480 min do DTO. */
export const PAUSE_PRESETS = [15, 30, 60, 120] as const;

let draftSeq = 0;
export function nextKey() {
  draftSeq += 1;
  return `w${draftSeq}`;
}

/**
 * Uma query para os TRES editores: mesma chave, um fetch, cache compartilhado.
 * Toda mutacao devolve o retrato completo e o grava com `setQueryData` — a
 * tela nunca costura o proprio estado a partir de respostas parciais.
 */
export function useOpeningHours(token: string | null, branchId: string | null) {
  return useQuery({
    queryKey: openingHoursKey(branchId),
    queryFn: ({ signal }) =>
      api.storefront.openingHours(token as string, signal),
    enabled: Boolean(token),
  });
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

export type WeekDraft = {
  query: UseQueryResult<StorefrontOpeningHours, Error>;
  windows: DraftWindow[];
  setWindows: (next: DraftWindow[]) => void;
  issues: Map<string, WindowIssue>;
  attempted: boolean;
  dirty: boolean;
  /** Algum campo ou o total impede salvar (o clique acende os erros). */
  blocked: boolean;
  tooMany: boolean;
  saving: boolean;
  error: string | null;
  savedAt: number | null;
  editing: number | null;
  setEditing: (weekday: number | null) => void;
  save: () => void;
  discard: () => void;
};

/** O rascunho da semana inteira (D9): um PUT so, pelo botao. */
export function useWeekDraft({
  token,
  canManage,
  branchId,
}: HoursAccess): WeekDraft {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const query = useOpeningHours(token, branchId);
  const signal = useHoursLifetimeSignal();
  const queryKey = openingHoursKey(branchId);
  const [draft, setDraft] = useState<DraftWindow[] | null>(null);
  const [attempted, setAttempted] = useState(false);
  const [syncedSignature, setSyncedSignature] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<number | null>(null);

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
    onMutate: () => setError(null),
    onSuccess: (snapshot) => {
      if (signal.current.signal.aborted) return;
      queryClient.setQueryData(queryKey, snapshot);
      setSavedAt(Date.now());
      setEditing(null);
    },
    onError: (failure: unknown) => {
      if (signal.current.signal.aborted) return;
      setError(
        operatorErrorMessage(failure, t, t("settings.storefront.saveFailed")),
      );
    },
  });

  const windows = useMemo(() => draft ?? [], [draft]);
  const issues = useMemo(() => {
    const map = new Map<string, WindowIssue>();
    const starts = new Map<string, number>();
    for (const window of windows) {
      const startKey = `${window.weekday}:${window.opensAt}`;
      starts.set(startKey, (starts.get(startKey) ?? 0) + 1);
    }
    for (const window of windows) {
      map.set(window.key, {
        opensAt: !HHMM.test(window.opensAt),
        closesAt: !HHMM.test(window.closesAt),
        duplicate:
          HHMM.test(window.opensAt) &&
          (starts.get(`${window.weekday}:${window.opensAt}`) ?? 0) > 1,
      });
    }
    return map;
  }, [windows]);
  const tooMany = windows.length > MAX_WINDOWS;
  const hasFieldIssue = [...issues.values()].some(
    (issue) => issue.opensAt || issue.closesAt || issue.duplicate,
  );
  const dirty = query.data
    ? signatureOf(windows) !== signatureOf(query.data.windows)
    : false;

  return {
    query,
    windows,
    setWindows: (next) => {
      setDraft(next);
      setError(null);
    },
    issues,
    attempted,
    dirty,
    blocked: hasFieldIssue || tooMany,
    tooMany,
    saving: save.isPending,
    error,
    savedAt,
    editing,
    setEditing,
    save: () => {
      if (!canManage || save.isPending) return;
      if (hasFieldIssue || tooMany) {
        // O clique nao vai a rede: ele acende os erros apontando cada campo,
        // e abre o primeiro dia com problema.
        setAttempted(true);
        const firstBad = windows.find((window) => {
          const issue = issues.get(window.key);
          return issue && (issue.opensAt || issue.closesAt || issue.duplicate);
        });
        if (firstBad) setEditing(firstBad.weekday);
        return;
      }
      save.mutate(
        windows.map(({ weekday, opensAt, closesAt }) => ({
          weekday,
          opensAt,
          closesAt,
        })),
      );
    },
    discard: () => {
      setSyncedSignature(null);
      setAttempted(false);
      setEditing(null);
      setError(null);
    },
  };
}

export type ExceptionDraft = {
  date: string;
  setDate: (value: string) => void;
  closed: boolean;
  setClosed: (value: boolean) => void;
  opensAt: string;
  setOpensAt: (value: string) => void;
  closesAt: string;
  setClosesAt: (value: string) => void;
  note: string;
  setNote: (value: string) => void;
  attempted: boolean;
  dateMissing: boolean;
  timesMissing: boolean;
  dirty: boolean;
  saving: boolean;
  error: string | null;
  savedAt: number | null;
  save: () => void;
  discard: () => void;
};

/** O rascunho de UMA data especial (D10): "Adicionar data" grava. */
export function useExceptionDraft({
  token,
  canManage,
  branchId,
}: HoursAccess): ExceptionDraft {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const signal = useHoursLifetimeSignal();
  const queryKey = openingHoursKey(branchId);
  const [date, setDate] = useState("");
  const [closed, setClosed] = useState(true);
  const [opensAt, setOpensAt] = useState("");
  const [closesAt, setClosesAt] = useState("");
  const [note, setNote] = useState("");
  const [attempted, setAttempted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const reset = () => {
    setDate("");
    setClosed(true);
    setOpensAt("");
    setClosesAt("");
    setNote("");
    setAttempted(false);
    setError(null);
  };

  const upsert = useMutation({
    mutationFn: (exception: StorefrontOpeningExceptionInput) =>
      api.storefront.saveOpeningException(
        token as string,
        exception,
        signal.current.signal,
      ),
    onMutate: () => setError(null),
    onSuccess: (snapshot) => {
      if (signal.current.signal.aborted) return;
      queryClient.setQueryData(queryKey, snapshot);
      reset();
      setSavedAt(Date.now());
    },
    onError: (failure: unknown) => {
      if (signal.current.signal.aborted) return;
      setError(
        operatorErrorMessage(failure, t, t("settings.storefront.saveFailed")),
      );
    },
  });

  const dateMissing = !/^\d{4}-\d{2}-\d{2}$/.test(date);
  // O DTO exige os DOIS horarios quando o dia abre em horario especial.
  const timesMissing = !closed && (!HHMM.test(opensAt) || !HHMM.test(closesAt));
  const dirty = Boolean(date || note.trim() || !closed || opensAt || closesAt);

  return {
    date,
    setDate,
    closed,
    setClosed,
    opensAt,
    setOpensAt,
    closesAt,
    setClosesAt,
    note,
    setNote,
    attempted,
    dateMissing,
    timesMissing,
    dirty,
    saving: upsert.isPending,
    error,
    savedAt,
    save: () => {
      if (!canManage || upsert.isPending) return;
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
    },
    discard: reset,
  };
}
