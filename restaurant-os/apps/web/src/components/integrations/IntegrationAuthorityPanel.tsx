import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, ShieldCheck, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ApiError,
  api,
  type IntegrationAuthorityMode,
  type IntegrationAuthorityPolicy,
} from "../../lib/api";
import { IFOOD_PILOT_AUTHORITY_REASON } from "../../lib/integration-ui";
import { formatDateTime } from "../../ui/formatters";
import type { AuthoritySlotProps } from "./IfoodOrdersPreparation";

/*
 * Modulo proprio, de proposito (26/09/2026): o painel de autoridade e montado
 * em DOIS lugares — na central operacional (aba de configuracao) e no passo a
 * passo do piloto, pelo slot `authorityPanel` de `IntegrationSetupCenter`.
 * Enquanto ele vivia dentro de `IntegrationManagementCenter.tsx`, o passo a
 * passo baixava a central inteira para mostrar um painel: a entrada da rota
 * (`IntegrationCenter.tsx`) faz `import()` DESTE arquivo em separado, e a
 * central o importa estaticamente.
 *
 * NAO importar nada de `./IntegrationManagementCenter` nem de
 * `./IntegrationCenter`: um import estatico dali arrasta a central para o
 * chunk deste painel sem nenhum gate acusar — e o contrato
 * `integration-authority-contract.test.mjs` que prende isso.
 */
/**
 * Os cinco interruptores da matriz, na ordem em que o dono do restaurante
 * pensa neles: primeiro "o pedido existe aqui?", depois o que decorre disso.
 *
 * `ownsOrderLifecycle` vem primeiro por ser a CONDICAO dos outros quatro, nao
 * mais um item da lista — e essa dependencia e a unica combinacao que o
 * servidor recusa.
 */
const AUTHORITY_CAPABILITIES = [
  {
    field: "ownsOrderLifecycle",
    titleKey: "integrations.center.authority.capabilities.order.title",
    bodyKey: "integrations.center.authority.capabilities.order.body",
  },
  {
    field: "ownsKitchenTickets",
    titleKey: "integrations.center.authority.capabilities.kitchen.title",
    bodyKey: "integrations.center.authority.capabilities.kitchen.body",
  },
  {
    field: "ownsStockEffects",
    titleKey: "integrations.center.authority.capabilities.stock.title",
    bodyKey: "integrations.center.authority.capabilities.stock.body",
  },
  {
    field: "ownsBilling",
    titleKey: "integrations.center.authority.capabilities.billing.title",
    bodyKey: "integrations.center.authority.capabilities.billing.body",
  },
  {
    field: "ownsFiscal",
    titleKey: "integrations.center.authority.capabilities.fiscal.title",
    bodyKey: "integrations.center.authority.capabilities.fiscal.body",
  },
] as const;

type AuthorityCapabilityField =
  (typeof AUTHORITY_CAPABILITIES)[number]["field"];

/**
 * Efeitos que sao consequencia DE UM PEDIDO — espelho de
 * `AUTHORITY_EFFECT_FLAGS` (services/api/src/integrations/integration-authority.ts).
 * Nao inclui `ownsOrderLifecycle`: ele nao e um efeito, e a condicao deles.
 */
const AUTHORITY_EFFECT_FIELDS = [
  "ownsStockEffects",
  "ownsKitchenTickets",
  "ownsBilling",
  "ownsFiscal",
] as const;

const AUTHORITY_MODE_OPTIONS: Array<{
  value: IntegrationAuthorityMode;
  titleKey: string;
  bodyKey: string;
}> = [
  {
    value: "CONTROL_PLANE_READ",
    titleKey: "integrations.center.authority.mode.mirror.title",
    bodyKey: "integrations.center.authority.mode.mirror.body",
  },
  {
    value: "ASSISTED_WRITE",
    titleKey: "integrations.center.authority.mode.assisted.title",
    bodyKey: "integrations.center.authority.mode.assisted.body",
  },
  {
    value: "RESTAURANT_OS_SOR",
    titleKey: "integrations.center.authority.mode.owner.title",
    bodyKey: "integrations.center.authority.mode.owner.body",
  },
];

/** Motivo obrigatorio: o servidor exige 8..500 e a tela nao pode prometer menos. */
const AUTHORITY_REASON_MIN = 8;
const AUTHORITY_REASON_MAX = 500;

type AuthorityDraft = {
  authorityMode: IntegrationAuthorityMode;
  ownsOrderLifecycle: boolean;
  ownsStockEffects: boolean;
  ownsKitchenTickets: boolean;
  ownsBilling: boolean;
  ownsFiscal: boolean;
};

function authorityDraftFrom(
  policy: IntegrationAuthorityPolicy,
): AuthorityDraft {
  return {
    authorityMode: policy.authorityMode,
    ownsOrderLifecycle: policy.ownsOrderLifecycle,
    ownsStockEffects: policy.ownsStockEffects,
    ownsKitchenTickets: policy.ownsKitchenTickets,
    ownsBilling: policy.ownsBilling,
    ownsFiscal: policy.ownsFiscal,
  };
}

/**
 * Efeitos ligados SEM "abrir o pedido aqui" — a mesma invariante que o servidor
 * aplica (`authorityEffectsWithoutOrderOwnership`).
 *
 * Existe no cliente para o dono ler o motivo ANTES de clicar em salvar, nao
 * para substituir a barreira do servidor: a de la e a que vale para qualquer
 * outro cliente, e e ela que impede a linha incoerente de ser gravada para ser
 * negada depois em silencio.
 */
function authorityOrphanEffects(
  draft: AuthorityDraft,
): AuthorityCapabilityField[] {
  if (draft.ownsOrderLifecycle) return [];
  return AUTHORITY_EFFECT_FIELDS.filter((field) => draft[field]);
}

function authorityDraftChanged(
  draft: AuthorityDraft,
  policy: IntegrationAuthorityPolicy,
): boolean {
  return (
    draft.authorityMode !== policy.authorityMode ||
    AUTHORITY_CAPABILITIES.some(
      (capability) => draft[capability.field] !== policy[capability.field],
    )
  );
}

/**
 * "Quem manda em que": a matriz de autoridade DESTA conexao.
 *
 * E a decisao mais cara do painel inteiro — ela governa se o pedido do canal
 * vira venda de verdade aqui (materializa, baixa estoque, abre comanda, emite
 * nota) ou se continua sendo espelho de um sistema externo que ja fez tudo
 * isso. Ate agora so existia como leitura no backend: nenhuma rota, nenhuma
 * tela, nenhum seed. Na pratica, instalacao nova espelhava para sempre.
 *
 * Duas coisas que este bloco NAO faz, de proposito:
 * - nao calcula os efeitos por conta propria (isso vem de `policy.effects`,
 *   produzido pela mesma funcao do processamento — um resumo derivado aqui
 *   discordaria do servidor no primeiro caso torto);
 * - nao esconde o default atras de um estado plausivel: quando ninguem
 *   decidiu, o painel diz que ninguem decidiu.
 */
export function IntegrationAuthorityPanel({
  token,
  connection,
  onNotice,
  onError,
  pilotDefault = false,
}: AuthoritySlotProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const queryKey = ["integrations", connection.publicId, "authority"];
  const [draft, setDraft] = useState<AuthorityDraft | null>(null);
  const [touched, setTouched] = useState(false);
  const [reason, setReason] = useState("");
  /** Versao que ESTA tela leu — vira `expectedUpdatedAt` no PUT. */
  const [baseline, setBaseline] = useState<{ updatedAt: string | null } | null>(
    null,
  );
  /** Alguem decidiu por fora enquanto havia edicao aberta aqui. */
  const [stale, setStale] = useState(false);

  const policy = useQuery({
    queryKey,
    queryFn: () => api.fetchIntegrationAuthority(token, connection.publicId),
    staleTime: 60_000,
  });

  /**
   * Semeia e RECONCILIA o rascunho com o que esta gravado.
   *
   * Semear uma unica vez deixaria a aba aberta desde de manha gravar por cima
   * da decisao que outra pessoa tomou a tarde — e "por cima" aqui significa
   * desligar a baixa de estoque de uma loja que esta vendendo. Rascunho sem
   * edicao pendente e re-semeado; com edicao pendente, o trabalho e preservado
   * e o salvar TRAVA ate o operador decidir.
   */
  useEffect(() => {
    const data = policy.data;
    if (!data) return;
    if (baseline && baseline.updatedAt === data.updatedAt) return;
    if (draft === null || !touched) {
      setDraft(authorityDraftFrom(data));
      setBaseline({ updatedAt: data.updatedAt });
      setStale(false);
      return;
    }
    setStale(true);
  }, [policy.data, draft, touched, baseline]);

  const save = useMutation({
    mutationFn: (input: { draft: AuthorityDraft; reason: string }) =>
      api.saveIntegrationAuthority(token, connection.publicId, {
        // Os CINCO campos vao SEMPRE, ainda que so um tenha mudado: esta tela
        // edita a matriz inteira, e mandar so o campo tocado faria a auditoria
        // registrar uma decisao pela metade. A mesclagem do servidor existe
        // para o cliente que NAO tem a matriz inteira na mao.
        ...input.draft,
        reason: input.reason,
        expectedUpdatedAt: baseline ? baseline.updatedAt : null,
      }),
    onSuccess: (saved) => {
      queryClient.setQueryData<IntegrationAuthorityPolicy>(queryKey, saved);
      // O passo a passo e o preparo leem a mesma chave: reler garante que os
      // efeitos calculados no servidor sao os que aparecem.
      void queryClient.invalidateQueries({ queryKey });
      setDraft(authorityDraftFrom(saved));
      setBaseline({ updatedAt: saved.updatedAt });
      setTouched(false);
      setStale(false);
      setReason("");
      onNotice(t("integrations.center.authority.saved"));
    },
    onError: (value: unknown) => {
      // 409 = alguem decidiu entre a leitura e o clique. Travar o salvar e
      // mandar reler e a unica saida que nao desfaz a decisao do outro.
      if (value instanceof ApiError && value.status === 409) {
        setStale(true);
        void policy.refetch();
      }
      onError(value);
    },
  });

  function editDraft(patch: Partial<AuthorityDraft>) {
    setDraft((current) => (current ? { ...current, ...patch } : current));
    setTouched(true);
  }

  /** Descarta o rascunho e volta ao que esta gravado agora. */
  function reloadFromServer() {
    const data = policy.data;
    if (!data) return;
    setDraft(authorityDraftFrom(data));
    setBaseline({ updatedAt: data.updatedAt });
    setTouched(false);
    setStale(false);
  }

  const orphans = draft ? authorityOrphanEffects(draft) : [];
  const orphanNames = orphans
    .map((field) => {
      const capability = AUTHORITY_CAPABILITIES.find(
        (entry) => entry.field === field,
      );
      return capability ? t(capability.titleKey) : field;
    })
    .join(", ");
  const trimmedReason = reason.trim();
  const reasonTooShort = trimmedReason.length < AUTHORITY_REASON_MIN;
  const changed =
    draft && policy.data ? authorityDraftChanged(draft, policy.data) : false;
  // Confirmar o PADRAO tambem e uma decisao: sai do "ninguem configurou" para
  // "decidimos espelhar", e e essa transicao que a auditoria precisa registrar.
  const hasDecision = Boolean(
    draft && policy.data && (policy.data.isDefault || changed),
  );
  // Interruptor ligado fora do modo em que ele produz efeito. Nao e invalido —
  // e guardado — mas dizer que "vai acontecer" seria mentira.
  const inertCapabilities = Boolean(
    draft &&
    draft.authorityMode !== "RESTAURANT_OS_SOR" &&
    AUTHORITY_CAPABILITIES.some((capability) => draft[capability.field]),
  );
  const blocked = orphans.length > 0;

  return (
    <section
      className="integration-subpanel integration-authority"
      aria-labelledby="integration-authority-title"
    >
      <header>
        <div>
          <h3 id="integration-authority-title">
            {t("integrations.center.authority.title")}
          </h3>
          <span>{t("integrations.center.authority.subtitle")}</span>
        </div>
        <ShieldCheck size={16} aria-hidden="true" />
      </header>

      {policy.isLoading ? (
        <p role="status">{t("integrations.center.authority.loading")}</p>
      ) : policy.isError || !policy.data || !draft ? (
        <div className="integration-authority-blocked" role="alert">
          <AlertTriangle size={14} aria-hidden="true" />
          <span>{t("integrations.center.authority.loadError")}</span>
          <button
            type="button"
            className="cust-ghost"
            onClick={() => void policy.refetch()}
          >
            {t("integrations.center.authority.retry")}
          </button>
        </div>
      ) : (
        <>
          {/* O aviso que faltava no sistema inteiro: sem decisao, a conexao
              ESPELHA — o pedido aparece e nada mais acontece. Instalacao nova
              vive nesse estado, e ele nunca foi dito em lugar nenhum. */}
          {policy.data.isDefault ? (
            <div className="integration-authority-default" role="status">
              <strong>
                {t("integrations.center.authority.default.badge")}
              </strong>
              <p>{t("integrations.center.authority.default.body")}</p>
              {/* O padrao do piloto (26/09/2026), pelo MESMO PUT da matriz:
                  a venda e nossa, o pedido abre aqui e abre comanda; o resto
                  (estoque, conta, nota) fica como o padrao do sistema, que e
                  o que esta gravado (`isDefault`) — e o `expectedUpdatedAt:
                  null` do salvar afirma isso ao servidor. Confirma no dialogo
                  nativo, o mesmo do "Desconectar" desta tela: a rota de
                  Integracoes esta no teto de bytes, e o que o padrao liga
                  esta escrito logo acima (`prepare.authority.hint`). */}
              {pilotDefault && (
                <button
                  type="button"
                  className="cust-primary"
                  disabled={save.isPending}
                  onClick={() =>
                    window.confirm(
                      `${t("integrations.center.prepare.authority.pilot")}?`,
                    ) &&
                    save.mutate({
                      draft: {
                        ...authorityDraftFrom(policy.data),
                        authorityMode: "RESTAURANT_OS_SOR",
                        ownsOrderLifecycle: true,
                        ownsKitchenTickets: true,
                      },
                      reason: IFOOD_PILOT_AUTHORITY_REASON,
                    })
                  }
                >
                  {t("integrations.center.prepare.authority.pilot")}
                </button>
              )}
            </div>
          ) : (
            <p className="integration-authority-meta">
              {t("integrations.center.authority.decidedBy", {
                who:
                  policy.data.decidedByName ??
                  t("integrations.center.authority.decidedByUnknown"),
                when: formatDateTime(policy.data.decidedAt),
              })}
              {policy.data.reason ? ` — ${policy.data.reason}` : ""}
            </p>
          )}

          {/* ------------------------------------------------------- modo */}
          <fieldset className="integration-authority-modes">
            <legend>{t("integrations.center.authority.mode.label")}</legend>
            {AUTHORITY_MODE_OPTIONS.map((option) => (
              <label
                key={option.value}
                className={
                  draft.authorityMode === option.value
                    ? "integration-authority-mode is-selected"
                    : "integration-authority-mode"
                }
              >
                <input
                  type="radio"
                  name={`integration-authority-mode-${connection.publicId}`}
                  value={option.value}
                  checked={draft.authorityMode === option.value}
                  disabled={save.isPending}
                  onChange={() => editDraft({ authorityMode: option.value })}
                />
                <span>
                  <strong>{t(option.titleKey)}</strong>
                  <small>{t(option.bodyKey)}</small>
                </span>
              </label>
            ))}
          </fieldset>

          {/* ----------------------------------------------- capacidades */}
          <div className="integration-authority-caps">
            <strong>
              {t("integrations.center.authority.capabilities.title")}
            </strong>
            {AUTHORITY_CAPABILITIES.map((capability) => (
              <label
                key={capability.field}
                className={
                  capability.field === "ownsOrderLifecycle"
                    ? "integration-authority-cap is-gate"
                    : "integration-authority-cap"
                }
              >
                <input
                  type="checkbox"
                  role="switch"
                  checked={draft[capability.field]}
                  disabled={save.isPending}
                  onChange={(event) =>
                    editDraft({ [capability.field]: event.target.checked })
                  }
                />
                <span>
                  <strong>{t(capability.titleKey)}</strong>
                  <small>{t(capability.bodyKey)}</small>
                </span>
              </label>
            ))}
          </div>

          {/* Combinacao invalida BLOQUEIA o salvar e diz por que, antes de
              mandar. O servidor recusa igual — mas descobrir la faria o dono
              perder o texto do motivo que acabou de escrever. */}
          {blocked && (
            <div className="integration-authority-blocked" role="alert">
              <AlertTriangle size={14} aria-hidden="true" />
              <span>
                {t("integrations.center.authority.incoherent", {
                  fields: orphanNames,
                  gate: t(
                    "integrations.center.authority.capabilities.order.title",
                  ),
                })}
              </span>
            </div>
          )}

          {inertCapabilities && !blocked && (
            <p className="integration-authority-inert" role="status">
              {t("integrations.center.authority.inertInMode", {
                mode: t("integrations.center.authority.mode.owner.title"),
              })}
            </p>
          )}

          {/* --------------------------------------------------- efeitos */}
          <div className="integration-authority-effects">
            <strong>{t("integrations.center.authority.effects.title")}</strong>
            <ul>
              {(
                [
                  [
                    "mayMaterializeOrder",
                    "integrations.center.authority.effects.order",
                  ],
                  [
                    "mayCreateKitchenTickets",
                    "integrations.center.authority.effects.kitchen",
                  ],
                  [
                    "mayApplyStockEffects",
                    "integrations.center.authority.effects.stock",
                  ],
                  [
                    "mayCreateBilling",
                    "integrations.center.authority.effects.billing",
                  ],
                  [
                    "mayIssueFiscal",
                    "integrations.center.authority.effects.fiscal",
                  ],
                  [
                    "mayCommandProvider",
                    "integrations.center.authority.effects.command",
                  ],
                ] as const
              ).map(([key, labelKey]) => (
                <li
                  key={key}
                  className={policy.data.effects[key] ? "is-on" : "is-off"}
                >
                  {policy.data.effects[key] ? (
                    <Check size={12} aria-hidden="true" />
                  ) : (
                    <X size={12} aria-hidden="true" />
                  )}
                  <span>{t(labelKey)}</span>
                  <em>
                    {policy.data.effects[key]
                      ? t("integrations.center.authority.effects.on")
                      : t("integrations.center.authority.effects.off")}
                  </em>
                </li>
              ))}
            </ul>
            {/* O resumo e do que esta GRAVADO. Recalcula-lo a partir do
                rascunho exigiria repetir a regra do servidor aqui — e duas
                copias da mesma regra divergem no primeiro caso torto. */}
            {(changed || policy.data.isDefault) && (
              <small>
                {t("integrations.center.authority.effects.pending")}
              </small>
            )}
          </div>

          {/* ---------------------------------------------------- motivo */}
          <label
            className="integration-authority-reason"
            htmlFor={`integration-authority-reason-${connection.publicId}`}
          >
            {t("integrations.center.authority.reason.label")}
            <textarea
              id={`integration-authority-reason-${connection.publicId}`}
              rows={2}
              maxLength={AUTHORITY_REASON_MAX}
              value={reason}
              placeholder={t(
                "integrations.center.authority.reason.placeholder",
              )}
              disabled={save.isPending}
              onChange={(event) => setReason(event.target.value)}
            />
          </label>

          {stale && (
            <div className="integration-authority-blocked" role="alert">
              <AlertTriangle size={14} aria-hidden="true" />
              <span>{t("integrations.center.authority.stale")}</span>
              <button
                type="button"
                className="cust-ghost"
                onClick={reloadFromServer}
              >
                {t("integrations.center.authority.reload")}
              </button>
            </div>
          )}

          <div className="integration-authority-actions">
            {hasDecision && reasonTooShort && (
              <small>
                {t("integrations.center.authority.reason.tooShort")}
              </small>
            )}
            <button
              type="button"
              className="cust-primary"
              disabled={
                save.isPending ||
                blocked ||
                stale ||
                !hasDecision ||
                reasonTooShort
              }
              onClick={() => save.mutate({ draft, reason: trimmedReason })}
            >
              {save.isPending
                ? t("integrations.center.authority.saving")
                : t("integrations.center.authority.save")}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
