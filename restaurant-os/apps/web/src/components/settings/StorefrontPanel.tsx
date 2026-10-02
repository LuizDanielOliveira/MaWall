import { operatorErrorMessage } from "../../lib/operator-error";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  Check,
  Copy,
  ExternalLink,
  Eye,
  Link2,
  TriangleAlert,
} from "lucide-react";
import {
  api,
  type StorefrontConfig,
  type StorefrontConfigInput,
} from "../../lib/api";
import { useAuth } from "../../auth/use-auth";
import { CouponsBlock } from "./CouponsBlock";
import { StorefrontDefenseBlock } from "./StorefrontDefenseBlock";
import { StorefrontIdentityBlock } from "./StorefrontIdentityBlock";
import { StorefrontVitrineBlock } from "./StorefrontVitrineBlock";
import { StorefrontScheduleBlock } from "./StorefrontScheduleBlock";
import { StorefrontTrackingBlock } from "./StorefrontTrackingBlock";
import {
  StorefrontPreview,
  type StorefrontCampaignPreview,
} from "./StorefrontPreview";
import { StorefrontChecklist } from "./StorefrontChecklist";
import { StorefrontReadinessBlock } from "./StorefrontReadinessBlock";
import { StorefrontCampaignsBlock } from "./StorefrontCampaignsBlock";
import { StorefrontLoyaltyBlock } from "./StorefrontLoyaltyBlock";
import { StorefrontReviewsBlock } from "./StorefrontReviewsBlock";
import { StorefrontTablesQrBlock } from "./StorefrontTablesQrBlock";
import { StorefrontAccountsBlock } from "./StorefrontAccountsBlock";
import { StorefrontWorkspace } from "./StorefrontWorkspace";
import { StorefrontClubTeaserEditor } from "./StorefrontClubTeaserEditor";
import { StorefrontPaymentStatus } from "./StorefrontPaymentStatus";
import {
  storefrontPaymentStates,
  touchesStorefrontPayment,
} from "../../lib/storefront-payment-status";
import { storefrontAdminApi } from "../../lib/storefront-admin-api";
import { useStorefrontCommand } from "./storefront-admin-command";
import {
  authenticationContextReady,
  authenticationTransitionPending,
  onAuthenticationTransition,
} from "../../lib/authentication-transition";
import {
  StorefrontToggleField,
  StorefrontNumberField,
  type StorefrontFieldState,
} from "./storefront-v5-fields";
import {
  acknowledgeStorefrontDraft,
  writableStorefrontPatch,
} from "../../lib/storefront-v5-state";
import {
  STOREFRONT_SETUP_STEPS,
  storefrontSetupStep,
  storefrontTaskSection,
  type StorefrontTaskId,
} from "../../lib/storefront-setup";
import {
  sectionAllowsAction,
  sectionAllowsQuery,
} from "../../lib/section-access";
import { useBranchSettingsContext } from "../../app/use-branch-settings-context";
import { STOREFRONT_ORIGIN } from "../../lib/storefront-origin";
import {
  StorefrontHoursBlock,
  StorefrontPauseBlock,
} from "./StorefrontHoursBlock";
import {
  MAX_PUBLIC_ORDER_CENTS,
  formatCurrency,
  moneyInputErrorKey,
  parseMoneyInput,
} from "../../ui/formatters";
import { useToast } from "../../ui/components";
import "./storefront-panel.css";
import "./storefront-v5-blocks.css";

type Props = {
  token: string | null;
  canManage: boolean;
};
type StorefrontSave = {
  patch: Partial<StorefrontConfigInput>;
  branchKey: readonly ["storefront-config", string | null];
  identity: string;
  token: string;
  controller: AbortController;
};

/**
 * A origem publica do storefront. Em desenvolvimento o app do cardapio roda
 * numa porta propria; em producao vem da variavel de build, porque o link e de
 * outro dominio — o admin e a loja publica NAO compartilham origem de proposito.
 */
function linkFor(slug: string) {
  return `${STOREFRONT_ORIGIN}/pedir/${slug}`;
}

/** Mesma forma canonica que o backend aceita. Validar aqui evita ida a rede. */
const SLUG_SHAPE = /^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/;

function normalize(raw: string) {
  return (
    raw
      .toLowerCase()
      .normalize("NFD")
      // Marcas combinantes (U+0300–U+036F) escritas por codigo e nao pelo
      // caractere invisivel: o literal sobrevive mal a copia e a formatador.
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "")
  );
}

export function StorefrontPanel({
  token,
  canManage: authorizedToManage,
}: Props) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const transition = useStorefrontCommand(token);
  const canManage = authorizedToManage && !transition.blocked;
  const toast = useToast();
  const queryClient = useQueryClient();
  const [task, setTask] = useState<StorefrontTaskId>("aparencia");
  const section = storefrontTaskSection(task);
  const [slugDraft, setSlugDraft] = useState("");
  const [copied, setCopied] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [draft, setDraft] = useState<Partial<StorefrontConfigInput>>({});
  const [states, setStates] = useState<
    Partial<Record<keyof StorefrontConfigInput, StorefrontFieldState>>
  >({});
  const [previewExpanded, setPreviewExpanded] = useState(false);
  // Quando a ultima gravacao que mexe em pagamento terminou: a leitura publica
  // anterior a ela nao serve para acusar "aguardando liberacao" (ver
  // `StorefrontPaymentReading`). 0 = nenhuma gravacao nesta sessao da aba.
  const [paymentSavedAt, setPaymentSavedAt] = useState(0);
  const [mediaPreview, setMediaPreview] = useState<
    Partial<Pick<StorefrontConfig, "logoUrl" | "coverUrl">>
  >({});
  const onMediaPreview = useCallback(
    (field: "logoUrl" | "coverUrl", url: string | null) =>
      setMediaPreview((current) => {
        if ((current[field] ?? null) === url) return current;
        const next = { ...current };
        if (url === null) delete next[field];
        else next[field] = url;
        return next;
      }),
    [],
  );
  const branchId = user?.branchId ?? null;
  const queryKey = ["storefront-config", branchId] as const;
  const saveIdentity = transition.identity;
  const activeIdentity = useRef(saveIdentity);
  activeIdentity.current = saveIdentity;
  const [campaignPreview, setCampaignPreview] = useState<{
    identity: string;
    banner?: StorefrontCampaignPreview | null;
    story?: StorefrontCampaignPreview | null;
  }>({ identity: saveIdentity });
  const onCampaignPreview = useCallback(
    (story: boolean, preview: StorefrontCampaignPreview | null) => {
      if (activeIdentity.current !== saveIdentity) return;
      const kind = story ? "story" : "banner";
      setCampaignPreview((current) => {
        const scoped: typeof current =
          current.identity === saveIdentity
            ? current
            : { identity: saveIdentity };
        if (scoped[kind] === preview) return current;
        return { ...scoped, [kind]: preview };
      });
    },
    [saveIdentity],
  );
  const pendingSaves = useRef(new Set<AbortController>());
  useEffect(
    () =>
      onAuthenticationTransition(() => {
        if (authenticationTransitionPending())
          for (const controller of pendingSaves.current) controller.abort();
      }),
    [],
  );
  const context = { permissions: user?.permissions ?? [] };
  const canManageNetwork = sectionAllowsAction(
    "settings",
    "tenant-manage",
    context,
  );
  const canViewCatalog = sectionAllowsQuery("menu", "products", context);
  const canManageCustomers =
    user?.permissions.includes("customer.manage") === true;
  const canViewTables =
    canManage && user?.permissions.includes("table.view") === true;
  const canManageTables =
    canManage && user?.permissions.includes("table.manage") === true;
  const { settings: branchSettings } = useBranchSettingsContext();
  useEffect(() => {
    setDraft({});
    setStates({});
    setMediaPreview({});
    setCampaignPreview({ identity: saveIdentity });
    setFailure(null);
    const pending = pendingSaves.current;
    return () => {
      for (const controller of pending) controller.abort();
    };
  }, [saveIdentity]);

  const {
    data,
    isLoading,
    isError,
    error: loadError,
    isFetching,
    refetch,
  } = useQuery({
    queryKey,
    queryFn: ({ signal }) => api.storefront.config(token as string, signal),
    enabled: Boolean(token) && !transition.blocked,
  });

  /**
   * O nome da filial e o que a loja publica mostra no cabecalho — e, sem logo,
   * e dele que saem as iniciais do fallback. A previa de identidade precisa do
   * nome de VERDADE: inventar "Sua loja" mostraria umas iniciais que o cliente
   * nunca vai ver.
   */
  const branchQuery = useQuery({
    queryKey: ["branches", "current", branchId],
    queryFn: () => api.branchesCurrent(token as string),
    enabled: Boolean(token) && !transition.blocked,
    staleTime: 300_000,
  });

  const published = useQuery({
    queryKey: ["storefront-v5-published", data?.slug],
    queryFn: ({ signal }) => api.storefront.publishedState(data!.slug!, signal),
    enabled:
      Boolean(token && data?.enabled && data?.slug) && !transition.blocked,
    staleTime: 30_000,
  });
  const catalog = useQuery({
    queryKey: ["storefront-v5-products", branchId],
    queryFn: () => api.products(token as string, { isActive: true }),
    enabled: Boolean(token && canViewCatalog) && !transition.blocked,
    staleTime: 60_000,
  });
  const hours = useQuery({
    queryKey: ["storefront-opening-hours", branchId],
    queryFn: ({ signal }) =>
      api.storefront.openingHours(token as string, signal),
    enabled: Boolean(token) && !transition.blocked,
  });
  const loyaltyState = useQuery({
    queryKey: ["storefront-admin", saveIdentity, "loyalty"],
    queryFn: ({ signal }) => storefrontAdminApi.loyalty(token!, { signal }),
    enabled: Boolean(token) && canManageNetwork && !transition.blocked,
  });
  const couponState = useQuery({
    queryKey: ["storefront-coupons", saveIdentity, "ALL"],
    queryFn: ({ signal }) =>
      storefrontAdminApi.coupons(
        token!,
        { status: "ALL", limit: 100 },
        { signal },
      ),
    enabled: Boolean(token) && canManage,
  });

  useEffect(() => {
    if (data?.slug) setSlugDraft(data.slug);
  }, [data?.slug]);

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["storefront-config"] });

  const claimMutation = useMutation({
    mutationFn: async (sent: StorefrontSave & { slug: string }) => {
      try {
        sent.controller.signal.throwIfAborted();
        if (sent.identity !== activeIdentity.current)
          throw new DOMException("Storefront identity changed", "AbortError");
        return await api.storefront.claimSlug(
          sent.token,
          sent.slug,
          sent.controller.signal,
        );
      } finally {
        pendingSaves.current.delete(sent.controller);
      }
    },
    onSuccess: (_saved, { identity, controller }) => {
      if (controller.signal.aborted || identity !== activeIdentity.current)
        return;
      setFailure(null);
      void invalidate();
    },
    onError: (error: unknown, { identity, controller }) => {
      if (controller.signal.aborted || identity !== activeIdentity.current)
        return;
      setFailure(
        operatorErrorMessage(error, t, t("settings.storefront.saveFailed")),
      );
    },
  });
  const claim = {
    isPending: claimMutation.isPending,
    mutate: (slug: string) =>
      claimMutation.mutate({ ...captureSave({}), slug }),
  };

  const saveMutation = useMutation({
    mutationKey: queryKey,
    // Mesmo PUT e feedback existentes; a fila impede respostas de autosave fora de ordem.
    scope: { id: "storefront-config:" + branchId },
    mutationFn: async (sent: StorefrontSave) => {
      try {
        sent.controller.signal.throwIfAborted();
        if (sent.identity !== activeIdentity.current)
          throw new DOMException("Storefront identity changed", "AbortError");
        return await api.storefront.update(
          sent.token,
          sent.patch,
          sent.controller.signal,
        );
      } finally {
        pendingSaves.current.delete(sent.controller);
      }
    },
    onMutate: ({ patch, identity }) => {
      if (identity !== activeIdentity.current) return;
      setStates((current) => {
        const next = { ...current };
        for (const key of Object.keys(patch) as (keyof StorefrontConfigInput)[])
          next[key] = { state: "saving", value: patch[key] };
        return next;
      });
    },
    onSuccess: (saved, { patch, identity, branchKey, controller }) => {
      if (controller.signal.aborted || identity !== activeIdentity.current)
        return;
      setFailure(null);
      queryClient.setQueryData(branchKey, saved);
      setDraft((current) => acknowledgeStorefrontDraft(current, patch));
      setStates((current) => {
        const next = { ...current };
        for (const key of Object.keys(patch) as (keyof StorefrontConfigInput)[])
          if (JSON.stringify(next[key]?.value) === JSON.stringify(patch[key]))
            next[key] = { state: "saved", value: patch[key] };
        return next;
      });
      toast.success(t("settings.storefront.saved"));
      if (touchesStorefrontPayment(patch)) setPaymentSavedAt(Date.now());
      void invalidate();
      void queryClient.invalidateQueries({
        queryKey: ["storefront-v5-published"],
      });
    },
    onError: (error: unknown, { patch, identity, controller }) => {
      if (controller.signal.aborted || identity !== activeIdentity.current)
        return;
      const message = operatorErrorMessage(
        error,
        t,
        t("settings.storefront.saveFailed"),
      );
      setFailure(message);
      setStates((current) => {
        const next = { ...current };
        for (const key of Object.keys(patch) as (keyof StorefrontConfigInput)[])
          if (JSON.stringify(next[key]?.value) === JSON.stringify(patch[key]))
            next[key] = { state: "error", message, value: patch[key] };
        return next;
      });
      void invalidate();
    },
  });
  /** Identidade capturada ANTES da fila; trocar cookie/sessao nao reatribui um comando antigo. */
  function captureSave(patch: Partial<StorefrontConfigInput>): StorefrontSave {
    const controller = new AbortController();
    if (!authenticationContextReady(user)) controller.abort();
    pendingSaves.current.add(controller);
    return {
      patch,
      branchKey: queryKey,
      identity: saveIdentity,
      token: token as string,
      controller,
    };
  }
  const update = {
    isPending: saveMutation.isPending,
    mutate: (patch: Partial<StorefrontConfigInput>) =>
      saveMutation.mutate(captureSave(patch)),
    mutateAsync: (patch: Partial<StorefrontConfigInput>) =>
      saveMutation.mutateAsync(captureSave(patch)),
  };

  function onDraft(patch: Partial<StorefrontConfigInput>) {
    const writable = writableStorefrontPatch(patch, canManageNetwork);
    setDraft((current) => ({
      ...current,
      ...writable,
    }));
    setStates((current) => {
      const next = { ...current };
      for (const key of Object.keys(
        writable,
      ) as (keyof StorefrontConfigInput)[])
        next[key] = { state: "dirty", value: writable[key] };
      return next;
    });
  }
  async function onCommit(
    input: Partial<StorefrontConfigInput>,
  ): Promise<boolean> {
    if (!token || !canManage) return false;
    const patch = writableStorefrontPatch(input, canManageNetwork);
    const keys = Object.keys(patch) as (keyof StorefrontConfigInput)[];
    if (!keys.length) return false;
    if (
      queryClient.isMutating({ mutationKey: queryKey }) === 0 &&
      keys.every(
        (key) =>
          key !== "defensiveMode" &&
          JSON.stringify(data?.[key]) === JSON.stringify(patch[key]),
      )
    ) {
      setDraft((current) => acknowledgeStorefrontDraft(current, patch));
      setStates((current) => {
        const next = { ...current };
        for (const key of keys)
          next[key] = { state: "saved", value: patch[key] };
        return next;
      });
      return true;
    }
    onDraft(patch);
    try {
      await update.mutateAsync(patch);
      return activeIdentity.current === saveIdentity;
    } catch {
      return false;
    }
  }

  if (isLoading) {
    return <p className="sfp__loading">{t("settings.storefront.loading")}</p>;
  }

  /*
   * CARGA QUE FALHOU NAO E CARGA QUE CONTINUA.
   *
   * Antes, `isLoading || !data` reaproveitava o texto de "Carregando" para o
   * caso em que a leitura JA TERMINOU e falhou (500, 403, sessao expirada): o
   * painel ficava carregando para sempre, sem erro e sem botao. E esta e a
   * UNICA tela onde o endereco publico da loja e criado, entao o dono de uma
   * conta recem-provisionada ficava sem caminho nenhum, olhando uma tela que
   * mentia sobre o proprio estado. Falha de leitura agora aparece como falha,
   * com o motivo que o servidor deu e um botao de tentar de novo.
   */
  if (isError || !data) {
    const detail = loadError instanceof Error ? loadError.message : null;
    return (
      <div className="sfp">
        <header className="sfp__head">
          <h3>{t("settings.storefront.title")}</h3>
        </header>
        <p className="sfp__failure" role="alert">
          <TriangleAlert size={14} /> {t("settings.storefront.loadFailed")}
        </p>
        {detail ? <p className="sfp__hint">{detail}</p> : null}
        <button
          type="button"
          className="sfp__btn sfp__btn--primary sfp__retry"
          onClick={() => void refetch()}
          disabled={isFetching}
        >
          {isFetching ? t("settings.storefront.loading") : t("common.retry")}
        </button>
      </div>
    );
  }

  const normalized = normalize(slugDraft);
  const slugChanged = normalized !== (data.slug ?? "");
  const slugValid = SLUG_SHAPE.test(normalized);
  const storeName =
    branchQuery.data?.name ??
    t("settings.storefront.identity.storeNameFallback");

  const view: StorefrontConfig = { ...data, ...draft };
  /*
   * O SELO DE CADA FORMA DE PAGAMENTO compara o que esta GRAVADO (`data`, nao
   * o rascunho) com o que a loja publicada oferece — a mesma leitura anonima
   * que o cliente faz. Leitura que falhou nao confirma nada, e leitura feita
   * antes da ultima gravacao de pagamento nao acusa parede nenhuma.
   */
  const paymentStates = storefrontPaymentStates(
    data,
    published.isError ? undefined : published.data,
    { predatesSave: paymentSavedAt > published.dataUpdatedAt },
  );
  const blockProps = {
    data: view,
    disabled: !canManage,
    states,
    onDraft,
    onCommit,
  };
  const configured = {
    loyalty: loyaltyState.data?.enabled,
    catalog:
      canViewCatalog && catalog.data ? catalog.data.length > 0 : undefined,
    welcome: couponState.data
      ? couponState.data.data.some(
          (coupon) => coupon.isWelcome && coupon.active,
        )
        ? true
        : couponState.data.total <= couponState.data.data.length
          ? false
          : undefined
      : undefined,
  };
  const stepIndex = storefrontSetupStep(task);
  const step = STOREFRONT_SETUP_STEPS[stepIndex];
  const hasDraft =
    Object.keys(draft).length > 0 ||
    Object.keys(mediaPreview).length > 0 ||
    (campaignPreview.identity === saveIdentity &&
      Boolean(campaignPreview.banner || campaignPreview.story));
  const saveStatus = transition.blocked
    ? "session"
    : failure
      ? "error"
      : saveMutation.isPending
        ? "saving"
        : hasDraft
          ? "draft"
          : Object.values(states).some((state) => state?.state === "saved")
            ? "saved"
            : "loaded";
  function jump(next: StorefrontTaskId) {
    setTask(next);
    setPreviewExpanded(false);
  }

  async function copyLink(slug: string) {
    try {
      await navigator.clipboard.writeText(linkFor(slug));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Area de transferencia bloqueada (http, permissao negada): o link fica
      // visivel na tela de qualquer forma, entao nao ha o que reportar.
    }
  }

  return (
    <div
      className="sfp sfv-shell sfw-shell"
      data-sfp-active={section}
      data-sfp-task={task}
      data-sfw-preview={previewExpanded}
    >
      <header className="sfp__head">
        <div className="sfw__heading">
          <h3>{t("settings.storefront.title")}</h3>
          <small>{t("storefrontV5.setup.headline", { name: storeName })}</small>
        </div>
        <div className="sfw__head-actions">
          <p className={`sfv__save-summary is-${saveStatus}`} role="status">
            {t(`storefrontV5.setup.status.${saveStatus}`)}
          </p>
          <button
            className="sfw__preview-button"
            type="button"
            aria-pressed={previewExpanded}
            onClick={() => setPreviewExpanded(!previewExpanded)}
          >
            <Eye size={16} />
            {previewExpanded
              ? t("storefrontV5.setup.previewHide")
              : t("storefrontV5.setup.previewShow")}
          </button>
        </div>
      </header>
      <nav
        className="sfw__directory"
        aria-label={t("settings.storefront.nav.label")}
      >
        <label>
          <span>{t("storefrontV5.setup.topicLabel")}</span>
          <select
            aria-label={t("storefrontV5.setup.topicLabel")}
            value={step.id}
            onChange={(event) => {
              const next = STOREFRONT_SETUP_STEPS.find(
                (item) => item.id === event.target.value,
              );
              if (next) jump(next.tasks[0]);
            }}
          >
            {STOREFRONT_SETUP_STEPS.map((item) => (
              <option key={item.id} value={item.id}>
                {t(`storefrontV5.setup.steps.${item.id}`)}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>{t("storefrontV5.setup.taskLabel")}</span>
          <select
            aria-label={t("storefrontV5.setup.taskLabel")}
            value={previewExpanded ? "preview" : task}
            onChange={(event) => {
              if (event.target.value === "preview") setPreviewExpanded(true);
              else jump(event.target.value as StorefrontTaskId);
            }}
          >
            {step.tasks.map((item) => (
              <option key={item} value={item}>
                {t(`storefrontV5.setup.tasks.${item}`)}
              </option>
            ))}
            <option value="preview">
              {t("storefrontV5.setup.previewOption")}
            </option>
          </select>
        </label>
      </nav>
      <StorefrontWorkspace
        context={`${saveIdentity}:${task}:${previewExpanded}`}
        title={
          previewExpanded
            ? t("storefrontV5.setup.previewOption")
            : t(`storefrontV5.setup.tasks.${task}`)
        }
      >
        {transition.blocked ? (
          <p role="status">{t("storefrontV5.admin.authTransition")}</p>
        ) : (
          <div className="sfv__content" key={saveIdentity}>
            {failure ? (
              <p
                className="sfp__failure"
                role="alert"
                data-sfp-section={section}
              >
                <TriangleAlert size={14} /> {failure}
              </p>
            ) : null}
            <div data-sfp-section="publicacao">
              <StorefrontChecklist
                data={data}
                hours={hours.data}
                published={published.isError ? undefined : published.data}
                configured={configured}
                onJump={jump}
              />
            </div>
            <section data-sfp-section="visao" className="sfp__block">
              <label className="sfp__field">
                <span className="sfp__label">
                  {t("settings.storefront.address.label")}
                </span>
                <div className="sfp__slug">
                  <span className="sfp__prefix">
                    {STOREFRONT_ORIGIN}/pedir/
                  </span>
                  <input
                    type="text"
                    value={slugDraft}
                    onChange={(event) => setSlugDraft(event.target.value)}
                    onBlur={() => setSlugDraft(normalize(slugDraft))}
                    placeholder={t("settings.storefront.address.placeholder")}
                    disabled={!canManage}
                    spellCheck={false}
                    autoCapitalize="off"
                  />
                </div>
                {/* O aviso mais importante da tela. Sem ele, o dono troca o endereco
              achando que e reversivel e descobre depois que o cartao impresso
              parou de funcionar. */}
                <p className="sfp__hint">
                  {t("settings.storefront.address.hint")}
                </p>
              </label>

              {slugChanged ? (
                <button
                  type="button"
                  className="sfp__btn sfp__btn--primary"
                  disabled={!slugValid || claim.isPending || !canManage}
                  onClick={() => claim.mutate(normalized)}
                >
                  {claim.isPending
                    ? t("settings.storefront.address.saving")
                    : t("settings.storefront.address.save")}
                </button>
              ) : null}
            </section>

            {data.slug ? (
              <section
                data-sfp-section="publicacao"
                className="sfp__block sfp__block--link"
              >
                <div className="sfp__linkrow">
                  <Link2 size={16} />
                  <code className="sfp__url">{linkFor(data.slug)}</code>
                </div>
                <div className="sfp__actions">
                  <button
                    type="button"
                    className="sfp__btn sfp__btn--ghost"
                    onClick={() => void copyLink(data.slug as string)}
                  >
                    {copied ? <Check size={14} /> : <Copy size={14} />}
                    {copied
                      ? t("settings.storefront.link.copied")
                      : t("settings.storefront.link.copy")}
                  </button>
                  <a
                    className="sfp__btn sfp__btn--ghost"
                    href={linkFor(data.slug)}
                    target="_blank"
                    rel="noreferrer noopener"
                  >
                    <ExternalLink size={14} />
                    {t("settings.storefront.link.open")}
                  </a>
                </div>
              </section>
            ) : null}

            {/*
        A DEFESA VEM AQUI, E NAO NO FIM.

        Ela e a segunda coisa do painel de proposito: durante um ataque ninguem
        rola a tela lendo secao por secao. Antes destes botoes a unica acao
        disponivel ao dono era DESPUBLICAR O LINK — o atacante escolhia a hora
        em que a loja fechava. Deixar isto abaixo do aviso do topo e da lista de
        enderecos antigos seria esconder o unico gesto que importa na pior hora.
      */}
            {/*
        PIX ONLINE — o campo existia no banco e era lido em quatro pontos do
        servico de pedidos, sem NENHUMA tela que gravasse: so dava para ligar
        com SQL direto. Aqui ele passa a ser configuravel.

        A frase de honestidade nao e enfeite, e ela TROCOU DE LADO em
        25/08/2026. Enquanto `release-capabilities.ts` forcava
        `PUBLIC_PIX_ONLINE=false` em producao, ela existia para o dono nao
        concluir que o sistema estava quebrado ao ligar e nao ver Pix na loja.

        Com o canario do Pix a capacidade deixou de ser parede, e este radio
        virou a UNICA coisa entre a loja e um cliente pagando de verdade — sem
        deploy, sem revisao de codigo, no clique. O aviso agora diz o contrario
        (`payment.releaseNotice`), porque manter o texto antigo seria colocar um
        "nao acontece nada" exatamente na frente do gesto que passou a
        acontecer.

        Em 01/10/2026 o ESTADO saiu de vez das frases fixas (X21): cada forma
        ganhou um selo lido da loja publicada — ativo, desligado ou aguardando
        liberacao —, e o aviso ficou so com o que vale sempre (para onde vai o
        dinheiro).
      */}
            {/*
        O FUNIL — a primeira vez que o dono consegue ver se o link VENDE.
        Antes so existiam contadores a partir do ticket criado: quantos abriram
        a loja e fecharam a aba era invisivel, e sem a metade de cima nao ha
        conversao.

        A conversao nula (sem visita) mostra um traco, e nao "0%": zero por
        cento afirmaria que ninguem que entrou comprou, e o numero apareceria
        errado justamente na loja recem-publicada, que e quando o dono olha.
      */}
            {/*
        O FUNIL E OPCIONAL NA RESPOSTA, E A TELA PRECISA HONRAR ISSO.

        No servidor o contador de visita entra como `@Optional()`: contar visita
        e observabilidade, e um controller que nao sobe por falta do contador
        seria a observabilidade derrubando a coisa observada. Ler `data.funnel`
        sem guarda desfazia essa decisao no cliente — uma API sem o funil (build
        anterior, rollback, ou o proprio opcional ausente) derrubava a tela de
        Configuracoes INTEIRA no ErrorBoundary, levando junto aparencia,
        atendimento, pagamento e capacidade, que nao dependem de funil nenhum.
      */}
            {data.funnel ? (
              <section data-sfp-section="publicacao" className="sfp__block">
                <div className="sfp__section-head">
                  <h4>{t("settings.storefront.funnel.title")}</h4>
                  <p className="sfp__hint">
                    {t("settings.storefront.funnel.window", {
                      hours: data.funnel.windowHours,
                    })}
                  </p>
                </div>
                <dl className="sfp__funnel">
                  <div>
                    <dt>{t("settings.storefront.funnel.visits")}</dt>
                    <dd>{data.funnel.visits}</dd>
                  </div>
                  <div>
                    <dt>{t("settings.storefront.funnel.orders")}</dt>
                    <dd>{data.funnel.orders}</dd>
                  </div>
                  <div>
                    <dt>{t("settings.storefront.funnel.conversion")}</dt>
                    <dd>
                      {data.funnel.conversionPercent === null
                        ? "—"
                        : `${data.funnel.conversionPercent}%`}
                    </dd>
                  </div>
                </dl>
              </section>
            ) : null}

            <section data-sfp-section="pagamento" className="sfp__block">
              <div className="sfp__section-head">
                <h4>{t("settings.storefront.payment.title")}</h4>
                <p className="sfp__hint">
                  {t("settings.storefront.payment.subtitle")}
                </p>
              </div>

              <fieldset className="sfp__theme" disabled={!canManage}>
                <legend className="sfp__label">
                  {t("settings.storefront.payment.pixLabel")}
                </legend>
                <StorefrontPaymentStatus
                  method="onlinePix"
                  state={paymentStates.onlinePix}
                />
                <div className="sfp__theme-options">
                  {(["DISABLED", "OFFERED", "REQUIRED"] as const).map(
                    (mode) => (
                      <label key={mode} className="sfp__theme-option">
                        <input
                          type="radio"
                          name="storefront-pix"
                          value={mode}
                          checked={data.onlinePixMode === mode}
                          onChange={() =>
                            update.mutate({ onlinePixMode: mode })
                          }
                        />
                        <span>
                          {t(
                            `settings.storefront.payment.pix.${mode.toLowerCase()}`,
                          )}
                        </span>
                      </label>
                    ),
                  )}
                </div>
                <p className="sfp__hint">
                  {t(
                    `settings.storefront.payment.pixHint.${data.onlinePixMode.toLowerCase()}`,
                  )}
                </p>
              </fieldset>

              {/*
          VALE-REFEICAO NA PORTA.

          Fica ABAIXO do Pix online e nao dentro dele porque nao e a mesma
          decisao: o Pix online move dinheiro antes do aceite, o vale e a mesma
          maquininha que ja sai com o entregador.

          ESTE INTERRUPTOR E A SEGUNDA CHAVE, NAO A UNICA. Ate 24/09/2026 este
          comentario dizia que aqui "nao ha capacidade global", e que ligar
          aqui "LIGA de verdade, hoje". Ha: `PUBLIC_VOUCHER_ON_DELIVERY`, na
          env do servidor, e o cliente so ve o vale com as DUAS ligadas
          (public-store.controller.ts, `onDeliveryPayment.voucher`). A trava de
          certificacao dela caiu em 14/09/2026 e o dono decidiu ligar a global
          depois (tarefa 22); enquanto ela estiver desligada, ligar aqui GUARDA
          a politica e nada aparece para o cliente. Desde 01/10/2026 a tela diz
          isso ao dono: o selo ao lado le a loja publicada e mostra "Aguardando
          liberacao" (lib/storefront-payment-status.ts). No dia em que a global
          virar, toda filial com este interruptor ligado passa a oferecer o
          vale na mesma hora.

          O texto do lado desligado diz o custo, e nao so o estado: "esta
          desligado" nao informa nada a quem nunca soube que podia ligar.
        */}
              <Toggle
                label={t("settings.storefront.payment.voucher.label")}
                status={
                  <StorefrontPaymentStatus
                    method="voucher"
                    state={paymentStates.voucher}
                  />
                }
                hint={
                  data.acceptsVoucher
                    ? t("settings.storefront.payment.voucher.on")
                    : t("settings.storefront.payment.voucher.off")
                }
                checked={data.acceptsVoucher}
                disabled={!canManage}
                onChange={(acceptsVoucher) => update.mutate({ acceptsVoucher })}
              />

              {/*
          CARTAO PAGO NO SITE.

          Fica ao lado do vale e nao dentro do bloco do Pix: sao formas que
          convivem, e uma loja pode oferecer as duas, so uma ou nenhuma. O que
          ele NAO reaproveita do Pix e o interruptor de tres estados — nao
          existe "exigir cartao", porque quem quer o dinheiro antes de produzir
          ja tem o Pix, que e mais barato para a loja e nao vira contestacao
          meses depois.

          Os dois campos de parcelamento so aparecem com o cartao LIGADO, pela
          mesma regra do limiar de Pix logo abaixo: controle inerte na tela e
          um controle que ensina errado.
        */}
              <Toggle
                label={t("settings.storefront.payment.card.label")}
                status={
                  <StorefrontPaymentStatus
                    method="onlineCard"
                    state={paymentStates.onlineCard}
                  />
                }
                hint={
                  data.acceptsOnlineCard
                    ? t("settings.storefront.payment.card.on")
                    : t("settings.storefront.payment.card.off")
                }
                checked={data.acceptsOnlineCard}
                disabled={!canManage}
                onChange={(acceptsOnlineCard) =>
                  update.mutate({ acceptsOnlineCard })
                }
              />

              {data.acceptsOnlineCard ? (
                <>
                  <div className="sfp__pair">
                    <NumberField
                      label={t("settings.storefront.payment.card.installments")}
                      unit={t(
                        "settings.storefront.payment.card.installmentsUnit",
                      )}
                      value={data.cardMaxInstallments}
                      step={1}
                      // O teto de 12 e o piso de 1 sao os MESMOS do DTO e do CHECK
                      // do banco. Antes o valor fora da faixa era RECORTADO em
                      // silencio (digitar 20 gravava 12 sem aviso); agora ele vira
                      // erro no campo — o servidor continua sendo a autoridade.
                      min={1}
                      max={12}
                      disabled={!canManage}
                      onCommit={(cardMaxInstallments) =>
                        update.mutate({ cardMaxInstallments })
                      }
                    />
                    <MoneyField
                      label={t(
                        "settings.storefront.payment.card.minInstallment",
                      )}
                      valueCents={data.cardMinInstallmentCents}
                      // O teto proprio deste campo e o maior pedido que o LINK
                      // aceita, nao o teto da plataforma (R$ 100 mil): um piso por
                      // parcela acima da maior sacola possivel nao configura nada —
                      // ele so apaga o parcelamento inteiro sem dizer por que.
                      maxCents={data.maxOrderCents}
                      disabled={!canManage}
                      onCommit={(cardMinInstallmentCents) =>
                        update.mutate({ cardMinInstallmentCents })
                      }
                    />
                  </div>
                  <p className="sfp__hint">
                    {t("settings.storefront.payment.card.installmentsHint")}{" "}
                    {t("settings.storefront.payment.card.minInstallmentHint")}
                  </p>
                  {/* O aviso ambar proprio do cartao saiu em 01/10/2026 (X21):
                  o estado e o selo acima, e a conta que recebe ja esta no
                  aviso da secao. Ver `payment.card` no catalogo. */}
                </>
              ) : null}

              {/* O limiar so faz sentido quando a exigencia e POR VALOR. Mostra-lo
            nos outros dois modos seria oferecer um controle inerte. */}
              {data.onlinePixMode === "REQUIRED" ? (
                <>
                  <MoneyField
                    label={t("settings.storefront.payment.prepayAbove")}
                    valueCents={data.prepayAboveCents}
                    disabled={!canManage}
                    onCommit={(prepayAboveCents) =>
                      update.mutate({ prepayAboveCents })
                    }
                  />
                  {/*
              PISO ZERO JA E "SO ONLINE" — e ninguem tinha como saber disso.

              A comparacao e `total > piso` dos dois lados, entao um piso zero
              torna a exigencia valida para todo pedido: dinheiro, cartao na
              porta e vale somem da tela do cliente. Isso e um comportamento
              real e provado, mas ate aqui era uma DEDUCAO — o dono lia
              "exigir acima de R$ 0,00" e nao tinha como concluir que acabara
              de fechar a loja para pagamento na entrega.

              A frase e o conserto, e nao um interruptor novo. Um "so online"
              ao lado do piso seria uma SEGUNDA regra decidindo a mesma coisa,
              e as duas divergiriam no primeiro ajuste — marcada "so online" e
              com piso em R$ 50, ninguem saberia dizer qual vale.
            */}
                  {data.prepayAboveCents === 0 ? (
                    <p className="sfp__hint" role="note">
                      {t("settings.storefront.payment.onlineOnly")}
                    </p>
                  ) : null}
                </>
              ) : null}

              {/*
          RETENCAO DE PAGAMENTO ONLINE — invariante, nao preferencia.

          O campo antigo segue no contrato da API para compatibilidade com
          clientes e bancos ja provisionados, mas nao decide mais se a cozinha
          recebe um pedido sem liquidacao. Exibir um interruptor gravavel aqui
          seria prometer uma escolha que o backend corretamente ignora.
        */}
              <div className="sfp__toggle" role="note">
                <div className="sfp__toggle-text">
                  <span className="sfp__label">
                    {t("settings.storefront.payment.paymentFirst.label")}
                  </span>
                  <p className="sfp__hint">
                    {t("settings.storefront.payment.paymentFirst.enforced")}
                  </p>
                </div>
                <Check size={18} aria-hidden="true" />
              </div>

              <p className="sfp__note">
                <TriangleAlert size={14} aria-hidden="true" />
                {t("settings.storefront.payment.releaseNotice")}
              </p>
            </section>

            {/*
        O QUE SE PAGA NA PORTA — bloco proprio, e nao mais uma linha no de cima.

        As duas coisas nao sao a mesma: a secao anterior descreve dinheiro que
        entra ANTES, dentro do site, com cobranca e estorno; esta descreve o que
        acontece quando o entregador toca a campainha. Junta-las obrigaria quem
        le a saber que "vale-refeicao" nao e pagamento online.

        AS TRES NASCEM LIGADAS e sao o padrao do delivery brasileiro. Quem quer
        a loja so-online desliga as tres aqui e liga o Pix (e/ou o cartao) na
        secao de cima — e o servidor recusa desligar TUDO, porque uma loja sem
        nenhuma forma de pagamento fica no ar mostrando uma lista vazia ao
        cliente que ja montou a sacola inteira.
      */}
            {/*
        `data-sfp-section="pagamento"`, o MESMO valor da secao de cima e nao um
        terceiro: o seletor de abas casa com `~=` (lista de palavras separadas
        por espaco), entao um valor proprio como "pagamento-na-porta" nao
        casaria com aba nenhuma — o bloco existiria no DOM e ficaria escondido
        em todas elas. Sao dois blocos do mesmo assunto para quem opera, e uma
        aba so para quem procura.
      */}
            <section data-sfp-section="pagamento" className="sfp__block">
              <h3 className="sfp__title">
                {t("settings.storefront.onDelivery.title")}
              </h3>
              <p className="sfp__hint">
                {t("settings.storefront.onDelivery.hint")}
              </p>

              <Toggle
                label={t("settings.storefront.onDelivery.cash.label")}
                status={
                  <StorefrontPaymentStatus
                    method="cashOnDelivery"
                    state={paymentStates.cashOnDelivery}
                  />
                }
                hint={
                  data.acceptsCashOnDelivery
                    ? t("settings.storefront.onDelivery.cash.on")
                    : t("settings.storefront.onDelivery.cash.off")
                }
                checked={data.acceptsCashOnDelivery}
                disabled={!canManage}
                onChange={(acceptsCashOnDelivery) =>
                  update.mutate({ acceptsCashOnDelivery })
                }
              />
              <Toggle
                label={t("settings.storefront.onDelivery.card.label")}
                status={
                  <StorefrontPaymentStatus
                    method="cardOnDelivery"
                    state={paymentStates.cardOnDelivery}
                  />
                }
                hint={
                  data.acceptsCardOnDelivery
                    ? t("settings.storefront.onDelivery.card.on")
                    : t("settings.storefront.onDelivery.card.off")
                }
                checked={data.acceptsCardOnDelivery}
                disabled={!canManage}
                onChange={(acceptsCardOnDelivery) =>
                  update.mutate({ acceptsCardOnDelivery })
                }
              />
              <Toggle
                label={t("settings.storefront.onDelivery.pix.label")}
                status={
                  <StorefrontPaymentStatus
                    method="pixOnDelivery"
                    state={paymentStates.pixOnDelivery}
                  />
                }
                hint={
                  data.acceptsPixOnDelivery
                    ? t("settings.storefront.onDelivery.pix.on")
                    : t("settings.storefront.onDelivery.pix.off")
                }
                checked={data.acceptsPixOnDelivery}
                disabled={!canManage}
                onChange={(acceptsPixOnDelivery) =>
                  update.mutate({ acceptsPixOnDelivery })
                }
              />
            </section>

            <div data-sfp-section="capacidade">
              <StorefrontDefenseBlock
                data={data}
                disabled={!canManage}
                pending={update.isPending}
                branchId={user?.branchId ?? null}
                onCommit={(patch) => update.mutate(patch)}
              />
            </div>

            <section data-sfp-section="publicacao" className="sfp__block">
              <h4>{t("storefrontV5.setup.publicationTitle")}</h4>
              <Toggle
                label={t("settings.storefront.published.label")}
                hint={
                  data.enabled
                    ? t("settings.storefront.published.on")
                    : t("settings.storefront.published.off")
                }
                checked={data.enabled}
                disabled={!canManage || !data.slug}
                onChange={(enabled) => update.mutate({ enabled })}
              />
              <p
                className={published.isError ? "sfv__error" : "sfv__hint"}
                role="status"
              >
                {t(
                  !data.enabled || !data.slug
                    ? "storefrontV5.setup.publicationOff"
                    : published.isError
                      ? "storefrontV5.setup.publicationFailed"
                      : published.isFetching
                        ? "storefrontV5.setup.publicationChecking"
                        : published.data
                          ? "storefrontV5.setup.publicationRead"
                          : "storefrontV5.setup.publicationUnknown",
                )}
              </p>
              {published.isError ? (
                <button
                  type="button"
                  className="sfp__btn sfp__btn--ghost"
                  disabled={published.isFetching || transition.blocked}
                  onClick={() => void published.refetch()}
                >
                  {t("common.retry")}
                </button>
              ) : null}
            </section>

            <section data-sfp-section="atendimento" className="sfp__block">
              <h4>{t("storefrontV5.setup.receivingTitle")}</h4>
              <p className="sfv__hint">
                {t("storefrontV5.setup.receivingHint")}
              </p>

              {/* As duas modalidades decidem o que o cliente ve na primeira tela do
            link. Elas moram no banco desde o comeco, mas nao tinham como ser
            mudadas: a loja nascia so com retirada e a entrega inteira ficava
            inalcancavel. */}
              <Toggle
                label={t("settings.storefront.pickup.label")}
                hint={
                  data.acceptsPickup
                    ? t("settings.storefront.pickup.on")
                    : t("settings.storefront.pickup.off")
                }
                checked={data.acceptsPickup}
                disabled={!canManage}
                onChange={(acceptsPickup) => update.mutate({ acceptsPickup })}
              />

              <Toggle
                label={t("settings.storefront.delivery.label")}
                hint={
                  data.acceptsDelivery
                    ? t("settings.storefront.delivery.on")
                    : t("settings.storefront.delivery.off")
                }
                checked={data.acceptsDelivery}
                disabled={!canManage}
                onChange={(acceptsDelivery) =>
                  update.mutate({ acceptsDelivery })
                }
              />

              {/*
          O INTERRUPTOR VOLTOU A FUNCIONAR.

          Ele passou um tempo desligado e rotulado como "ainda nao esta em
          funcionamento", porque gravava a preferencia e nenhum ponto do caminho
          de entrada lia o valor — o dono podia liga-lo e seguir com pedidos
          parados, acreditando estar no automatico.

          Agora o aceite automatico chama o MESMO caminho do aceite humano: as
          mesmas travas de preco divergente, item esgotado e prazo vencido. Se
          alguma barrar, o pedido volta para a fila e espera decisao — que e o
          comportamento correto, porque preco que mudou no meio do caminho e
          decisao de gente.

          O texto assume os dois lados da escolha, porque os dois sao legitimos
          e dependem de haver alguem olhando a tela.
        */}
              <Toggle
                label={t("settings.storefront.autoAccept.label")}
                hint={
                  data.autoAccept
                    ? t("settings.storefront.autoAccept.on")
                    : t("settings.storefront.autoAccept.off")
                }
                checked={data.autoAccept}
                disabled={!canManage}
                onChange={(autoAccept) => update.mutate({ autoAccept })}
              />
            </section>

            <section
              data-sfp-section="atendimento"
              className="sfp__block sfp__grid"
            >
              <MoneyField
                label={t("settings.storefront.minOrder")}
                valueCents={data.minOrderCents}
                disabled={!canManage}
                onCommit={(minOrderCents) => update.mutate({ minOrderCents })}
              />
              {/*
          OS DOIS TEMPOS VIAJAM NO MESMO PUT — e este e o conserto de um furo
          real, nao um capricho.

          A guarda do servidor contra min > max so dispara quando os DOIS
          campos vem no MESMO corpo (`storefront-admin.service.ts`). Como cada
          campo daqui gravava sozinho no blur, a guarda nunca via o par: dava
          para gravar minimo 60 / maximo 30 em dois PUTs verdes, e a loja
          publica passava a prometer um intervalo de preparo de tras para
          frente. Cada commit agora leva o irmao LIDO DO ESTADO GRAVADO, e o
          `validate` barra o par invertido aqui mesmo, apontando o campo.
        */}
              <NumberField
                label={t("settings.storefront.prepMin")}
                unit={t("settings.storefront.unitMinutes")}
                value={data.prepMinutesMin}
                step={5}
                min={1}
                max={240}
                disabled={!canManage}
                validate={(value) =>
                  value > data.prepMinutesMax
                    ? t("settings.storefront.prepOrder.minAboveMax", {
                        max: data.prepMinutesMax,
                      })
                    : null
                }
                onCommit={(prepMinutesMin) =>
                  update.mutate({
                    prepMinutesMin,
                    prepMinutesMax: data.prepMinutesMax,
                  })
                }
              />
              <NumberField
                label={t("settings.storefront.prepMax")}
                unit={t("settings.storefront.unitMinutes")}
                value={data.prepMinutesMax}
                step={5}
                min={1}
                max={240}
                disabled={!canManage}
                validate={(value) =>
                  value < data.prepMinutesMin
                    ? t("settings.storefront.prepOrder.maxBelowMin", {
                        min: data.prepMinutesMin,
                      })
                    : null
                }
                onCommit={(prepMinutesMax) =>
                  update.mutate({
                    prepMinutesMin: data.prepMinutesMin,
                    prepMinutesMax,
                  })
                }
              />
            </section>

            {/*
        HORARIO DE FUNCIONAMENTO (C1) — a UI que faltava para um backend
        completo. Sem faixa cadastrada a loja publica cai no fallback de turno
        do PDV: abre e fecha junto com o CAIXA, num horario que nenhum cliente
        conhece. Os dois blocos tem query propria (mesma chave, um fetch): o
        retrato de horarios nao vem no `storefront-config` e coloca-lo la
        obrigaria este painel inteiro a recarregar a cada faixa salva.

        Dois wrappers, e nao um: cada filho direto de `.sfp` recebe o `gap` do
        grid — dentro de um wrapper so, os dois blocos ficariam colados.
      */}
            <div data-sfp-section="atendimento">
              <StorefrontHoursBlock
                token={token}
                canManage={canManage}
                branchId={branchId}
              />
            </div>
            <div data-sfp-section="atendimento">
              <StorefrontPauseBlock
                token={token}
                canManage={canManage}
                branchId={branchId}
              />
            </div>

            {/* PROMOCOES. Cinco rotas de CRUD de cupom existiam, testadas, e nenhuma
          tela do admin as chamava — o modulo prometia uma administracao que
          nunca nasceu. Mora aqui e nao em aba propria porque e onde o SERVIDOR
          ja disse que cupom mora: `v1/storefront/coupons`, ao lado de `config`,
          com `branch.manage` — a mesma permissao que este painel inteiro exige,
          e por isso `canManage` serve sem prop nova. */}
            <CouponsBlock token={token} canManage={canManage} />
            <div data-sfp-section="vitrine" data-sfp-task="banners">
              <StorefrontCampaignsBlock
                token={token}
                canManage={canManage}
                canViewCatalog={canViewCatalog}
                storageConfigured={data.imageStorageActive}
                onPreview={onCampaignPreview}
              />
            </div>
            <div data-sfp-section="vitrine" data-sfp-task="stories">
              <StorefrontCampaignsBlock
                token={token}
                canManage={canManage}
                canViewCatalog={canViewCatalog}
                storageConfigured={data.imageStorageActive}
                story
                onPreview={onCampaignPreview}
              />
            </div>
            <div data-sfp-section="clube" data-sfp-task="clube">
              <StorefrontLoyaltyBlock
                token={token}
                canManageNetwork={canManageNetwork}
                canViewCatalog={canViewCatalog}
                storageConfigured={data.imageStorageActive}
              />
            </div>
            <div data-sfp-section="clube" data-sfp-task="clube-banner">
              <StorefrontClubTeaserEditor {...blockProps} />
            </div>
            <div data-sfp-section="avaliacoes">
              <StorefrontReviewsBlock {...blockProps} token={token} />
            </div>
            <div data-sfp-section="mesas">
              <StorefrontTablesQrBlock
                token={token}
                publicLink={data.slug ? linkFor(data.slug) : null}
                storeName={storeName}
                canView={canViewTables}
                canManage={canManageTables}
              />
            </div>
            <div data-sfp-section="contas">
              <section className="sfp__block sfv__block">
                <h4>{t("storefrontV5.setup.accountsTitle")}</h4>
                <p className="sfv__hint">
                  {t("storefrontV5.setup.accountsHint")}
                </p>
                <StorefrontToggleField
                  {...blockProps}
                  field="customerLoginEnabled"
                  disabled={
                    blockProps.disabled ||
                    data.requireCustomerAccountBeforePayment === true
                  }
                  hint={
                    data.requireCustomerAccountBeforePayment
                      ? t("storefrontV5.setup.accountRequiredBeforeDisable")
                      : undefined
                  }
                />
                <StorefrontToggleField
                  {...blockProps}
                  field="requireCustomerAccountBeforePayment"
                  disabled={
                    blockProps.disabled ||
                    typeof data.requireCustomerAccountBeforePayment !==
                      "boolean" ||
                    (!data.customerLoginEnabled &&
                      !data.requireCustomerAccountBeforePayment)
                  }
                />
                <StorefrontToggleField
                  {...blockProps}
                  field="customerSavedCardsEnabled"
                  disabled={
                    blockProps.disabled ||
                    typeof data.customerSavedCardsEnabled !== "boolean" ||
                    (!data.customerLoginEnabled &&
                      !data.customerSavedCardsEnabled)
                  }
                />
                <p className="sfv__notice" role="status">
                  {t(
                    published.isError ||
                      !published.data ||
                      !data.enabled ||
                      !data.slug
                      ? "storefrontV5.setup.accountsUnknown"
                      : published.data.capabilities.customerLogin
                        ? "storefrontV5.setup.accountsAvailable"
                        : data.requireCustomerAccountBeforePayment
                          ? "storefrontV5.setup.accountsRequiredUnavailable"
                          : "storefrontV5.setup.accountsUnavailable",
                  )}
                </p>
                <details className="sfv__advanced">
                  <summary>{t("storefrontV5.setup.accountLimits")}</summary>
                  <StorefrontNumberField
                    {...blockProps}
                    field="otpHourlyCap"
                    min={1}
                    max={500}
                  />
                </details>
              </section>
              <StorefrontAccountsBlock
                token={token}
                canManage={canManageCustomers}
              />
            </div>

            <div data-sfp-section="aparencia">
              <StorefrontIdentityBlock
                {...blockProps}
                storeName={storeName}
                canManageNetwork={canManageNetwork}
                onMediaPreview={onMediaPreview}
              />
            </div>
            <div data-sfp-section="vitrine" data-sfp-task="vitrine">
              <StorefrontVitrineBlock
                {...blockProps}
                token={token}
                canViewCatalog={canViewCatalog}
                branchId={branchId}
              />
            </div>
            <div data-sfp-section="atendimento">
              <StorefrontScheduleBlock
                {...blockProps}
                token={token}
                onFreeDeliverySaved={() => {
                  void invalidate();
                  void queryClient.invalidateQueries({
                    queryKey: ["storefront-v5-published"],
                  });
                }}
              />
            </div>
            <div data-sfp-section="acompanhamento">
              <StorefrontTrackingBlock {...blockProps} />
            </div>
            <div data-sfp-section="pagamento">
              <section className="sfp__block sfv__block">
                <StorefrontToggleField
                  {...blockProps}
                  field="acceptsDebitOnDelivery"
                />
              </section>
            </div>
            <div data-sfp-section="capacidade">
              <StorefrontReadinessBlock
                data={data}
                published={published.data}
                failed={published.isError}
                pending={published.isFetching}
                onRetry={() => void published.refetch()}
              />
            </div>

            {data.retiredSlugs.length > 0 ? (
              <section data-sfp-section="visao" className="sfp__block">
                <span className="sfp__label">
                  {t("settings.storefront.retired.label")}
                </span>
                <p className="sfp__hint">
                  {t("settings.storefront.retired.hint")}
                </p>
                <ul className="sfp__retired">
                  {data.retiredSlugs.map((slug) => (
                    <li key={slug}>
                      <code>/pedir/{slug}</code>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            <div data-sfp-section="preview">
              <StorefrontPreview
                data={{ ...view, ...mediaPreview }}
                storeName={storeName}
                publicLink={data.slug ? linkFor(data.slug) : null}
                publicState={published.data}
                campaignDraft={
                  !transition.blocked &&
                  campaignPreview.identity === saveIdentity
                    ? campaignPreview
                    : undefined
                }
                products={catalog.data}
                draft={
                  Object.keys(draft).length > 0 ||
                  Object.keys(mediaPreview).length > 0 ||
                  (!transition.blocked &&
                    campaignPreview.identity === saveIdentity &&
                    Boolean(campaignPreview.banner || campaignPreview.story))
                }
                accentColor={
                  branchSettings?.accentColor ??
                  published.data?.accentColor ??
                  undefined
                }
              />
            </div>
          </div>
        )}
      </StorefrontWorkspace>
    </div>
  );
}

function Toggle({
  label,
  hint,
  status,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  hint: string;
  /** Selo do estado publicado (so as formas de pagamento passam). */
  status?: ReactNode;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <div className="sfp__toggle">
      <div className="sfp__toggle-text">
        <span className="sfp__label">{label}</span>
        {status}
        <p className="sfp__hint">{hint}</p>
      </div>
      <label className="sfp__switch">
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span aria-hidden="true" />
      </label>
    </div>
  );
}

/**
 * A FAIXA DO SERVIDOR MORA NO CAMPO, e o erro aparece NO campo.
 *
 * Antes, `min={0}` valia para os tres usos e nenhum teto existia: o DTO aceita
 * preparo de 1 a 240 e parcelas de 1 a 12, entao "0 minutos" ou "300 minutos"
 * passavam daqui e voltavam como um 400 cru no banner do topo — longe do campo
 * que o causou, na lingua do validador. Agora cada uso declara a faixa REAL do
 * DTO, e o valor fora dela vira uma frase ao lado do proprio campo, sem ida a
 * rede. O servidor continua sendo a autoridade; aqui so se evita a viagem.
 *
 * `validate` e a regra que UMA faixa nao expressa (min > max entre DOIS
 * campos): devolve a frase do erro, ou null para deixar passar.
 */
function NumberField({
  label,
  unit,
  value,
  step,
  min,
  max,
  disabled,
  onCommit,
  validate,
}: {
  label: string;
  unit: string;
  value: number;
  step: number;
  min: number;
  max: number;
  disabled?: boolean;
  onCommit: (value: number) => void;
  validate?: (value: number) => string | null;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(String(value));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setDraft(String(value));
    setError(null);
  }, [value]);

  return (
    <label className="sfp__field">
      <span className="sfp__label">{label}</span>
      <div className="sfp__number">
        <span className="sfp__unit">{unit}</span>
        <input
          type="number"
          inputMode="decimal"
          value={draft}
          step={step}
          min={min}
          max={max}
          disabled={disabled}
          aria-invalid={error !== null || undefined}
          onChange={(event) => setDraft(event.target.value)}
          // Salva ao SAIR do campo, nao a cada tecla: digitar "20" nao pode
          // gravar "2" no caminho.
          onBlur={() => {
            const parsed = Number(draft);
            if (!Number.isFinite(parsed)) {
              setDraft(String(value));
              setError(null);
              return;
            }
            const rounded = Math.round(parsed);
            if (rounded < min || rounded > max) {
              setError(
                t("settings.storefront.defense.outOfRange", { min, max }),
              );
              return;
            }
            const custom = validate?.(rounded) ?? null;
            if (custom) {
              setError(custom);
              return;
            }
            setError(null);
            if (rounded !== value) onCommit(rounded);
          }}
        />
      </div>
      {error !== null && <small role="alert">{error}</small>}
    </label>
  );
}

function MoneyField({
  label,
  valueCents,
  maxCents = MAX_PUBLIC_ORDER_CENTS,
  disabled,
  onCommit,
}: {
  label: string;
  valueCents: number;
  /** Teto proprio do campo. Sem ele, vale o teto da plataforma. */
  maxCents?: number;
  disabled?: boolean;
  onCommit: (valueCents: number) => void;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(() => formatCurrency(valueCents));
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    setDraft(formatCurrency(valueCents));
    setTouched(false);
  }, [valueCents]);
  const parsed = parseMoneyInput(draft, {
    minCents: 0,
    maxCents,
  });

  return (
    <label className="sfp__field">
      <span className="sfp__label">{label}</span>
      <div className="sfp__number">
        <input
          type="text"
          inputMode="decimal"
          value={draft}
          disabled={disabled}
          aria-invalid={touched && !parsed.ok}
          onChange={(event) => {
            setDraft(event.target.value.slice(0, 128));
            setTouched(true);
          }}
          onBlur={() => {
            setTouched(true);
            if (parsed.ok && parsed.cents !== valueCents)
              onCommit(parsed.cents);
          }}
        />
      </div>
      {touched && !parsed.ok && (
        <small role="alert">{t(moneyInputErrorKey(parsed.code))}</small>
      )}
    </label>
  );
}

export default StorefrontPanel;
