import {
  MAIN_STORE_ID,
  realBrandId,
  useBrandLens,
} from "../../lib/brand-lens";
import { storeOfSaved } from "../../lib/brand-lens-scope";
import {
  campaignTargetOutside,
  categoryShownInStore,
  productShownInStore,
} from "./campaign-target-scope";
import {
  useContext,
  useEffect,
  useId,
  useMemo,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Eye,
  Images,
  Info,
  MoveDown,
  MoveUp,
  Plus,
  Search,
  Sparkles,
  Ticket,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import {
  apiFetch,
  type Product,
  type Category,
  type StorefrontBanner,
  type StorefrontBannerInput,
  type StorefrontStory,
  type StorefrontStoryInput,
  type StorefrontGradientKey,
  type CouponListPage,
} from "../../lib/api";
import { storefrontAdminApi as api } from "../../lib/storefront-admin-api";
import { formatMonthDay } from "../../ui/formatters";
import { StoreMediaField } from "../../ui/components/StoreMediaField";
import { Toggle } from "../../ui/components/Toggle";
import {
  dateInput,
  dateOutput,
  useStorefrontCommand,
} from "./storefront-admin-command";
import type { StorefrontCampaignPreview } from "./storefront/engine-context";
import { STOREFRONT_GRADIENTS } from "../../lib/storefront-gradient-presets";
import { campaignArt, campaignStatus } from "./storefront/cards/campaign-art";
import { PhoneLinesChip, PhoneLinesNote } from "./storefront/PhoneLines";
import { usePhoneLines, type PhoneSurfaceId } from "./storefront/phone-lines";
import {
  PanelHostContext,
  panelTabId,
  panelTabpanelId,
  usePanelChrome,
} from "./storefront/panel-chrome";
import { BrandScopeField } from "./storefront/BrandScopeField";

/*
 * BANNERS E STORIES (V1, V2) — lista por registro + editor em 4 abas
 * (Conteudo · Imagem e arte · Ao tocar · Quando), com "Salvar banner" e
 * "Descartar" no rodape da gaveta (SPEC §1.2 item 9).
 *
 * A LISTA e o que gira na loja, na ordem: setas mudam a ordem e mandam a
 * lista INTEIRA (inclusive os pausados) — o servidor reordena tudo de uma vez.
 * Remover pergunta no proprio cartao. Ate 6 banners e 8 stories por filial.
 *
 * O EDITOR e um rascunho em memoria: nada grava ate "Salvar". O rascunho
 * chega a previa pelo motor (`onPreview`), so nesta filial e nesta sessao —
 * a gaveta remonta o bloco quando a identidade muda, e o rascunho de uma
 * filial nunca aparece (nem e salvo) em outra.
 *
 * FORA DA GAVETA (uso solto), o mesmo bloco mostra as quatro partes juntas e
 * os botoes Salvar/Cancelar no proprio formulario.
 */

type Campaign = StorefrontBanner | StorefrontStory;
type TargetKind = NonNullable<StorefrontBannerInput["targetKind"]>;
type Draft = StorefrontBannerInput & {
  label: string;
  targetKind: TargetKind;
  targetRef: string;
  startsAt: string;
  endsAt: string;
};
const empty = (story: boolean): Draft => ({
  title: "",
  label: "",
  imageUrl: null,
  gradientKey: "ember",
  emoji: "🔥",
  targetKind: story ? "PRODUCT" : "NONE",
  targetRef: "",
  active: true,
  startsAt: "",
  endsAt: "",
  focalX: 0.5,
  focalY: 0.5,
});
const LIMIT = { banner: 6, story: 8 } as const;
const PAGE = 5;
const EDITOR_TABS = ["conteudo", "imagem", "toque", "quando"] as const;
const BANNER_TARGETS: TargetKind[] = [
  "NONE",
  "PRODUCT",
  "CATEGORY",
  "COUPON",
  "BUILDER",
  "SCREEN",
];
const STORY_TARGETS: TargetKind[] = ["PRODUCT", "CATEGORY"];

export function StorefrontCampaignsBlock({
  token,
  canManage,
  canViewCatalog,
  storageConfigured,
  story = false,
  homeVariant,
  onPreview,
}: {
  token: string | null;
  canManage: boolean;
  canViewCatalog: boolean;
  storageConfigured: boolean;
  story?: boolean;
  /**
   * A entrada da loja: com "Promocoes" o banner e o grande (largura inteira),
   * com "Capa" e o do carrossel (86%). Decide a largura em que a linha "No
   * celular" mede os textos do banner; sem ela, mede no mais estreito.
   */
  homeVariant?: "CAPA" | "PROMO";
  onPreview?: (
    story: boolean,
    preview: StorefrontCampaignPreview | null,
  ) => void;
}) {
  const { activeBrandId } = useBrandLens();
  const { t } = useTranslation();
  const client = useQueryClient();
  const command = useStorefrontCommand(token);
  const host = useContext(PanelHostContext);
  const hosted = host !== null;
  const noun = story ? "story" : "banner";
  const promo = homeVariant === "PROMO";
  const kind = story ? "stories" : "banners",
    key = ["storefront-admin", command.identity, kind];
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(empty(story));
  const [original, setOriginal] = useState<Draft>(empty(story));
  const [deleting, setDeleting] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [targetSearch, setTargetSearch] = useState("");
  const [mediaBusy, setMediaBusy] = useState(false);
  const [page, setPage] = useState(0);
  const [artMode, setArtMode] = useState<"photo" | "art">("art");
  const [savedAt, setSavedAt] = useState<number | null>(null);
  /*
   * O RASCUNHO SO VAI PARA A PREVIA QUANDO EXISTE (revisao de fidelidade da
   * R1+R2, M2). Abrir um banner sem mexer em nada publicava o "rascunho": o
   * trilho dizia "Alteracao nao salva", a previa mostrava "Rascunho" — e os
   * dois sobreviviam ao fechar a gaveta, porque o painel continua montado.
   * Agora so a mudanca de verdade aparece, e com o banner inteiro (subtitulo
   * e ponto focal inclusive), em vez de um banner sem a segunda linha.
   */
  const changed =
    editing !== null && JSON.stringify(draft) !== JSON.stringify(original);
  useEffect(() => {
    onPreview?.(
      story,
      editing && changed
        ? {
            id: editing,
            title: draft.title,
            label: draft.label,
            eyebrow: draft.eyebrow,
            subtitle: draft.subtitle,
            imageUrl: draft.imageUrl,
            focalX: draft.focalX,
            focalY: draft.focalY,
            gradientKey: draft.gradientKey,
            emoji: draft.emoji,
          }
        : null,
    );
    return () => onPreview?.(story, null);
  }, [draft, editing, changed, onPreview, story]);
  // A gaveta fechou com o editor aberto e NADA a perder: volta para a lista,
  // para a proxima abertura nao comecar no meio de um editor esquecido.
  useEffect(() => {
    if (host && !host.active && editing !== null && !changed) {
      setEditing(null);
      setLeaving(false);
    }
  }, [host, editing, changed]);
  const list = useQuery<Campaign[]>({
    queryKey: key,
    queryFn: ({ signal }) =>
      story ? api.stories(token!, { signal }) : api.banners(token!, { signal }),
    enabled: Boolean(token) && canManage,
  });
  const products = useQuery({
    queryKey: ["storefront-admin", command.identity, "products"],
    queryFn: ({ signal }) =>
      apiFetch<Product[]>("/products", { token: token!, signal }),
    enabled: Boolean(token) && canViewCatalog,
  });
  const categories = useQuery({
    queryKey: ["storefront-admin", command.identity, "categories"],
    queryFn: ({ signal }) =>
      apiFetch<Category[]>("/categories", { token: token!, signal }),
    enabled: Boolean(token) && canViewCatalog,
  });
  const coupons = useQuery({
    queryKey: ["storefront-admin", command.identity, "coupon-targets"],
    queryFn: ({ signal }) =>
      apiFetch<CouponListPage>("/v1/storefront/coupons", {
        token: token!,
        signal,
        query: { limit: 100, status: "ALL" },
      }),
    enabled: Boolean(token) && canManage && !story,
  });
  function open(item?: Campaign) {
    setTargetSearch("");
    setEditing(item?.id ?? "new");
    setLeaving(false);
    setSavedAt(null);
    const next = item
      ? {
          ...empty(story),
          ...item,
          title: "title" in item ? item.title : "",
          label: "label" in item ? item.label : "",
          targetKind: item.targetKind ?? "NONE",
          targetRef: item.targetRef ?? "",
          startsAt: dateInput(item.startsAt),
          endsAt: dateInput(item.endsAt),
        }
      : { ...empty(story), brandId: realBrandId(activeBrandId) };
    setDraft(next);
    setOriginal(next);
    // O banner que JA EXISTE com arte pronta abre na arte (M3): abrir em
    // "Foto" com a area vazia dizia ao dono que o banner nao tinha imagem,
    // enquanto a loja mostrava a arte. "Foto" e o padrao so para banner NOVO
    // com hospedagem de imagem ligada.
    setArtMode(next.imageUrl ? "photo" : item ? "art" : storageConfigured ? "photo" : "art");
    command.setError(null);
  }
  const change = (patch: Partial<Draft>) =>
    setDraft((current) => ({ ...current, ...patch }));
  const dirty = changed;
  async function save(event?: FormEvent) {
    event?.preventDefault();
    if (mediaBusy) {
      command.setError(t("storefrontV5.media.wait"));
      return;
    }
    if (
      draft.endsAt &&
      draft.startsAt &&
      new Date(draft.endsAt) <= new Date(draft.startsAt)
    ) {
      command.setError(t("storefrontV5.admin.dateOrder"));
      return;
    }
    if (!draft.imageUrl && (!draft.gradientKey || !draft.emoji)) {
      command.setError(t("storefrontV5.admin.artRequired"));
      return;
    }
    // A gaveta salva pelo rodape, fora do <form>: a validacao nativa do
    // navegador (required) nao roda, entao as tres regras moram aqui.
    if (!(story ? draft.label : draft.title).trim()) {
      command.setError(t(`storefrontV5.ops.campanhas.required.${noun}`));
      return;
    }
    if (!["NONE", "BUILDER"].includes(draft.targetKind) && !draft.targetRef) {
      command.setError(t("storefrontV5.ops.campanhas.targetRequired"));
      return;
    }
    const art = {
      brandId: draft.brandId ?? null,
      imageUrl: draft.imageUrl ?? null,
      gradientKey: draft.imageUrl ? null : draft.gradientKey,
      emoji: draft.imageUrl ? null : draft.emoji,
      active: draft.active,
      startsAt: dateOutput(draft.startsAt),
      endsAt: dateOutput(draft.endsAt),
    };
    const body: StorefrontBannerInput | StorefrontStoryInput = story
      ? {
          ...art,
          label: draft.label.trim(),
          targetKind: draft.targetKind as "PRODUCT" | "CATEGORY",
          targetRef: draft.targetRef,
        }
      : {
          ...art,
          title: draft.title.trim(),
          eyebrow: draft.eyebrow?.trim() || null,
          subtitle: draft.subtitle?.trim() || null,
          focalX: draft.imageUrl ? draft.focalX : null,
          focalY: draft.imageUrl ? draft.focalY : null,
          targetKind: draft.targetKind,
          targetRef: ["NONE", "BUILDER"].includes(draft.targetKind)
            ? null
            : draft.targetRef,
        };
    const result = await command.run<Campaign>(
      `${kind}:${editing}:${JSON.stringify(body)}`,
      (token, options) =>
        story
          ? editing === "new"
            ? api.createStory(token, body as StorefrontStoryInput, options)
            : api.updateStory(
                token,
                editing!,
                body as StorefrontStoryInput,
                options,
              )
          : editing === "new"
            ? api.createBanner(token, body as StorefrontBannerInput, options)
            : api.updateBanner(
                token,
                editing!,
                body as StorefrontBannerInput,
                options,
              ),
    );
    if (result) {
      setEditing(null);
      setSavedAt(Date.now());
      await client.invalidateQueries({ queryKey: key });
      void client.invalidateQueries({ queryKey: ["storefront-v5-published"] });
    }
  }
  async function remove(id: string) {
    const result = await command.run(
      `${kind}:delete:${id}`,
      (token, options) =>
        story
          ? api.deleteStory(token, id, options)
          : api.deleteBanner(token, id, options),
    );
    if (result) {
      setDeleting(null);
      await client.invalidateQueries({ queryKey: key });
      void client.invalidateQueries({ queryKey: ["storefront-v5-published"] });
    }
  }
  async function move(from: string, to: string) {
    if (from === to || command.busy || !list.data) return;
    const ids = list.data.map((x) => x.id);
    const destination = ids.indexOf(to);
    ids.splice(ids.indexOf(from), 1);
    ids.splice(destination, 0, from);
    const result = await command.run<Campaign[]>(
      `${kind}:order:${ids.join(":")}`,
      (token, options) =>
        story
          ? api.reorderStories(token, ids, options)
          : api.reorderBanners(token, ids, options),
    );
    if (result) {
      client.setQueryData(key, result);
      void client.invalidateQueries({ queryKey: ["storefront-v5-published"] });
    }
  }
  const backToList = () => {
    setEditing(null);
    setLeaving(false);
    command.setError(null);
  };

  const editorTitle = story
    ? draft.label.trim() || t("storefrontV5.ops.campanhas.newStory")
    : draft.title.trim() || t("storefrontV5.ops.campanhas.newBanner");
  // A gaveta desenha o cabecalho, as abas e o rodape do editor; a lista usa o
  // rodape de lista do registro.
  usePanelChrome(
    editing
      ? {
          tabs: EDITOR_TABS,
          heading: {
            title: editorTitle,
            back: {
              label: t(`storefrontV5.ops.campanhas.all.${noun}`),
              onBack: () => (dirty ? setLeaving(true) : backToList()),
            },
          },
          footer: {
            mode: "draft",
            label: t(`storefrontV5.ops.campanhas.save.${noun}`),
            dirty,
            saving: command.busy,
            error: command.error,
            savedAt,
            canSave: !mediaBusy,
            onSave: () => void save(),
            onDiscard: () => {
              setDraft(original);
              command.setError(null);
            },
          },
        }
      : {
          footer: {
            mode: "list",
            hint: t(`storefrontV5.ops.campanhas.listHint.${noun}`),
          },
        },
  );

  const max = LIMIT[noun];
  const items = (list.data ?? []).filter(
    (item) =>
      !activeBrandId || (item.brandId ?? MAIN_STORE_ID) === activeBrandId,
  );
  const last = Math.max(0, Math.ceil(items.length / PAGE) - 1);
  const current = Math.min(page, last);
  const shown = items.slice(current * PAGE, current * PAGE + PAGE);
  const addButton = (
    <button
      type="button"
      className="sfx-btn sfx-btn--primary"
      disabled={!canManage || command.busy || !list.data || items.length >= max}
      onClick={() => open()}
    >
      <Plus size={16} aria-hidden="true" />
      {t("storefrontV5.admin.add")}
    </button>
  );

  return (
    <div className="sfx-part">
      {!editing && command.error ? (
        <p className="sfx-field__error" role="alert">
          <CircleAlert size={15} aria-hidden="true" />
          <span>{command.error}</span>
        </p>
      ) : null}
      {list.isError ? (
        <p className="sfx-field__error" role="alert">
          <CircleAlert size={15} aria-hidden="true" />
          <span>{t("storefrontV5.admin.loadFailed")}</span>
          <button
            type="button"
            className="sfx-field__retry"
            onClick={() => void list.refetch()}
          >
            {t("storefrontV5.admin.retry")}
          </button>
        </p>
      ) : null}
      {list.isPending ? (
        <p className="sfx-phint" role="status">
          {t("storefrontV5.admin.loading")}
        </p>
      ) : null}

      {!editing && list.data && items.length === 0 ? (
        <div className="sfx-empty">
          <span className="sfx-empty__art" aria-hidden="true">
            {story ? <Sparkles size={26} /> : <Images size={26} />}
          </span>
          <b>{t(`storefrontV5.ops.campanhas.empty.${noun}`)}</b>
          <span>{t(`storefrontV5.ops.campanhas.emptyHint.${noun}`)}</span>
          {addButton}
        </div>
      ) : null}

      {!editing && items.length > 0 ? (
        <>
          <div className="sfx-listhead">
            <span className="sfx-psec__title">
              {t("storefrontV5.ops.campanhas.count", {
                used: items.length,
                max,
              })}
            </span>
            {items.length > PAGE ? (
              <span className="sfx-pager">
                <span>
                  {t("storefrontV5.ops.campanhas.range", {
                    from: current * PAGE + 1,
                    to: Math.min(items.length, current * PAGE + PAGE),
                    total: items.length,
                  })}
                </span>
                <button
                  type="button"
                  className="sfx-btn sfx-btn--icon"
                  disabled={current === 0}
                  aria-label={t("storefrontV5.admin.previous")}
                  onClick={() => setPage(current - 1)}
                >
                  <ChevronLeft size={16} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="sfx-btn sfx-btn--icon"
                  disabled={current >= last}
                  aria-label={t("storefrontV5.admin.next")}
                  onClick={() => setPage(current + 1)}
                >
                  <ChevronRight size={16} aria-hidden="true" />
                </button>
              </span>
            ) : null}
            {addButton}
          </div>
          <ol className="sfx-list sfv__records">
            {shown.map((item) => {
              const index = items.indexOf(item);
              const name = "title" in item ? item.title : item.label;
              const status = campaignStatus(item);
              return deleting === item.id ? (
                <li
                  key={item.id}
                  className="sfx-confirm"
                  role="group"
                  aria-label={name}
                >
                  <p className="sfx-confirm__question">
                    <TriangleAlert size={16} aria-hidden="true" />
                    {t("storefrontV5.ops.campanhas.removeAsk", { name })}
                  </p>
                  <p className="sfx-confirm__text">
                    {t("storefrontV5.ops.campanhas.removeBody")}
                  </p>
                  <div className="sfx-confirm__actions">
                    <button
                      type="button"
                      className="sfx-btn sfx-btn--danger"
                      disabled={command.busy}
                      onClick={() => void remove(item.id)}
                    >
                      {t("storefrontV5.admin.remove")}
                    </button>
                    {/* O foco entra na pergunta pelo lado seguro, como no
                        KConfirm (m6 da revisao de fidelidade). */}
                    <button
                      type="button"
                      className="sfx-btn"
                      autoFocus
                      onClick={() => setDeleting(null)}
                    >
                      {t("storefrontV5.ops.campanhas.keep")}
                    </button>
                  </div>
                </li>
              ) : (
                <li key={item.id} className="sfx-li sfx-li--static">
                  <span
                    className={`sfx-li__thumb${story ? " sfx-li__thumb--round" : ""}`}
                    style={campaignArt(item)}
                    aria-hidden="true"
                  >
                    {item.imageUrl ? null : item.emoji}
                  </span>
                  <span className="sfx-li__t">
                    <b>{name}</b>
                    <small>
                      <span className={`sfx-cstatus sfx-cstatus--${status}`}>
                        {t(`storefrontV5.ops.campanhas.status.${status}`, {
                          date: item.startsAt
                            ? formatMonthDay(item.startsAt)
                            : "",
                        })}
                      </span>
                      {" · "}
                      {targetLabel(t, item, products.data, categories.data)}
                    </small>
                  </span>
                  <span className="sfx-li__acts">
                    <button
                      type="button"
                      className="sfx-btn sfx-btn--ghost sfx-btn--icon"
                      aria-label={t("storefrontV5.admin.moveUp")}
                      disabled={command.busy || index === 0}
                      onClick={() => void move(item.id, items[index - 1].id)}
                    >
                      <MoveUp size={16} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="sfx-btn sfx-btn--ghost sfx-btn--icon"
                      aria-label={t("storefrontV5.admin.moveDown")}
                      disabled={command.busy || index === items.length - 1}
                      onClick={() => void move(item.id, items[index + 1].id)}
                    >
                      <MoveDown size={16} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="sfx-btn"
                      disabled={command.busy}
                      onClick={() => open(item)}
                    >
                      {t("storefrontV5.admin.edit")}
                    </button>
                    <button
                      type="button"
                      className="sfx-btn sfx-btn--ghost sfx-btn--icon"
                      disabled={command.busy}
                      aria-label={t("storefrontV5.ops.campanhas.removeOne", {
                        name,
                      })}
                      onClick={() => setDeleting(item.id)}
                    >
                      <Trash2 size={16} aria-hidden="true" />
                    </button>
                  </span>
                </li>
              );
            })}
          </ol>
        </>
      ) : null}

      {editing ? (
        <form className="sfx-cedit" onSubmit={(e) => void save(e)}>
          {leaving ? (
            <div className="sfx-confirm sfx-confirm--warn" role="group">
              <p className="sfx-confirm__question">
                <TriangleAlert size={16} aria-hidden="true" />
                {t("storefrontV5.shell.footer.discardAsk")}
              </p>
              <div className="sfx-confirm__actions">
                <button
                  type="button"
                  className="sfx-btn"
                  onClick={() => setLeaving(false)}
                >
                  {t("storefrontV5.shell.footer.keepEditing")}
                </button>
                <button
                  type="button"
                  className="sfx-btn sfx-btn--danger"
                  onClick={backToList}
                >
                  {t("storefrontV5.shell.footer.discardConfirm")}
                </button>
              </div>
            </div>
          ) : null}
          {editing && command.error && !hosted ? (
            <p className="sfx-field__error" role="alert">
              <CircleAlert size={15} aria-hidden="true" />
              <span>{command.error}</span>
            </p>
          ) : null}
          <fieldset
            className="sfx-fieldset"
            disabled={command.busy || !canManage}
          >
            <EditorPart tab="conteudo" hosted={hosted}>
              <CampaignPreview story={story} draft={draft} />
              {story ? (
                <TextInput
                  label={t("storefrontV5.admin.label")}
                  value={draft.label}
                  max={14}
                  required
                  phone="storyLabel"
                  placeholder={t("storefrontV5.ops.campanhas.labelPlaceholder")}
                  onChange={(label) => change({ label })}
                />
              ) : (
                <>
                  <TextInput
                    label={t("storefrontV5.admin.eyebrow")}
                    value={draft.eyebrow ?? ""}
                    max={24}
                    phone={promo ? "promoEyebrow" : "bannerEyebrow"}
                    placeholder={t(
                      "storefrontV5.ops.campanhas.eyebrowPlaceholder",
                    )}
                    onChange={(eyebrow) => change({ eyebrow })}
                  />
                  <TextInput
                    label={t("storefrontV5.admin.title")}
                    value={draft.title}
                    max={40}
                    required
                    phone={promo ? "promoTitle" : "bannerTitle"}
                    placeholder={t(
                      "storefrontV5.ops.campanhas.titlePlaceholder",
                    )}
                    onChange={(title) => change({ title })}
                  />
                  <TextInput
                    label={t("storefrontV5.admin.subtitle")}
                    value={draft.subtitle ?? ""}
                    max={60}
                    phone={promo ? "promoSubtitle" : "bannerSubtitle"}
                    placeholder={t(
                      "storefrontV5.ops.campanhas.subtitlePlaceholder",
                    )}
                    onChange={(subtitle) => change({ subtitle })}
                  />
                </>
              )}
            </EditorPart>

            <EditorPart tab="imagem" hosted={hosted}>
              {hosted ? (
                <div
                  className="sfx-seg"
                  role="radiogroup"
                  aria-label={t("storefrontV5.ops.campanhas.background")}
                >
                  {(["photo", "art"] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      role="radio"
                      aria-checked={artMode === mode}
                      onClick={() => {
                        setArtMode(mode);
                        if (mode === "art") change({ imageUrl: null });
                      }}
                    >
                      {mode === "photo" ? (
                        <Images size={16} aria-hidden="true" />
                      ) : (
                        <Sparkles size={16} aria-hidden="true" />
                      )}
                      {t(`storefrontV5.ops.campanhas.mode.${mode}`)}
                    </button>
                  ))}
                </div>
              ) : null}
              {!hosted || artMode === "photo" ? (
                <StoreMediaField
                  draftOnly
                  onBusyChange={setMediaBusy}
                  label={t("storefrontV5.admin.image")}
                  kind={story ? "STORE_LOGO" : "STORE_COVER"}
                  shape={story ? "square" : "banner"}
                  value={draft.imageUrl ?? null}
                  storageConfigured={storageConfigured}
                  aspect={story ? 1 : 2.5}
                  focal={
                    story
                      ? null
                      : { x: draft.focalX ?? 0.5, y: draft.focalY ?? 0.5 }
                  }
                  onFocal={
                    story
                      ? undefined
                      : (focalX, focalY) => change({ focalX, focalY })
                  }
                  hint={t(
                    story
                      ? "storefrontV5.ops.campanhas.photoHintStory"
                      : "storefrontV5.ops.campanhas.photoHintBanner",
                  )}
                  onChange={async (imageUrl) => {
                    change({ imageUrl });
                    return true;
                  }}
                />
              ) : null}
              {(hosted ? artMode === "art" : !draft.imageUrl) ? (
                <>
                  <div className="sfx-field">
                    <span className="sfx-field__label" id={`sfx-art-${noun}`}>
                      {t("storefrontV5.admin.gradient")}
                    </span>
                    <div
                      className="sfx-swatches"
                      role="radiogroup"
                      aria-labelledby={`sfx-art-${noun}`}
                    >
                      {(
                        Object.keys(
                          STOREFRONT_GRADIENTS,
                        ) as StorefrontGradientKey[]
                      ).map((name) => (
                        <button
                          key={name}
                          type="button"
                          role="radio"
                          aria-checked={(draft.gradientKey ?? "ember") === name}
                          aria-label={t(`storefrontV5.admin.gradient${name}`)}
                          title={t(`storefrontV5.admin.gradient${name}`)}
                          className="sfx-swatch"
                          style={{ background: STOREFRONT_GRADIENTS[name] }}
                          onClick={() => change({ gradientKey: name })}
                        >
                          {(draft.gradientKey ?? "ember") === name ? (
                            <Check size={16} aria-hidden="true" />
                          ) : null}
                        </button>
                      ))}
                    </div>
                  </div>
                  <TextInput
                    label={t("storefrontV5.ops.campanhas.emoji")}
                    value={draft.emoji ?? ""}
                    max={16}
                    onChange={(emoji) => change({ emoji })}
                  />
                </>
              ) : null}
            </EditorPart>

            <EditorPart tab="toque" hosted={hosted}>
              <BrandScopeField
                value={draft.brandId}
                none={t("storefrontV5.ops.marcas.scopeBranch")}
                onChange={(brandId) =>
                  setDraft((current) => ({ ...current, brandId }))
                }
              />
              <div className="sfx-field">
                <span className="sfx-field__label" id={`sfx-target-${noun}`}>
                  {t(
                    story
                      ? "storefrontV5.ops.campanhas.storyTarget"
                      : "storefrontV5.admin.destination",
                  )}
                </span>
                <div
                  className="sfx-seg sfx-seg--wrap"
                  role="radiogroup"
                  aria-labelledby={`sfx-target-${noun}`}
                >
                  {(story ? STORY_TARGETS : BANNER_TARGETS).map((value) => (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={draft.targetKind === value}
                      onClick={() => {
                        change({ targetKind: value, targetRef: "" });
                        setTargetSearch("");
                      }}
                    >
                      {t(`storefrontV5.admin.target${value}`)}
                    </button>
                  ))}
                </div>
              </div>
              <TargetPicker
                draft={draft}
                search={targetSearch}
                onSearch={setTargetSearch}
                onPick={(targetRef) => change({ targetRef })}
                // A loja do banner, nunca "todas": sem marca e a principal. So
                // o que a vitrine dela mostra, pela mesma regra do servidor.
                products={products.data?.filter((product) =>
                  productShownInStore(product, storeOfSaved(draft.brandId)),
                )}
                categories={categories.data?.filter((category) =>
                  categoryShownInStore(
                    category,
                    storeOfSaved(draft.brandId),
                    products.data,
                  ),
                )}
                outside={campaignTargetOutside(
                  draft,
                  products.data,
                  categories.data,
                )}
                coupons={
                  coupons.data && {
                    ...coupons.data,
                    data: coupons.data.data.filter(
                      (coupon) =>
                        !coupon.brandId || coupon.brandId === draft.brandId,
                    ),
                  }
                }
                canViewCatalog={canViewCatalog}
                catalogFailed={products.isError || categories.isError}
              />
            </EditorPart>

            <EditorPart tab="quando" hosted={hosted}>
              <div
                className="sfx-sw sfx-sw--ic"
                data-on={draft.active ? "true" : "false"}
              >
                <span className="sfx-sw__ic" aria-hidden="true">
                  <Eye size={19} />
                </span>
                <div className="sfx-sw__main">
                  <Toggle
                    checked={Boolean(draft.active)}
                    ariaLabel={t("storefrontV5.admin.active")}
                    label={t("storefrontV5.admin.active")}
                    onChange={(active) => change({ active })}
                  />
                  <div className="sfx-sw__meta">
                    <span className="sfx-sw__hint">
                      {t(
                        draft.active
                          ? "storefrontV5.ops.campanhas.activeOn"
                          : "storefrontV5.ops.campanhas.activeOff",
                      )}
                    </span>
                  </div>
                </div>
              </div>
              <div className="sfx-row2">
                <TextInput
                  label={t("storefrontV5.admin.startsAt")}
                  type="datetime-local"
                  value={draft.startsAt}
                  onChange={(startsAt) => change({ startsAt })}
                />
                <TextInput
                  label={t("storefrontV5.admin.endsAt")}
                  type="datetime-local"
                  value={draft.endsAt}
                  onChange={(endsAt) => change({ endsAt })}
                />
              </div>
              <p className="sfx-field__hint">
                {t("storefrontV5.ops.campanhas.whenHint")}
              </p>
            </EditorPart>

            {hosted ? null : (
              <div className="sfx-inline-save">
                <button
                  type="submit"
                  className="sfx-btn sfx-btn--primary"
                  disabled={command.busy || mediaBusy}
                >
                  {t("storefrontV5.admin.save")}
                </button>
                <button
                  type="button"
                  className="sfx-btn sfx-btn--ghost"
                  disabled={command.busy}
                  onClick={backToList}
                >
                  {t("storefrontV5.admin.cancel")}
                </button>
              </div>
            )}
          </fieldset>
        </form>
      ) : null}
    </div>
  );
}

/**
 * Uma parte do editor: aba da gaveta (a mesma regra do `PanelTab` da casca —
 * monta na primeira visita e continua viva, escondida, para um rascunho nunca
 * sumir ao trocar de aba), ou bloco solto fora dela. Escrita aqui, e nao
 * importada do kit, para o bloco continuar carregavel sozinho nos contratos.
 */
function EditorPart({
  tab,
  hosted,
  children,
}: {
  tab: string;
  hosted: boolean;
  children: ReactNode;
}) {
  const host = useContext(PanelHostContext);
  const current = host?.tab ?? null;
  const [seen, setSeen] = useState(current === tab);
  if (current === tab && !seen) setSeen(true);
  if (!hosted || !host)
    return (
      <div className="sfx-tabpanel" data-tab={tab}>
        {children}
      </div>
    );
  // Casca vazia e escondida antes da primeira visita: o `aria-controls` da
  // aba sempre aponta para um id que existe (m5 da revisao de fidelidade).
  return (
    <div
      className="sfx-tabpanel"
      role="tabpanel"
      id={panelTabpanelId(host.panel, tab)}
      aria-labelledby={panelTabId(host.panel, tab)}
      hidden={current !== tab}
      data-tab={tab}
    >
      {seen ? children : null}
    </div>
  );
}

/**
 * Campo de texto do editor. `phone` liga a linha "No celular" (R4, E12): o
 * texto que a loja mostra (rotulo do story, chamada, titulo e subtitulo do
 * banner) medido a 360 px enquanto o dono digita. O numero mora na linha do
 * rotulo (`aria-hidden`: dentro do <label> ele entraria no nome do campo); a
 * frase fica FORA do <label>, e o campo aponta para ela por
 * `aria-describedby`.
 */
function TextInput({
  label,
  value,
  max,
  required,
  type = "text",
  placeholder,
  phone,
  onChange,
}: {
  label: string;
  value: string;
  max?: number;
  required?: boolean;
  type?: string;
  placeholder?: string;
  phone?: PhoneSurfaceId;
  onChange: (value: string) => void;
}) {
  const phoneId = useId();
  const fit = usePhoneLines(value, phone);
  const field = (
    <label className="sfx-field">
      {phone ? (
        <span className="sfx-field__top">
          <span className="sfx-field__label">{label}</span>
          <PhoneLinesChip fit={fit} surface={phone} />
        </span>
      ) : (
        <span className="sfx-field__label">{label}</span>
      )}
      <span className="sfx-inp">
        <input
          type={type}
          value={value}
          maxLength={max}
          required={required}
          placeholder={placeholder}
          aria-describedby={phone && fit !== null ? phoneId : undefined}
          onChange={(event) => onChange(event.target.value)}
        />
      </span>
    </label>
  );
  if (!phone) return field;
  return (
    <div className="sfx-fieldgroup">
      {field}
      <PhoneLinesNote id={phoneId} fit={fit} surface={phone} />
    </div>
  );
}

/** O banner (ou o circulo do story) como a loja desenha — o rascunho ao vivo. */
function CampaignPreview({ story, draft }: { story: boolean; draft: Draft }) {
  const { t } = useTranslation();
  if (story)
    return (
      <div
        className="sfx-storyedit"
        aria-label={t("storefrontV5.admin.draftPreview")}
      >
        <span className="sfx-sdot" aria-hidden="true">
          <span style={campaignArt(draft)}>
            {draft.imageUrl ? null : draft.emoji}
          </span>
        </span>
        <small>
          {draft.label || t("storefrontV5.ops.campanhas.labelPlaceholder")}
        </small>
      </div>
    );
  return (
    <div
      className="sfx-bannerprev"
      style={campaignArt(draft)}
      aria-label={t("storefrontV5.admin.draftPreview")}
    >
      <span className="sfx-bannerprev__t">
        {draft.eyebrow ? <small>{draft.eyebrow}</small> : null}
        <b>{draft.title || t("storefrontV5.ops.campanhas.titlePlaceholder")}</b>
        {draft.subtitle ? <span>{draft.subtitle}</span> : null}
      </span>
      {draft.imageUrl ? null : (
        <i className="sfx-bannerprev__emoji" aria-hidden="true">
          {draft.emoji}
        </i>
      )}
    </div>
  );
}

function targetLabel(
  t: (key: string, options?: Record<string, unknown>) => string,
  item: Campaign,
  products: Product[] | undefined,
  categories: Category[] | undefined,
): string {
  // O alvo existe, mas noutra loja: no celular o banner nao abre nada.
  if (campaignTargetOutside(item, products, categories))
    return t("storefrontV5.ops.campanhas.outside");
  const ref = item.targetRef ?? "";
  switch (item.targetKind ?? "NONE") {
    case "PRODUCT":
      return t("storefrontV5.ops.campanhas.opens", {
        name:
          products?.find((product) => product.id === ref)?.name ??
          t("storefrontV5.admin.targetPRODUCT"),
      });
    case "CATEGORY":
      return t("storefrontV5.ops.campanhas.opens", {
        name:
          categories?.find((category) => category.id === ref)?.name ??
          t("storefrontV5.admin.targetCATEGORY"),
      });
    case "COUPON":
      return t("storefrontV5.ops.campanhas.applies", { code: ref });
    case "BUILDER":
      return t("storefrontV5.ops.campanhas.builds");
    case "SCREEN":
      return t("storefrontV5.ops.campanhas.screen", {
        name: t(
          `storefrontV5.admin.${ref === "orders" ? "orders" : "coupons"}`,
        ),
      });
    default:
      return t("storefrontV5.ops.campanhas.noAction");
  }
}

/** A escolha do destino: lista com busca, foto quando ha, marca na escolhida. */
function TargetPicker({
  draft,
  search,
  onSearch,
  onPick,
  products,
  categories,
  coupons,
  canViewCatalog,
  catalogFailed,
  outside,
}: {
  draft: Draft;
  search: string;
  onSearch: (value: string) => void;
  onPick: (ref: string) => void;
  products?: Product[];
  categories?: Category[];
  coupons?: CouponListPage;
  canViewCatalog: boolean;
  catalogFailed: boolean;
  /** O nome do destino gravado que nao e desta loja, se for o caso. */
  outside: string | null;
}) {
  const { t } = useTranslation();
  const options = useMemo(() => {
    switch (draft.targetKind) {
      case "PRODUCT":
        return (products ?? [])
          .filter((item) => item.isActive)
          .map((item) => ({
            id: item.id,
            name: item.name,
            image: item.imageUrl,
          }));
      case "CATEGORY":
        return (categories ?? [])
          .filter((item) => item.isActive)
          .map((item) => ({
            id: item.id,
            name: item.name,
            image:
              (products ?? []).find(
                (product) => product.categoryId === item.id && product.imageUrl,
              )?.imageUrl ?? null,
          }));
      case "COUPON":
        return (coupons?.data ?? []).map((item) => ({
          id: item.code,
          name: item.headline ? `${item.code} · ${item.headline}` : item.code,
          image: null,
        }));
      case "SCREEN":
        return [
          { id: "coupons", name: t("storefrontV5.admin.coupons"), image: null },
          { id: "orders", name: t("storefrontV5.admin.orders"), image: null },
        ];
      default:
        return [];
    }
  }, [draft.targetKind, products, categories, coupons, t]);
  if (draft.targetKind === "NONE" || draft.targetKind === "BUILDER")
    return (
      <p className="sfx-note">
        <Info size={16} aria-hidden="true" />
        <span>
          {t(
            draft.targetKind === "BUILDER"
              ? "storefrontV5.ops.campanhas.builderNote"
              : "storefrontV5.ops.campanhas.noneNote",
          )}
        </span>
      </p>
    );
  const query = search.trim().toLocaleLowerCase();
  const filtered = options
    .filter(
      (option) =>
        option.id === draft.targetRef ||
        !query ||
        option.name.toLocaleLowerCase().includes(query),
    )
    .slice(0, 6);
  const missing =
    draft.targetRef && !options.some((option) => option.id === draft.targetRef);
  return (
    <div className="sfx-field">
      {(draft.targetKind === "PRODUCT" || draft.targetKind === "CATEGORY") &&
      !canViewCatalog ? (
        <p className="sfx-note">
          <Info size={16} aria-hidden="true" />
          <span>{t("storefrontV5.catalogPermission")}</span>
        </p>
      ) : null}
      {catalogFailed ? (
        <p className="sfx-field__error" role="alert">
          <CircleAlert size={15} aria-hidden="true" />
          <span>{t("storefrontV5.catalogFailed")}</span>
        </p>
      ) : null}
      <div className="sfx-inp sfx-inp--pre">
        <Search size={16} className="sfx-inp__pre" aria-hidden="true" />
        <input
          type="search"
          value={search}
          aria-label={t("storefrontV5.admin.destinationSearch")}
          placeholder={t("storefrontV5.admin.destinationSearch")}
          onChange={(event) => onSearch(event.target.value)}
        />
      </div>
      <div
        className="sfx-list"
        role="radiogroup"
        aria-label={t("storefrontV5.admin.destinationItem")}
      >
        {missing ? (
          <button
            type="button"
            role="radio"
            aria-checked
            className="sfx-li is-picked"
          >
            <span
              className="sfx-li__thumb sfx-li__thumb--sq"
              aria-hidden="true"
            >
              <Ticket size={18} />
            </span>
            <span className="sfx-li__t">
              {outside ? (
                // Nome de produto nao tem teto: o aviso corta em 2 linhas e
                // o texto inteiro fica no titulo.
                <b
                  className="sfx-li__clamp"
                  title={t("storefrontV5.admin.outsideDestination", {
                    name: outside,
                  })}
                >
                  {t("storefrontV5.admin.outsideDestination", {
                    name: outside,
                  })}
                </b>
              ) : (
                <b>{t("storefrontV5.admin.savedDestination")}</b>
              )}
            </span>
          </button>
        ) : null}
        {filtered.map((option) => {
          const picked = option.id === draft.targetRef;
          return (
            <button
              key={option.id}
              type="button"
              role="radio"
              aria-checked={picked}
              className={`sfx-li${picked ? " is-picked" : ""}`}
              onClick={() => onPick(option.id)}
            >
              <span
                className="sfx-li__thumb sfx-li__thumb--sq"
                style={
                  option.image
                    ? { backgroundImage: `url("${option.image}")` }
                    : undefined
                }
                aria-hidden="true"
              >
                {option.image ? null : <Ticket size={18} />}
              </span>
              <span className="sfx-li__t">
                <b>{option.name}</b>
              </span>
              {picked ? (
                <span className="sfx-okmark" aria-hidden="true">
                  <Check size={14} />
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
