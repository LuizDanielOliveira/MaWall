/**
 * O AJUSTE DO PUSH DA FILIAL (onda F6): a gravidade minima que vira
 * notificacao e o horario de silencio, lidos e gravados em `/settings/branch`.
 *
 * Permissao (conferida no servidor, `settings.controller.ts`): ler e
 * `settings.view` (`can.stores`), gravar e `settings.manage`
 * (`can.channelManage`, que e exatamente `settings.view` + `settings.manage`).
 *
 * Escrita:
 *  - UMA chave por intencao (`settingsIntent`): tocar de novo na mesma opcao
 *    depois de cair a rede repete a chave; opcao nova, chave nova;
 *  - otimista: a tela anda na hora e VOLTA se a gravacao falhar;
 *  - 403 vira leitura (o resto da sessao); 400 e o servidor antigo, que nao
 *    conhece os campos: "ainda nao disponivel", e volta;
 *  - depois de gravar (deu certo ou nao), le de novo do servidor. A invalidacao
 *    vai no prefixo `branch-settings`: o painel, se estiver montado, tambem
 *    le de novo a linha dele.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "../../../lib/api-error";
import {
  pushPolicyFrom,
  pushSettingsFailure,
  settingsIntent,
  type OwnerPushSettingsFailure,
  type OwnerSettingsIntent,
} from "../../../lib/owner-push-model";
import { ownerIntentKey } from "../../owner-api";
import { useOwner } from "../../use-owner";
import { alertsApi, alertsKeys, type BranchPushSettingsRaw, type PushPolicyBody } from "./alerts-api";

export type PushPolicyField = "severity" | "quiet";

/** Quanto o "Salvo" fica no proprio elemento. */
const SAVED_MS = 1600;

const statusOf = (error: unknown) => (error instanceof ApiError ? error.status : 0);

export function usePushPolicy(enabled: boolean) {
  const { access } = useOwner();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: alertsKeys.pushPolicy(),
    queryFn: ({ signal }) => alertsApi.pushPolicy({ signal }),
    enabled: enabled && access.can.stores,
    staleTime: 60_000,
  });
  const policy = query.data ? pushPolicyFrom(query.data) : null;

  const [forbidden, setForbidden] = useState(false);
  const [saving, setSaving] = useState<PushPolicyField | null>(null);
  const [saved, setSaved] = useState<PushPolicyField | null>(null);
  const [failure, setFailure] = useState<{ field: PushPolicyField; reason: OwnerPushSettingsFailure } | null>(null);
  const intents = useRef<Record<PushPolicyField, OwnerSettingsIntent | null>>({ severity: null, quiet: null });
  const busy = useRef(false);

  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => setSaved(null), SAVED_MS);
    return () => window.clearTimeout(timer);
  }, [saved]);

  const canEdit = access.can.channelManage && !forbidden && policy?.available === true;

  const save = useCallback(
    async (field: PushPolicyField, body: PushPolicyBody): Promise<OwnerPushSettingsFailure | null> => {
      if (busy.current) return "conflict";
      busy.current = true;
      const key = alertsKeys.pushPolicy();
      const intent = settingsIntent(intents.current[field], body, ownerIntentKey);
      intents.current[field] = intent;
      await queryClient.cancelQueries({ queryKey: key, exact: true });
      const previous = queryClient.getQueryData<BranchPushSettingsRaw>(key);
      // Otimista: a tela anda agora; volta para `previous` se falhar.
      queryClient.setQueryData<BranchPushSettingsRaw>(key, { ...previous, ...body });
      setFailure(null);
      setSaved(null);
      setSaving(field);
      try {
        const answer = await alertsApi.savePushPolicy(body, { idempotencyKey: intent.key });
        // Deu certo: a proxima vez e intencao nova.
        intents.current[field] = null;
        if ("alertDeliveryMinSeverity" in answer) queryClient.setQueryData<BranchPushSettingsRaw>(key, answer);
        setSaved(field);
        return null;
      } catch (error) {
        queryClient.setQueryData<BranchPushSettingsRaw>(key, previous);
        const reason = pushSettingsFailure(statusOf(error));
        if (reason === "forbidden") setForbidden(true);
        // Recusa definitiva (sem permissao, servidor antigo): a proxima
        // tentativa ja e outra intencao. Rede e erro passageiro guardam a chave.
        if (reason === "forbidden" || reason === "unavailable") intents.current[field] = null;
        setFailure({ field, reason });
        return reason;
      } finally {
        busy.current = false;
        setSaving(null);
        void queryClient.invalidateQueries({ queryKey: ["branch-settings"] });
      }
    },
    [queryClient],
  );

  return { query, policy, canEdit, forbidden, saving, saved, failure, save };
}

export type PushPolicyState = ReturnType<typeof usePushPolicy>;
