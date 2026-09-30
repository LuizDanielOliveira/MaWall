import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  apiFetch,
  type Product,
  type StorefrontLoyaltyInput,
  type StorefrontLoyaltyRewardInput,
} from "../../lib/api";
import { storefrontAdminApi as api } from "../../lib/storefront-admin-api";
import { StoreMediaField } from "../../ui/components/StoreMediaField";
import {
  AdminActions,
  AdminCheck,
  AdminField,
  AdminStatus,
} from "./storefront-admin-editor";
import { useStorefrontCommand } from "./storefront-admin-command";

export function StorefrontLoyaltyBlock({
  token,
  canManageNetwork,
  canViewCatalog,
  storageConfigured,
}: {
  token: string | null;
  canManageNetwork: boolean;
  canViewCatalog: boolean;
  storageConfigured: boolean;
}) {
  const { t } = useTranslation();
  const command = useStorefrontCommand(token);
  const client = useQueryClient();
  const key = ["storefront-admin", command.identity, "loyalty"];
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api.loyalty(token!, { signal }),
    enabled: Boolean(token) && canManageNetwork,
  });
  const products = useQuery({
    queryKey: ["storefront-admin", command.identity, "products"],
    queryFn: ({ signal }) =>
      apiFetch<Product[]>("/products", { token: token!, signal }),
    enabled: Boolean(token) && canManageNetwork && canViewCatalog,
  });
  const [draft, setDraft] = useState<StorefrontLoyaltyInput | null>(null);
  const [rewardId, setRewardId] = useState<string | null>(null);
  const [mediaBusy, setMediaBusy] = useState(false);
  const [reward, setReward] = useState<StorefrontLoyaltyRewardInput>({
    name: "",
    productId: "",
    costPoints: 100,
    emoji: "🎁",
    imageUrl: null,
    active: true,
    sortOrder: 0,
  });
  const [deleting, setDeleting] = useState<string | null>(null);
  const change = (patch: Partial<StorefrontLoyaltyInput>) =>
    setDraft((current) => (current ? { ...current, ...patch } : current));
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!draft) return;
    const levels = draft.levels;
    if (
      levels.some(
        (x, i) =>
          !x.name.trim() ||
          !Number.isInteger(x.minPoints) ||
          x.minPoints < 0 ||
          (i > 0 && x.minPoints <= levels[i - 1].minPoints),
      )
    ) {
      command.setError(t("storefrontV5.admin.levelOrder"));
      return;
    }
    const result = await command.run(
      `loyalty:${JSON.stringify(draft)}`,
      (token, options) => api.updateLoyalty(token, draft, options),
    );
    if (result) {
      client.setQueryData(key, result);
      setDraft(null);
      void client.invalidateQueries({ queryKey: ["storefront-v5-published"] });
    }
  }
  async function saveReward(event: FormEvent) {
    event.preventDefault();
    if (mediaBusy) {
      command.setError(t("storefrontV5.media.wait"));
      return;
    }
    const result = await command.run(
      `reward:${rewardId}:${JSON.stringify(reward)}`,
      (token, options) =>
        rewardId === "new"
          ? api.createLoyaltyReward(token, reward, options)
          : api.updateLoyaltyReward(token, rewardId!, reward, options),
    );
    if (result) {
      setRewardId(null);
      await client.invalidateQueries({ queryKey: key });
    }
  }
  async function remove(id: string) {
    const result = await command.run(`reward:delete:${id}`, (token, options) =>
      api.deleteLoyaltyReward(token, id, options),
    );
    if (result) {
      setDeleting(null);
      await client.invalidateQueries({ queryKey: key });
    }
  }
  if (!canManageNetwork)
    return (
      <section className="sfp__block sfv__block">
        <h3>{t("storefrontV5.admin.loyalty")}</h3>
        <p>{t("storefrontV5.admin.networkOnly")}</p>
      </section>
    );
  return (
    <section className="sfp__block sfv__block">
      <h3>{t("storefrontV5.admin.loyalty")}</h3>
      <p className="sfv__hint">{t("storefrontV5.admin.loyaltyHint")}</p>
      <AdminStatus {...command} />
      {query.isError ? (
        <p role="alert">
          {t("storefrontV5.admin.loadFailed")}{" "}
          <button type="button" onClick={() => void query.refetch()}>
            {t("storefrontV5.admin.retry")}
          </button>
        </p>
      ) : null}
      {query.data && !draft ? (
        <>
          <p>
            {query.data.name} ·{" "}
            {t(
              query.data.enabled
                ? "storefrontV5.admin.active"
                : "storefrontV5.admin.paused",
            )}{" "}
            ·{" "}
            {t("storefrontV5.admin.pointsRate", {
              points: query.data.pointsPerReal,
            })}
          </p>
          <button
            type="button"
            disabled={command.busy}
            onClick={() =>
              setDraft({
                enabled: query.data!.enabled,
                name: query.data!.name,
                pointsPerReal: query.data!.pointsPerReal,
                ratingBonusPoints: query.data!.ratingBonusPoints,
                maxPointsPerDay: query.data!.maxPointsPerDay,
                pointsExpireMonths: query.data!.pointsExpireMonths,
                levels: query.data!.levels.map((x) => ({ ...x })),
              })
            }
          >
            {t("storefrontV5.admin.edit")}
          </button>
        </>
      ) : null}
      {query.data && !query.data.customerLoginResolved ? (
        <p className="sfv__hint">
          {t("storefrontV5.admin.verifiedPrerequisite")}
        </p>
      ) : null}
      {draft ? (
        <form onSubmit={(e) => void save(e)}>
          <fieldset disabled={command.busy}>
            <AdminCheck
              field="enabled"
              checked={draft.enabled}
              disabled={!query.data?.customerLoginResolved && !draft.enabled}
              onChange={(enabled) => change({ enabled })}
            />
            <AdminField
              field="name"
              value={draft.name}
              maxLength={24}
              required
              onChange={(name) => change({ name })}
            />
            {(
              [
                ["pointsPerReal", 1, 100],
                ["ratingBonusPoints", 0, 1000],
                ["maxPointsPerDay", 1, 100000],
                ["pointsExpireMonths", 0, 36],
              ] as const
            ).map(([field, min, max]) => (
              <AdminField
                key={field}
                field={field}
                type="number"
                min={min}
                max={max}
                value={draft[field]}
                required
                onChange={(value) => change({ [field]: Number(value) })}
              />
            ))}
            <p className="sfv__hint">{t("storefrontV5.admin.expiryHint")}</p>
            <h4>{t("storefrontV5.admin.levels")}</h4>
            {draft.levels.map((level, index) => (
              <div key={index} className="sfv__level">
                <AdminField
                  field="levelName"
                  value={level.name}
                  maxLength={16}
                  required
                  onChange={(name) =>
                    change({
                      levels: draft.levels.map((x, i) =>
                        i === index ? { ...x, name } : x,
                      ),
                    })
                  }
                />
                <AdminField
                  field="minPoints"
                  value={level.minPoints}
                  type="number"
                  min={0}
                  max={100000000}
                  required
                  onChange={(value) =>
                    change({
                      levels: draft.levels.map((x, i) =>
                        i === index ? { ...x, minPoints: Number(value) } : x,
                      ),
                    })
                  }
                />
                <button
                  type="button"
                  aria-label={t("storefrontV5.admin.removeLevel", {
                    name: level.name,
                  })}
                  onClick={() =>
                    change({
                      levels: draft.levels.filter((_, i) => i !== index),
                    })
                  }
                >
                  {t("storefrontV5.admin.remove")}
                </button>
              </div>
            ))}
            <button
              type="button"
              disabled={draft.levels.length >= 5}
              onClick={() =>
                change({
                  levels: [
                    ...draft.levels,
                    {
                      name: "",
                      minPoints: (draft.levels.at(-1)?.minPoints ?? -1) + 1,
                    },
                  ],
                })
              }
            >
              {t("storefrontV5.admin.addLevel")}
            </button>
            <AdminActions busy={command.busy} onCancel={() => setDraft(null)} />
          </fieldset>
        </form>
      ) : null}
      <h4>{t("storefrontV5.admin.rewards")}</h4>
      <ol className="sfv__records">
        {query.data?.rewards.map((item) => (
          <li key={item.id}>
            <strong>{item.name}</strong>
            <span>
              {t("storefrontV5.admin.rewardCost", { points: item.costPoints })}{" "}
              · {item.sortOrder}
            </span>
            <button
              type="button"
              disabled={command.busy}
              onClick={() => {
                setReward({
                  name: item.name,
                  productId: item.productId,
                  costPoints: item.costPoints,
                  emoji: item.emoji,
                  imageUrl: item.imageUrl,
                  active: item.active,
                  sortOrder: item.sortOrder,
                });
                setRewardId(item.id);
              }}
            >
              {t("storefrontV5.admin.edit")}
            </button>
            <button
              type="button"
              disabled={command.busy}
              onClick={() => setDeleting(item.id)}
            >
              {t("storefrontV5.admin.remove")}
            </button>
            {deleting === item.id ? (
              <div>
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
      {query.data && !rewardId ? (
        <button
          type="button"
          disabled={command.busy}
          onClick={() => {
            setReward({
              name: "",
              productId: "",
              costPoints: 100,
              emoji: "🎁",
              imageUrl: null,
              active: true,
              sortOrder: query.data!.rewards.length,
            });
            setRewardId("new");
          }}
        >
          {t("storefrontV5.admin.addReward")}
        </button>
      ) : null}
      {rewardId ? (
        <form onSubmit={(e) => void saveReward(e)}>
          <fieldset disabled={command.busy}>
            <AdminField
              field="name"
              value={reward.name}
              maxLength={40}
              required
              onChange={(name) => setReward({ ...reward, name })}
            />
            <AdminField
              field="costPoints"
              type="number"
              min={1}
              max={100000}
              value={reward.costPoints}
              required
              onChange={(value) =>
                setReward({ ...reward, costPoints: Number(value) })
              }
            />
            <label className="sfv__field">
              <span>{t("storefrontV5.admin.product")}</span>
              <select
                value={reward.productId}
                required
                onChange={(e) =>
                  setReward({ ...reward, productId: e.target.value })
                }
              >
                <option value="">{t("storefrontV5.admin.choose")}</option>
                {reward.productId &&
                !products.data?.some((x) => x.id === reward.productId) ? (
                  <option value={reward.productId}>
                    {t("storefrontV5.admin.savedProduct")}
                  </option>
                ) : null}
                {products.data
                  ?.filter((x) => x.isActive)
                  .map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
              </select>
            </label>
            {!canViewCatalog ? (
              <p>{t("storefrontV5.catalogPermission")}</p>
            ) : products.isError ? (
              <p role="alert">{t("storefrontV5.catalogFailed")}</p>
            ) : null}
            <AdminField
              field="emoji"
              value={reward.emoji ?? ""}
              maxLength={16}
              onChange={(emoji) => setReward({ ...reward, emoji })}
            />
            <StoreMediaField
              draftOnly
              onBusyChange={setMediaBusy}
              label={t("storefrontV5.admin.image")}
              kind="STORE_LOGO"
              value={reward.imageUrl ?? null}
              storageConfigured={storageConfigured}
              onChange={async (imageUrl) => {
                setReward((current) => ({ ...current, imageUrl }));
                return true;
              }}
            />
            <AdminField
              field="sortOrder"
              type="number"
              min={0}
              max={10000}
              value={reward.sortOrder ?? 0}
              required
              onChange={(value) =>
                setReward({ ...reward, sortOrder: Number(value) })
              }
            />
            <AdminCheck
              field="active"
              checked={Boolean(reward.active)}
              onChange={(active) => setReward({ ...reward, active })}
            />
            <div className="sfv__reward-preview">
              {reward.emoji} <strong>{reward.name}</strong> ·{" "}
              {t("storefrontV5.admin.rewardCost", {
                points: reward.costPoints,
              })}
            </div>
            <AdminActions
              busy={command.busy}
              saveDisabled={mediaBusy}
              onCancel={() => setRewardId(null)}
            />
          </fieldset>
        </form>
      ) : null}
    </section>
  );
}
