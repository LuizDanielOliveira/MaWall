import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type Dispatch,
  type SetStateAction,
} from "react";
import { useTranslation } from "react-i18next";
import { api, type BranchSettings } from "../../../lib/api";
import { operatorErrorMessage } from "../../../lib/operator-error";
import {
  deriveRemoteDataState,
  isRemoteAuthorityKnown,
  type RemoteDataState,
} from "../../../lib/remote-data-state";
import {
  acknowledgeSettingsDraftSave,
  type SettingsEditSession,
} from "../../../lib/settings-draft-session";
import {
  changedSettingKeys,
  numberFieldProblem,
  settingsRuleViolations,
} from "../../../lib/settings-cross-rules";
import { useOnlineStatus } from "../../remote-data/use-online-status";
import type { KitFieldState } from "./kit-fields";
import {
  kitFreshSaves,
  kitMemoryIsCurrent,
  kitRecordSave,
  kitSubscribeWrites,
  kitTabMemory,
  kitUpdateWrites,
  type KitTabMemory,
} from "./kit-session";
import type { KitRemote } from "./kit-types";

/*
 * O MOTOR DE GRAVACAO DAS CONFIGURACOES DA FILIAL, PARA AS ABAS DO KIT.
 *
 * A leitura e a escrita sao as do formulario generico (`SettingsPanel` em
 * `SettingsCenter.tsx`), linha por linha — so a SAIDA muda: em vez de uma
 * barra "Alteracoes nao salvas" com Salvar/Descartar, cada escolha grava no
 * proprio campo e o estado volta por campo ("Salvando..." -> "Salvo as
 * 19:41" -> o motivo da recusa).
 *
 *  - mesma consulta `["branch-settings"]`, a cada 150 s so com a aba visivel
 *    (W/2 do `staleAfterMs` de 5 min);
 *  - mesma chave de gravacao `["branch-settings-save"]`: um PATCH so por vez,
 *    mesmo que a aba ou a secao tenham sido remontadas no meio;
 *  - a resposta de outra identidade (filial/sessao trocada) nunca entra no
 *    cache atual (`isCurrentContext`);
 *  - salvar invalida `["branch-regionalization"]` — e ela que formata dinheiro,
 *    data e idioma em TODAS as telas — e `["settings"]`;
 *  - o rascunho das OUTRAS secoes (armazem de `lib/settings-draft-session`)
 *    e reconhecido pela gravacao (`acknowledgeSettingsDraftSave`), como antes;
 *  - o que o formulario generico barrava ANTES do PATCH continua barrado
 *    antes do PATCH: numero vazio ou fora do limite e as regras cruzadas do
 *    servidor (`lib/settings-cross-rules`). A recusa aparece no campo;
 *  - "Tentar de novo" reenvia o que a pessoa PEDIU (e nao o valor gravado,
 *    que o motor responderia "nada mudou");
 *  - a hora de cada gravacao aceita fica na memoria da aba, fora da arvore
 *    (`kit-session`): a remontagem da troca de regiao nao apaga o "Salvo as".
 */
export type BranchSettingsEngine = {
  data: BranchSettings | undefined;
  state: RemoteDataState;
  updatedAt: number;
  refetch: () => Promise<unknown>;
  /** A leitura vale como autoridade (nem velha, nem carregando). */
  authorityKnown: boolean;
  /** Pode alterar: permissao E leitura confirmada (gravando ou nao). */
  editable: boolean;
  /** Pode gravar agora: `editable` E nada gravando. */
  writable: boolean;
  saving: boolean;
  fields: Partial<Record<keyof BranchSettings, KitFieldState>>;
  lastSavedAt: number | null;
  failure: string | null;
  commit: (patch: Partial<BranchSettings>) => Promise<boolean>;
  /** Reenvia o ultimo pedido recusado deste campo. */
  retry: (field: keyof BranchSettings) => Promise<boolean>;
  /** Descartar uma tarefa limpa apenas as recusas dos campos dela. */
  clearErrors: (fields: readonly (keyof BranchSettings)[]) => void;
  /** O estado da leitura, para a casca desenhar (`KitShell remote`). */
  remote: KitRemote;
};

/** O que o motor precisa saber de um campo para barrar antes do PATCH. */
export type BranchFieldRule = {
  type: "toggle" | "number" | "select" | "text";
  min?: number;
  max?: number;
};

export function useBranchSettingsEngine({
  token,
  canView,
  canManage,
  onSessionChange,
  onRemoteStateChange,
  sessionScope,
  tab = "branch",
  fieldOf,
  surface,
}: {
  token: string;
  canView: boolean;
  canManage: boolean;
  onSessionChange: Dispatch<SetStateAction<SettingsEditSession | null>>;
  onRemoteStateChange?: (state: RemoteDataState, updatedAt: number) => void;
  /** A identidade da sessao: a mesma que guarda o rascunho fora da arvore. */
  sessionScope?: string | null;
  /** O id da aba do kit (a memoria e por aba). */
  tab?: string;
  /** Limites e tipo de cada campo (de `settings.config`), para validar. */
  fieldOf?: (key: keyof BranchSettings) => BranchFieldRule | undefined;
  /** O nome da superficie na fronteira de leitura (diagnostico). */
  surface?: string;
}): BranchSettingsEngine {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const online = useOnlineStatus();
  const memoryContext = useMemo(
    () => ({ token, memory: kitTabMemory(sessionScope, tab) }),
    // Sem scope (historias/testes), token ainda delimita o estado local.
    // Na aplicacao o scope inclui a epoca e o token de cookie e constante.
    [sessionScope, tab, token],
  );
  const memory = memoryContext.memory;
  const subscribeWrites = useCallback(
    (listener: () => void) => kitSubscribeWrites(memory, listener),
    [memory],
  );
  const readWrites = useCallback(() => memory.writes, [memory]);
  const writes = useSyncExternalStore(subscribeWrites, readWrites, readWrites);
  const fresh = kitFreshSaves(memory, Date.now());
  const fields: BranchSettingsEngine["fields"] = {};
  for (const [field, at] of Object.entries(fresh.fields))
    fields[field as keyof BranchSettings] = { state: "saved", savedAt: at };
  Object.assign(fields, writes.fields);
  const lastSavedAt = fresh.lastSavedAt;
  const failure =
    Object.values(writes.fields).find((field) => field?.state === "error")
      ?.message ?? null;
  const clearErrors = useCallback(
    (keys: readonly (keyof BranchSettings)[]) => {
      kitUpdateWrites(memory, (current) => {
        const next = {
          fields: { ...current.fields },
          requested: { ...current.requested },
        };
        for (const key of keys) {
          if (next.fields[key]?.state !== "error") continue;
          delete next.fields[key];
          delete next.requested[key];
        }
        return next;
      });
    },
    [memory],
  );

  const activeSaveContext = useRef<{
    token: string;
    applyDraft: Dispatch<SetStateAction<SettingsEditSession | null>>;
  } | null>({ token, applyDraft: onSessionChange });
  activeSaveContext.current = { token, applyDraft: onSessionChange };
  useEffect(() => {
    activeSaveContext.current = { token, applyDraft: onSessionChange };
    return () => {
      activeSaveContext.current = null;
    };
  }, [token, onSessionChange]);

  const query = useQuery({
    queryKey: ["branch-settings"],
    queryFn: () => api.branchSettings(token),
    enabled: canView,
    refetchInterval: 150_000,
    refetchIntervalInBackground: false,
  });
  const data = canView ? query.data : undefined;
  const state = deriveRemoteDataState({
    signals: [query],
    hasData: data !== undefined,
    isEmpty: false,
    online,
    staleAfterMs: 5 * 60_000,
  });
  const authorityKnown = data !== undefined && isRemoteAuthorityKnown(state);

  useEffect(() => {
    if (canView) onRemoteStateChange?.(state, query.dataUpdatedAt);
  }, [canView, onRemoteStateChange, query.dataUpdatedAt, state]);

  const save = useMutation({
    mutationKey: ["branch-settings-save"],
    mutationFn: (submission: {
      payload: Partial<BranchSettings>;
      requested: Partial<BranchSettings>;
      request: () => Promise<BranchSettings>;
      isCurrentContext: () => boolean;
      applyDraft: Dispatch<SetStateAction<SettingsEditSession | null>>;
      memory: KitTabMemory;
      identity: string | KitTabMemory;
    }) => submission.request(),
    onSuccess: (updated, submission) => {
      if (submission.isCurrentContext()) {
        queryClient.setQueryData(["branch-settings"], updated);
      } else {
        void queryClient.invalidateQueries({ queryKey: ["branch-settings"] });
      }
      void queryClient.invalidateQueries({
        queryKey: ["branch-regionalization"],
      });
      void queryClient.invalidateQueries({ queryKey: ["settings"] });
      // Um campo pedido ja pode estar igual no servidor e, portanto, nao ir
      // no PATCH. Reconhece-lo so se a resposta ainda confirmar esse valor;
      // outra tarefa, ou um valor concorrente diferente, continua rascunho.
      const acknowledged = { ...submission.payload };
      for (const key of Object.keys(
        submission.requested,
      ) as (keyof BranchSettings)[]) {
        if (Object.is(submission.requested[key], updated[key]))
          (acknowledged as Record<string, unknown>)[key] =
            submission.requested[key];
      }
      submission.applyDraft((current) =>
        acknowledgeSettingsDraftSave(current, acknowledged, updated),
      );
    },
  });
  // A barreira e global: duas abas nunca mandam PATCH simultaneo nem
  // sobrescrevem o cache/baseline numa ordem diferente da ordem de escrita.
  // A observacao reativa tambem trava a montagem que voltou no meio do PATCH.
  const identity = sessionScope ?? memory;
  const subscribeMutations = useCallback(
    (listener: () => void) =>
      queryClient.getMutationCache().subscribe(listener),
    [queryClient],
  );
  const readPending = useCallback(
    () => queryClient.isMutating({ mutationKey: ["branch-settings-save"] }),
    [queryClient],
  );
  const readOwnPending = useCallback(
    () =>
      queryClient.isMutating({
        mutationKey: ["branch-settings-save"],
        predicate: (mutation) =>
          (
            mutation.state.variables as
              { identity?: string | KitTabMemory } | undefined
          )?.identity === identity,
      }),
    [identity, queryClient],
  );
  const pendingSaves = useSyncExternalStore(
    subscribeMutations,
    readPending,
    readPending,
  );
  const ownPendingSaves = useSyncExternalStore(
    subscribeMutations,
    readOwnPending,
    readOwnPending,
  );
  const saving =
    ownPendingSaves > 0 ||
    Object.values(writes.fields).some((field) => field?.state === "saving");
  const editable = canManage && authorityKnown;
  const writable = editable && !saving && pendingSaves === 0;

  const commit = useCallback(
    async (requested: Partial<BranchSettings>) => {
      // Revalidar no gesto: dois cliques podem acontecer antes do novo render.
      if (
        !writable ||
        !data ||
        queryClient.isMutating({ mutationKey: ["branch-settings-save"] }) > 0
      )
        return false;
      // Sem rede quando nada mudou: so vai no PATCH o que difere do gravado
      // (a mesma comparacao do rascunho, `changedSettingKeys`).
      const keys = changedSettingKeys(requested, data);
      if (!keys.length) {
        onSessionChange((current) =>
          acknowledgeSettingsDraftSave(current, requested, data),
        );
        clearErrors(Object.keys(requested) as (keyof BranchSettings)[]);
        return true;
      }
      const patch: Partial<BranchSettings> = {};
      for (const key of keys)
        (patch as Record<string, unknown>)[key] = requested[key];
      const isCurrentContext = () =>
        activeSaveContext.current?.token === token &&
        activeSaveContext.current.applyDraft === onSessionChange;
      // A resposta ainda pertence a esta memoria depois de trocar de aba ou
      // remontar por regionalizacao. Outra identidade nunca herda o resultado.
      const isCurrentMemory = () =>
        sessionScope ? kitMemoryIsCurrent(memory) : isCurrentContext();
      const mark = (value: KitFieldState) => {
        if (!isCurrentMemory()) return;
        kitUpdateWrites(memory, (current) => {
          const next = {
            fields: { ...current.fields },
            requested: { ...current.requested, ...patch },
          };
          for (const key of keys) next.fields[key] = value;
          return next;
        });
      };
      /*
       * O QUE O SERVIDOR RECUSARIA NAO SAI DA TELA. Numero vazio ou fora do
       * limite e regra cruzada violada pelo retrato (gravado + este pedido):
       * o motivo aparece no campo, sem PATCH. Reenviar o mesmo valor nao
       * muda a resposta, entao nao ha "Tentar de novo" (`retryable: false`).
       */
      for (const key of keys) {
        const rule = fieldOf?.(key);
        if (rule?.type !== "number") continue;
        const problem = numberFieldProblem(patch[key], rule);
        if (!problem) continue;
        mark({
          state: "error",
          retryable: false,
          message: t(`settings.fieldErrors.${problem}`, {
            min: rule.min,
            max: rule.max,
          }),
        });
        return false;
      }
      const violation = settingsRuleViolations({ ...data, ...patch }).find(
        (rule) => rule.fields.some((field) => keys.includes(field)),
      );
      if (violation) {
        mark({
          state: "error",
          retryable: false,
          message: t(`settings.rules.${violation.id}`),
        });
        return false;
      }
      mark({ state: "saving" });
      try {
        const updated = await save.mutateAsync({
          payload: patch,
          requested,
          request: () => api.updateBranchSettings(token, patch),
          isCurrentContext,
          applyDraft: onSessionChange,
          memory,
          identity,
        });
        if (isCurrentMemory()) {
          kitRecordSave(memory, keys, Date.now());
          clearErrors(
            (Object.keys(requested) as (keyof BranchSettings)[]).filter((key) =>
              Object.is(requested[key], updated[key]),
            ),
          );
        }
        return true;
      } catch (error) {
        const message = operatorErrorMessage(error, t, t("settings.saveError"));
        mark({ state: "error", message });
        return false;
      }
    },
    [
      clearErrors,
      data,
      fieldOf,
      identity,
      memory,
      onSessionChange,
      queryClient,
      save,
      sessionScope,
      t,
      token,
      writable,
    ],
  );

  const retry = useCallback(
    (field: keyof BranchSettings) => {
      if (!(field in memory.writes.requested)) return Promise.resolve(false);
      return commit({ [field]: memory.writes.requested[field] });
    },
    [commit, memory],
  );

  // `refetch` do observador e a mesma funcao a vida inteira: a fronteira de
  // leitura nao redesenha a cada render do motor.
  const queryRefetch = query.refetch;
  const refetch = useCallback(() => queryRefetch(), [queryRefetch]);
  const remote: KitRemote = useMemo(
    () => ({
      state,
      updatedAt: query.dataUpdatedAt,
      onRetry: refetch,
      surface,
    }),
    [query.dataUpdatedAt, refetch, state, surface],
  );

  return {
    data,
    state,
    updatedAt: query.dataUpdatedAt,
    refetch,
    authorityKnown,
    editable,
    writable,
    saving,
    fields,
    lastSavedAt,
    failure,
    commit,
    retry,
    clearErrors,
    remote,
  };
}
