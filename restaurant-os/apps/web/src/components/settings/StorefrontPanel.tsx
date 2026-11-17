import { MAIN_STORE_ID, useBrandLens } from "../../lib/brand-lens";
import { productInBrand } from "../../lib/brand-lens-scope";
import { operatorErrorMessage } from "../../lib/operator-error";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { RefreshCw, TriangleAlert } from "lucide-react";
import {
  api,
  type StorefrontConfig,
  type StorefrontConfigInput,
} from "../../lib/api";
import { useAuth } from "../../auth/use-auth";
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
import { type StorefrontFieldState } from "./storefront-v5-fields";
import {
  acknowledgeStorefrontDraft,
  writableStorefrontPatch,
} from "../../lib/storefront-v5-state";
import {
  sectionAllowsAction,
  sectionAllowsQuery,
} from "../../lib/section-access";
import { useBranchSettingsContext } from "../../app/use-branch-settings-context";
import {
  StorefrontEngineProvider,
  type StorefrontCampaignPreview,
  type StorefrontEngine,
} from "./storefront/engine-context";
import {
  StorefrontShell,
  type StorefrontShellMemory,
} from "./storefront/StorefrontShell";
import { StorefrontStateFrame } from "./storefront/StorefrontStateFrame";
import { storefrontLink } from "./storefront/slug";

type Props = {
  token: string | null;
  canManage: boolean;
  /**
   * Os botoes das secoes de Configuracoes, entregues pela tela de
   * Configuracoes: a migalha da aba os abre (SPEC §12.4).
   */
  settingsNav?: ReactNode;
};
type StorefrontSave = {
  patch: Partial<StorefrontConfigInput>;
  branchKey: readonly ["storefront-config", string | null];
  identity: string;
  token: string;
  controller: AbortController;
};

/*
 * O MOTOR DA ABA LOJA PUBLICA.
 *
 * Tudo o que grava a configuracao da filial mora aqui e continua como era:
 * a fila por filial (`scope`), a identidade capturada ANTES da fila, o aborto
 * na troca de sessao, o rascunho que uma resposta lenta nao apaga e o "sem
 * rede quando nada mudou". Na troca do paginador pela casa nova (R2, SPEC
 * §6.1) mudou SO a saida: o motor vira o `value` de `StorefrontEngineProvider`
 * e a casca (`storefront/StorefrontShell`) desenha a aba. O aviso flutuante
 * "Configuracao salva" saiu: o estado de cada campo ja aparece no proprio
 * campo, e o resumo de gravacao do trilho diz o da aba inteira.
 */
// Em "Todas as marcas" nao ha loja a editar: a pessoa escolhe primeiro.
const StoreChooser = lazy(() => import("./storefront/StoreChooser"));

export function StorefrontPanel({
  token,
  canManage: authorizedToManage,
  settingsNav,
}: Props) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const transition = useStorefrontCommand(token);
  const canManage = authorizedToManage && !transition.blocked;
  const queryClient = useQueryClient();
  const [slugDraft, setSlugDraft] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  const [draft, setDraft] = useState<Partial<StorefrontConfigInput>>({});
  const [states, setStates] = useState<
    Partial<Record<keyof StorefrontConfigInput, StorefrontFieldState>>
  >({});
  // Quando a ultima gravacao que mexe em pagamento terminou: a leitura publica
  // anterior a ela nao serve para acusar "aguardando liberacao" (ver
  // `StorefrontPaymentReading`). 0 = nenhuma gravacao nesta sessao da aba.
  const [paymentSavedAt, setPaymentSavedAt] = useState(0);
  // Quando a ultima gravacao terminou, para o "Tudo salvo · 19:41" do resumo.
  // So saida: nao decide nada sobre o que grava.
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  // Onde a pessoa estava na casca (area, painel, aba). So saida: sobrevive a
  // releitura da troca de filial, quando a casca desmonta por um instante.
  const shellMemory = useRef<StorefrontShellMemory | null>(null);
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

  const lensActive = useBrandLens().activeBrand;
  const lensBrand =
    lensActive && lensActive.id !== MAIN_STORE_ID ? lensActive : null;
  // Dentro de uma marca, a leitura publica e a da loja dela.
  const publishedSlug = lensBrand ? lensBrand.slug : data?.slug;
  const published = useQuery({
    queryKey: ["storefront-v5-published", publishedSlug],
    queryFn: ({ signal }) =>
      api.storefront.publishedState(publishedSlug as string, signal),
    enabled:
      Boolean(
        token &&
          data?.enabled &&
          publishedSlug &&
          (!lensBrand || lensBrand.isActive),
      ) && !transition.blocked,
    staleTime: 30_000,
  });
  const catalog = useQuery({
    queryKey: ["storefront-v5-products", branchId],
    queryFn: () => api.products(token as string, { isActive: true }),
    enabled: Boolean(token && canViewCatalog) && !transition.blocked,
    staleTime: 60_000,
  });
  const lens = useBrandLens();
  const brands = useQuery({
    queryKey: ["storefront-brands", branchId],
    queryFn: ({ signal }) => storefrontAdminApi.brands(token as string, { signal }),
    enabled: Boolean(token) && canManage && !transition.blocked,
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
      setLastSavedAt(Date.now());
      if (touchesStorefrontPayment(patch)) setPaymentSavedAt(Date.now());
      void invalidate();
      void queryClient.invalidateQueries({
        queryKey: ["storefront-v5-published"],
      });
      // A Loja grava na configuracao da filial (o tempo de preparo, entre
      // outros), e o evento que sai daqui (`kitchen.ready_clock.updated`) so
      // invalida o relogio do pronto: sem isto o fato "Tempo de preparo da
      // loja" de Configuracoes > Producao ficava velho ate a releitura.
      void queryClient.invalidateQueries({ queryKey: ["branch-settings"] });
    },
    onError: (error: unknown, { patch, identity, controller }) => {
      if (controller.signal.aborted || identity !== activeIdentity.current)
        return;
      const phrase = operatorErrorMessage(
        error,
        t,
        t("settings.storefront.saveFailed"),
      );
      // A frase padrao do ValidationPipe ("contactPhone must be shorter
      // than...") e ingles com nome tecnico de campo: nunca vai para a tela
      // do dono (m2 da revisao de fidelidade).
      const message = /^[a-z][\w.]* (must|should)\b/i.test(phrase)
        ? t("settings.storefront.fieldRefused")
        : phrase;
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
    return (
      <StorefrontStateFrame settingsNav={settingsNav}>
        <p className="sfx-tabstate__loading" role="status">
          {t("settings.storefront.loading")}
        </p>
      </StorefrontStateFrame>
    );
  }

  /*
   * CARGA QUE FALHOU NAO E CARGA QUE CONTINUA.
   *
   * Falha de leitura (500, 403, sessao expirada) aparece como falha, com o
   * motivo que o servidor deu e um botao de tentar de novo — e esta e a UNICA
   * tela onde o endereco publico da loja e criado, entao o dono de uma conta
   * recem-provisionada nao pode ficar olhando um "carregando" que nunca acaba.
   */
  if (isError || !data) {
    const detail = loadError instanceof Error ? loadError.message : null;
    return (
      <StorefrontStateFrame settingsNav={settingsNav}>
        <div className="sfx-tabstate__card">
          <span className="sfx-tabstate__art" aria-hidden="true">
            <TriangleAlert size={28} />
          </span>
          <h3>{t("storefrontV5.shell.loadFailed.title")}</h3>
          <p className="sfx-tabstate__text" role="alert">
            {t("settings.storefront.loadFailed")}
          </p>
          {detail ? <p className="sfx-tabstate__detail">{detail}</p> : null}
          <button
            type="button"
            className="sfx-btn sfx-btn--primary"
            onClick={() => void refetch()}
            disabled={isFetching}
          >
            <RefreshCw size={16} aria-hidden="true" />
            {isFetching
              ? t("settings.storefront.loading")
              : t("storefrontV5.shell.loadFailed.retry")}
          </button>
        </div>
      </StorefrontStateFrame>
    );
  }

  const storeName =
    branchQuery.data?.name ??
    t("settings.storefront.identity.storeNameFallback");

  // Dentro de uma marca, o que o quadro mostra e dela, e nao da loja principal.
  const view: StorefrontConfig = {
    ...data,
    ...draft,
    ...(lensBrand
      ? {
          logoUrl: lensBrand.logoUrl,
          coverUrl: lensBrand.coverUrl,
          description: lensBrand.description,
          tagline: null,
          networkName: null,
        }
      : {}),
  };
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
  const campaignDraft =
    !transition.blocked && campaignPreview.identity === saveIdentity
      ? { banner: campaignPreview.banner, story: campaignPreview.story }
      : {};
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

  /*
   * O QUE OS QUADROS LEEM E A LOJA EM QUE SE ESTA. Situacao, link, progresso,
   * cartoes e indice saem daqui: dentro de uma marca, sao os dela. Quem grava
   * continua gravando na configuracao da filial, que so muda o que e de todas.
   */
  const storeData: StorefrontConfig = lensBrand
    ? {
        ...data,
        slug: lensBrand.slug,
        enabled: data.enabled && lensBrand.isActive,
        logoUrl: lensBrand.logoUrl,
        coverUrl: lensBrand.coverUrl,
        description: lensBrand.description,
        tagline: null,
        networkName: null,
        branchLabel: null,
        rating: { average: null, count: 0 },
        brandStoreCount: 0,
      }
    : data;
  // A loja principal tambem e uma loja (a marca numero 1): na lente dela o
  // catalogo e o que ELA vende, sem as categorias tiradas dela nem as copias
  // da marca separada. So "Todas as marcas" (sem lente) ve tudo.
  const lensCatalog =
    lensActive && catalog.data
      ? ({
          ...catalog,
          data: catalog.data.filter((product) =>
            productInBrand(product, lensActive.id),
          ),
        } as typeof catalog)
      : catalog;
  const lensCoupons =
    lensActive && couponState.data
      ? {
          ...couponState,
          data: {
            ...couponState.data,
            data: couponState.data.data.filter(
              (coupon) =>
                !coupon.brandId || coupon.brandId === lensBrand?.id,
            ),
          },
        }
      : couponState;

  const engine: StorefrontEngine = {
    token,
    canManage,
    canManageNetwork,
    canViewCatalog,
    canManageCustomers,
    canViewTables,
    canManageTables,
    branchId,
    saveIdentity,
    transitionBlocked: transition.blocked,
    data: storeData,
    mainData: data,
    view,
    draft,
    states,
    failure,
    // A recusa e de campo quando um campo mostra a MESMA frase embaixo dele
    // (m2 da revisao de fidelidade): a faixa do topo da gaveta nao repete.
    failureOwned:
      failure !== null &&
      Object.values(states).some(
        (state) => state?.state === "error" && state.message === failure,
      ),
    saveStatus,
    lastSavedAt,
    hasDraft,
    onDraft,
    onCommit,
    update,
    claim,
    blockProps: {
      data: view,
      disabled: !canManage,
      states,
      onDraft,
      onCommit,
    },
    slugDraft,
    setSlugDraft,
    storeName: lensBrand?.name ?? storeName,
    publicSlug: lensBrand ? lensBrand.slug : data.slug,
    publicLink: lensBrand
      ? lensBrand.slug
        ? storefrontLink(lensBrand.slug)
        : null
      : data.slug
        ? storefrontLink(data.slug)
        : null,
    linkFor: storefrontLink,
    accentColor:
      lensBrand?.accentColor ??
      branchSettings?.accentColor ??
      published.data?.accentColor ??
      undefined,
    paymentStates,
    mediaPreview,
    onMediaPreview,
    campaignPreview: campaignDraft,
    onCampaignPreview,
    previewDraft:
      Object.keys(draft).length > 0 ||
      Object.keys(mediaPreview).length > 0 ||
      Boolean(campaignDraft.banner || campaignDraft.story),
    branch: branchQuery,
    published,
    publishedState: published.isError ? undefined : published.data,
    catalog: lensCatalog,
    fullCatalog: catalog,
    fullCoupons: couponState,
    brands: brands.data,
    hours,
    loyalty: loyaltyState,
    coupons: lensCoupons,
    invalidate: () => {
      void invalidate();
      void queryClient.invalidateQueries({
        queryKey: ["storefront-v5-published"],
      });
    },
  };

  return (
    <StorefrontEngineProvider value={engine}>
      {lens.enabled && !lens.activeBrandId ? (
        <StorefrontStateFrame settingsNav={settingsNav}>
          <Suspense fallback={null}>
            <StoreChooser />
          </Suspense>
        </StorefrontStateFrame>
      ) : (
        <StorefrontShell settingsNav={settingsNav} memory={shellMemory} />
      )}
    </StorefrontEngineProvider>
  );
}

export default StorefrontPanel;
