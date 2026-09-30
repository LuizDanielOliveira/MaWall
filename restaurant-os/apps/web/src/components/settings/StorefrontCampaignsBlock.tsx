import { useEffect, useState, type CSSProperties, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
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
import { STOREFRONT_GRADIENTS } from "../../lib/storefront-gradient-presets";
import { StoreMediaField } from "../../ui/components/StoreMediaField";
import {
  AdminActions,
  AdminCheck,
  AdminField,
  AdminStatus,
} from "./storefront-admin-editor";
import {
  dateInput,
  dateOutput,
  useStorefrontCommand,
} from "./storefront-admin-command";
import type { StorefrontCampaignPreview } from "./StorefrontPreview";

type Campaign = StorefrontBanner | StorefrontStory;
type Draft = StorefrontBannerInput & {
  label: string;
  targetKind: NonNullable<StorefrontBannerInput["targetKind"]>;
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
export function StorefrontCampaignsBlock({
  token,
  canManage,
  canViewCatalog,
  storageConfigured,
  story = false,
  onPreview,
}: {
  token: string | null;
  canManage: boolean;
  canViewCatalog: boolean;
  storageConfigured: boolean;
  story?: boolean;
  onPreview?: (
    story: boolean,
    preview: StorefrontCampaignPreview | null,
  ) => void;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const command = useStorefrontCommand(token);
  const kind = story ? "stories" : "banners",
    key = ["storefront-admin", command.identity, kind];
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(empty(story));
  const [deleting, setDeleting] = useState<string | null>(null);
  const [dragged, setDragged] = useState<string | null>(null);
  const [targetSearch, setTargetSearch] = useState("");
  const [mediaBusy, setMediaBusy] = useState(false);
  useEffect(() => {
    onPreview?.(
      story,
      editing
        ? {
            id: editing,
            title: draft.title,
            label: draft.label,
            eyebrow: draft.eyebrow,
            imageUrl: draft.imageUrl,
            gradientKey: draft.gradientKey,
            emoji: draft.emoji,
          }
        : null,
    );
    return () => onPreview?.(story, null);
  }, [draft, editing, onPreview, story]);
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
    setDraft(
      item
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
        : empty(story),
    );
    command.setError(null);
  }
  const change = (patch: Partial<Draft>) =>
    setDraft((current) => ({ ...current, ...patch }));
  async function save(event: FormEvent) {
    event.preventDefault();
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
    const art = {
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
  const targetOptions =
    draft.targetKind === "PRODUCT"
      ? products.data
          ?.filter((x) => x.isActive)
          .map((x) => ({ id: x.id, name: x.name }))
      : draft.targetKind === "CATEGORY"
        ? categories.data
            ?.filter((x) => x.isActive)
            .map((x) => ({ id: x.id, name: x.name }))
        : draft.targetKind === "COUPON"
          ? coupons.data?.data.map((x) => ({ id: x.code, name: x.code }))
          : [
              { id: "coupons", name: t("storefrontV5.admin.coupons") },
              { id: "orders", name: t("storefrontV5.admin.orders") },
            ];
  return (
    <section className="sfp__block sfv__block">
      <h3>{t(`storefrontV5.admin.${kind}`)}</h3>
      <p className="sfv__hint">
        {t("storefrontV5.admin.campaignHint", { max: story ? 8 : 6 })}
      </p>
      <AdminStatus {...command} />
      {list.isError ? (
        <p role="alert">
          {t("storefrontV5.admin.loadFailed")}{" "}
          <button type="button" onClick={() => void list.refetch()}>
            {t("storefrontV5.admin.retry")}
          </button>
        </p>
      ) : null}
      {list.isPending ? (
        <p role="status">{t("storefrontV5.admin.loading")}</p>
      ) : null}
      {!editing ? (
        <button
          type="button"
          disabled={
            !canManage ||
            command.busy ||
            !list.data ||
            list.data.length >= (story ? 8 : 6)
          }
          onClick={() => open()}
        >
          {t("storefrontV5.admin.add")}
        </button>
      ) : null}
      <ol className="sfv__records">
        {list.data?.map((item, index) => (
          <li
            key={item.id}
            draggable={!command.busy}
            onDragStart={() => setDragged(item.id)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => {
              if (dragged) void move(dragged, item.id);
              setDragged(null);
            }}
          >
            <strong>{"title" in item ? item.title : item.label}</strong>
            <span>
              {t(
                item.active
                  ? "storefrontV5.admin.active"
                  : "storefrontV5.admin.paused",
              )}
            </span>
            <button
              type="button"
              disabled={command.busy}
              onClick={() => open(item)}
            >
              {t("storefrontV5.admin.edit")}
            </button>
            <button
              type="button"
              aria-label={t("storefrontV5.admin.moveUp")}
              disabled={command.busy || index === 0}
              onClick={() => void move(item.id, list.data![index - 1].id)}
            >
              ↑
            </button>
            <button
              type="button"
              aria-label={t("storefrontV5.admin.moveDown")}
              disabled={command.busy || index === list.data!.length - 1}
              onClick={() => void move(item.id, list.data![index + 1].id)}
            >
              ↓
            </button>
            <button
              type="button"
              disabled={command.busy}
              onClick={() => setDeleting(item.id)}
            >
              {t("storefrontV5.admin.remove")}
            </button>
            {deleting === item.id ? (
              <div
                role="group"
                aria-label={t("storefrontV5.admin.confirmRemove")}
              >
                <p>{t("storefrontV5.admin.confirmRemove")}</p>
                <button
                  type="button"
                  disabled={command.busy}
                  onClick={() => void remove(item.id)}
                >
                  {t("storefrontV5.admin.confirm")}
                </button>
                <button type="button" onClick={() => setDeleting(null)}>
                  {t("storefrontV5.admin.cancel")}
                </button>
              </div>
            ) : null}
          </li>
        ))}
      </ol>
      {editing ? (
        <form className="sfv__editor" onSubmit={(e) => void save(e)}>
          <fieldset disabled={command.busy || !canManage}>
            <AdminField
              field={story ? "label" : "title"}
              value={story ? draft.label : draft.title}
              maxLength={story ? 14 : 40}
              required
              onChange={(value) =>
                change(story ? { label: value } : { title: value })
              }
            />
            {!story ? (
              <>
                <AdminField
                  field="eyebrow"
                  value={draft.eyebrow ?? ""}
                  maxLength={24}
                  onChange={(eyebrow) => change({ eyebrow })}
                />
                <AdminField
                  field="subtitle"
                  value={draft.subtitle ?? ""}
                  maxLength={60}
                  onChange={(subtitle) => change({ subtitle })}
                />
              </>
            ) : null}
            <StoreMediaField
              draftOnly
              onBusyChange={setMediaBusy}
              label={t("storefrontV5.admin.image")}
              kind={story ? "STORE_LOGO" : "STORE_COVER"}
              value={draft.imageUrl ?? null}
              storageConfigured={storageConfigured}
              aspect={story ? 1 : 2.5}
              onChange={async (imageUrl) => {
                change({ imageUrl });
                return true;
              }}
            />
            {!draft.imageUrl ? (
              <>
                <label className="sfv__field">
                  <span>{t("storefrontV5.admin.gradient")}</span>
                  <select
                    value={draft.gradientKey ?? "ember"}
                    onChange={(e) =>
                      change({
                        gradientKey: e.target.value as StorefrontGradientKey,
                      })
                    }
                  >
                    {Object.keys(STOREFRONT_GRADIENTS).map((name) => (
                      <option key={name} value={name}>
                        {t(`storefrontV5.admin.gradient${name}`)}
                      </option>
                    ))}
                  </select>
                </label>
                <AdminField
                  field="emoji"
                  value={draft.emoji ?? ""}
                  maxLength={16}
                  onChange={(emoji) => change({ emoji })}
                />
              </>
            ) : !story ? (
              <>
                <AdminField
                  field="focalX"
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round((draft.focalX ?? 0.5) * 100)}
                  onChange={(x) => change({ focalX: Number(x) / 100 })}
                />
                <AdminField
                  field="focalY"
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round((draft.focalY ?? 0.5) * 100)}
                  onChange={(y) => change({ focalY: Number(y) / 100 })}
                />
              </>
            ) : null}
            <label className="sfv__field">
              <span>{t("storefrontV5.admin.destination")}</span>
              <select
                value={draft.targetKind}
                onChange={(e) =>
                  change({
                    targetKind: e.target.value as Draft["targetKind"],
                    targetRef: "",
                  })
                }
              >
                {(story
                  ? ["PRODUCT", "CATEGORY"]
                  : [
                      "NONE",
                      "PRODUCT",
                      "CATEGORY",
                      "COUPON",
                      "BUILDER",
                      "SCREEN",
                    ]
                ).map((value) => (
                  <option key={value} value={value}>
                    {t(`storefrontV5.admin.target${value}`)}
                  </option>
                ))}
              </select>
            </label>
            {!["NONE", "BUILDER"].includes(draft.targetKind) ? (
              <label className="sfv__field">
                <span>{t("storefrontV5.admin.destinationItem")}</span>
                <input
                  type="search"
                  value={targetSearch}
                  onChange={(event) => setTargetSearch(event.target.value)}
                  aria-label={t("storefrontV5.admin.destinationSearch")}
                />
                <select
                  value={draft.targetRef}
                  onChange={(event) =>
                    change({ targetRef: event.target.value })
                  }
                  required
                >
                  <option value="">{t("storefrontV5.admin.choose")}</option>
                  {draft.targetRef &&
                  !targetOptions?.some((x) => x.id === draft.targetRef) ? (
                    <option value={draft.targetRef}>
                      {t("storefrontV5.admin.savedDestination")}
                    </option>
                  ) : null}
                  {targetOptions
                    ?.filter(
                      (x) =>
                        x.id === draft.targetRef ||
                        x.name
                          .toLocaleLowerCase()
                          .includes(targetSearch.toLocaleLowerCase()),
                    )
                    .map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name}
                      </option>
                    ))}
                </select>
              </label>
            ) : null}
            {!canViewCatalog ? (
              <p className="sfv__hint">{t("storefrontV5.catalogPermission")}</p>
            ) : products.isError || categories.isError ? (
              <p role="alert">{t("storefrontV5.catalogFailed")}</p>
            ) : null}
            <AdminCheck
              field="active"
              checked={Boolean(draft.active)}
              onChange={(active) => change({ active })}
            />
            <AdminField
              field="startsAt"
              type="datetime-local"
              value={draft.startsAt}
              onChange={(startsAt) => change({ startsAt })}
            />
            <AdminField
              field="endsAt"
              type="datetime-local"
              value={draft.endsAt}
              onChange={(endsAt) => change({ endsAt })}
            />
            <div
              className={
                story
                  ? "sfv__campaign-preview is-story"
                  : "sfv__campaign-preview"
              }
              style={
                {
                  background: draft.imageUrl
                    ? undefined
                    : STOREFRONT_GRADIENTS[draft.gradientKey ?? "ember"],
                } as CSSProperties
              }
              aria-label={t("storefrontV5.admin.draftPreview")}
            >
              {draft.imageUrl ? (
                <img
                  src={draft.imageUrl}
                  alt=""
                  style={{
                    objectPosition: `${(draft.focalX ?? 0.5) * 100}% ${(draft.focalY ?? 0.5) * 100}%`,
                  }}
                />
              ) : (
                <span aria-hidden="true">{draft.emoji}</span>
              )}
              <strong>{story ? draft.label : draft.title}</strong>
              {!story ? (
                <>
                  <small>{draft.eyebrow}</small>
                  <p>{draft.subtitle}</p>
                </>
              ) : null}
            </div>
            <p className="sfv__hint">{t("storefrontV5.admin.draftPreview")}</p>
            <AdminActions
              busy={command.busy}
              saveDisabled={mediaBusy}
              onCancel={() => setEditing(null)}
            />
          </fieldset>
        </form>
      ) : null}
    </section>
  );
}
