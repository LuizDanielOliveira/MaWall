import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Check,
  Link2,
  PackagePlus,
  Search,
  Unlink,
} from "lucide-react";
import { useMemo, useState, type ComponentType } from "react";
import { useTranslation } from "react-i18next";
import { usePermissions } from "../../auth/permissions";
import { ApiError } from "../../lib/api-error";
import {
  api,
  type IntegrationConnection,
  type IntegrationProductLinks,
} from "../../lib/api";
import { operatorErrorMessage } from "../../lib/operator-error";
import {
  partnerNameKey,
  sameNameCandidates,
} from "../../lib/ifood-product-links";
import {
  formatCurrency,
  moneyInputErrorKey,
  parseMoneyInput,
} from "../../ui/formatters";

/** Mesmos limites do servidor (`integration-product-links.service.ts`). */
const REASON_MIN = 12;
const REASON_MAX = 500;
const NAME_MAX = 160;
const CODE_MAX = 120;
const BATCH_MAX = 200;

/** Codigos de recusa com frase propria nesta tela. */
const KNOWN_ERRORS = new Set([
  "INTEGRATION_PRODUCT_LINK_DOES_NOT_COVER_ISSUE",
  "INTEGRATION_PRODUCT_LINK_DUPLICATED",
  "INTEGRATION_PRODUCT_LINK_CODE_INVALID",
  "INTEGRATION_PRODUCT_LINK_NAME_REQUIRED",
  "INTEGRATION_PRODUCT_LINK_REASON_REQUIRED",
  "INTEGRATION_PRODUCT_LINK_PRODUCT_NOT_FOUND",
  "INTEGRATION_PRODUCT_LINK_NOT_FOUND",
  "INTEGRATION_PRODUCT_LINK_CATEGORY_INVALID",
  "INTEGRATION_PRODUCT_LINK_ISSUE_NOT_FOUND",
  "INTEGRATION_PRODUCT_LINK_PRICE_INVALID",
  "INTEGRATION_CONNECTION_TERMINAL",
]);

/** O que o operador preenche em "Criar produto e vincular" de um item retido. */
type CreateDraft = { issueId: string; categoryId: string; price: string };

export type AuthoritySlotProps = {
  token: string;
  connection: IntegrationConnection;
  onNotice: (message: string) => void;
  onError: (value: unknown) => void;
  /**
   * Oferece "Usar o padrao do piloto" enquanto a politica e a padrao. So o
   * piloto pede (este componente monta com `integration-orders-prepare`, o
   * gate do PUT); a central operacional nao.
   */
  pilotDefault?: boolean;
};

type Product = IntegrationProductLinks["products"][number];
type Draft = { name: string; code: string };

/**
 * "Preparar os pedidos reais", dentro do cartao da conexao iFood.
 *
 * Existe porque, no piloto de pedidos (so `IFOOD_ORDERS_ENABLED`), a central
 * operacional inteira fica fechada, e com ela as duas coisas sem as quais o
 * primeiro pedido real se perde: quem manda no pedido (autoridade) e o vinculo
 * de cada item do iFood a um produto daqui. Pedido com item sem vinculo fica
 * retido, fora da fila de aceite, e o iFood o cancela em 8 minutos.
 *
 * Nao faz chamada nenhuma ao iFood: le e grava so aqui dentro.
 */
export function IfoodOrdersPreparation({
  token,
  connection,
  authorityPanel: AuthorityPanel,
}: {
  token: string;
  connection: IntegrationConnection;
  /** A matriz de autoridade da central, recebida pronta (sem importar a central). */
  authorityPanel?: ComponentType<AuthoritySlotProps>;
}) {
  const { t } = useTranslation();
  const { can } = usePermissions();
  // O servidor exige as duas (o guard pede TODAS): sem `product.manage` o
  // botao nem aparece, em vez de levar a um 403.
  const canCreateProduct = can("settings.manage") && can("product.manage");
  const client = useQueryClient();
  const [createDraft, setCreateDraft] = useState<CreateDraft | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [serverSearch, setServerSearch] = useState("");
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [reason, setReason] = useState(() =>
    t("integrations.center.prepare.reason.default"),
  );
  const [confirmBulk, setConfirmBulk] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const live =
    connection.status === "ACTIVE" || connection.status === "DEGRADED";
  const queryKey = [
    "integrations",
    connection.publicId,
    "product-links",
    serverSearch,
  ];
  const links = useQuery({
    queryKey,
    queryFn: () =>
      api.integrationProductLinks(token, connection.publicId, serverSearch),
    staleTime: 15_000,
    // Com a loja recebendo, um item retido aparece a cada leitura do iFood
    // (30 s). Quem esta nesta tela precisa ve-lo sem recarregar.
    refetchInterval: live ? 30_000 : false,
  });

  const reasonText = reason.trim();
  const reasonReady =
    reasonText.length >= REASON_MIN && reasonText.length <= REASON_MAX;

  const refresh = () =>
    client.invalidateQueries({
      queryKey: ["integrations", connection.publicId, "product-links"],
    });
  const say = (message: string) => {
    setError(null);
    setNotice(message);
  };
  const fail = (value: unknown) => {
    setNotice(null);
    setError(describeError(value, t));
  };

  const save = useMutation({
    mutationFn: (input: {
      links: Array<{
        productId: string;
        partnerName: string;
        partnerCode: string | null;
      }>;
      issueId?: string;
    }) =>
      api.saveIntegrationProductLinks(token, connection.publicId, {
        links: input.links,
        reason: reasonText,
        ...(input.issueId ? { issueId: input.issueId } : {}),
      }),
    onSuccess: (result, input) => {
      setDrafts((current) => {
        const next = { ...current };
        for (const link of input.links) delete next[link.productId];
        return next;
      });
      if (input.issueId) {
        setPicks((current) => {
          const next = { ...current };
          delete next[input.issueId as string];
          return next;
        });
      }
      say(
        result.resolvedIssues > 0
          ? t("integrations.center.prepare.notice.resolved")
          : input.links.length > 1
            ? t("integrations.center.prepare.notice.savedMany", {
                count: result.saved,
              })
            : t("integrations.center.prepare.notice.saved"),
      );
      void refresh();
    },
    onError: fail,
  });
  const unlink = useMutation({
    mutationFn: (productId: string) =>
      api.unlinkIntegrationProduct(token, connection.publicId, productId, {
        reason: reasonText,
      }),
    onSuccess: (_result, productId) => {
      setDrafts((current) => {
        const next = { ...current };
        delete next[productId];
        return next;
      });
      say(t("integrations.center.prepare.notice.removed"));
      void refresh();
    },
    onError: fail,
  });
  const createProduct = useMutation({
    mutationFn: (input: {
      issueId: string;
      categoryId: string;
      priceCents: number;
    }) =>
      api.createIntegrationProductFromHeld(token, connection.publicId, {
        ...input,
        reason: reasonText,
      }),
    onSuccess: (result) => {
      setCreateDraft(null);
      setCreateError(null);
      say(
        t("integrations.center.prepare.create.done", {
          name: result.productName,
        }),
      );
      void refresh();
    },
    // O erro fica no proprio item, junto do que o operador acabou de preencher.
    onError: (value) => setCreateError(describeError(value, t, "create")),
  });
  const busy = save.isPending || unlink.isPending || createProduct.isPending;

  const data = links.data;
  const categories = data?.categories ?? [];

  function openCreate(issueId: string) {
    setCreateError(null);
    setCreateDraft({
      issueId,
      categoryId: categories.length === 1 ? categories[0].id : "",
      price: "",
    });
  }

  function submitCreate() {
    if (!createDraft) return;
    const price = parseMoneyInput(createDraft.price);
    if (!price.ok) {
      setCreateError(t(moneyInputErrorKey(price.code)));
      return;
    }
    setCreateError(null);
    createProduct.mutate({
      issueId: createDraft.issueId,
      categoryId: createDraft.categoryId,
      priceCents: price.cents,
    });
  }
  const filter = partnerNameKey(search);
  const shown = useMemo(
    () =>
      (data?.products ?? []).filter(
        (product) =>
          !filter ||
          partnerNameKey(product.name).includes(filter) ||
          partnerNameKey(product.sku ?? "").includes(filter),
      ),
    [data, filter],
  );
  const activeTotal = (data?.products ?? []).filter(
    (product) => product.isActive,
  ).length;
  const activeLinked = (data?.products ?? []).filter(
    (product) => product.isActive && product.link,
  ).length;
  const bulk = data ? sameNameCandidates(data) : { ready: [], skipped: 0 };
  const pickable = (data?.products ?? [])
    .filter((product) => product.isActive)
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name));

  const draftOf = (product: Product): Draft =>
    drafts[product.id] ?? {
      name: product.link?.partnerName ?? product.name,
      code: product.link?.partnerCode ?? "",
    };
  const editDraft = (product: Product, patch: Partial<Draft>) =>
    setDrafts((current) => ({
      ...current,
      [product.id]: { ...draftOf(product), ...patch },
    }));

  function saveRow(product: Product) {
    const draft = draftOf(product);
    save.mutate({
      links: [
        {
          productId: product.id,
          partnerName: draft.name.trim(),
          partnerCode: draft.code.trim() || null,
        },
      ],
    });
  }

  async function saveSameName() {
    setConfirmBulk(false);
    for (let start = 0; start < bulk.ready.length; start += BATCH_MAX) {
      const chunk = bulk.ready.slice(start, start + BATCH_MAX);
      try {
        await save.mutateAsync({
          links: chunk.map((product) => ({
            productId: product.id,
            partnerName: product.name.trim(),
            partnerCode: null,
          })),
        });
      } catch {
        // `onError` ja mostrou o motivo; o resto do lote nao vai.
        return;
      }
    }
  }

  return (
    <section
      className="ifood-prepare"
      aria-labelledby={`ifood-prepare-title-${connection.publicId}`}
    >
      <header className="ifood-prepare-header">
        <h4 id={`ifood-prepare-title-${connection.publicId}`}>
          {t("integrations.center.prepare.title")}
        </h4>
        <p>{t("integrations.center.prepare.intro")}</p>
      </header>

      {notice && (
        <p className="ifood-prepare-notice" role="status">
          <Check size={15} aria-hidden="true" />
          {notice}
        </p>
      )}
      {error && (
        <p className="ifood-prepare-error" role="alert">
          <AlertTriangle size={15} aria-hidden="true" />
          {error}
        </p>
      )}

      {data && data.held.length > 0 && (
        <div className="ifood-prepare-held" role="alert">
          <strong>
            {t("integrations.center.prepare.held.title", {
              count: data.held.length,
            })}
          </strong>
          <p>{t("integrations.center.prepare.held.body")}</p>
          <ul>
            {data.held.map((item) => {
              const chosen = pickable.find(
                (product) => product.id === picks[item.issueId],
              );
              const partnerName =
                item.partnerName ??
                t("integrations.center.prepare.held.noName");
              return (
                <li key={item.issueId}>
                  <div className="ifood-prepare-held-item">
                    <strong>“{partnerName}”</strong>
                    <small>
                      {[
                        item.partnerCode
                          ? t("integrations.center.prepare.held.code", {
                              code: item.partnerCode,
                            })
                          : null,
                        item.quantity !== null
                          ? t("integrations.center.prepare.held.quantity", {
                              count: item.quantity,
                            })
                          : null,
                        item.externalOrderId
                          ? t("integrations.center.prepare.held.order", {
                              order: item.externalOrderId.slice(0, 8),
                            })
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                  </div>
                  <label className="ifood-prepare-pick">
                    <span>{t("integrations.center.prepare.held.pick")}</span>
                    <select
                      value={picks[item.issueId] ?? ""}
                      disabled={busy}
                      onChange={(event) =>
                        setPicks((current) => ({
                          ...current,
                          [item.issueId]: event.target.value,
                        }))
                      }
                    >
                      <option value="">
                        {t("integrations.center.prepare.held.pickPlaceholder")}
                      </option>
                      {pickable.map((product) => (
                        <option key={product.id} value={product.id}>
                          {product.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    className="cust-primary"
                    disabled={
                      busy || !chosen || !reasonReady || !item.partnerName
                    }
                    onClick={() =>
                      chosen &&
                      item.partnerName &&
                      save.mutate({
                        issueId: item.issueId,
                        links: [
                          {
                            productId: chosen.id,
                            partnerName: item.partnerName,
                            partnerCode: item.partnerCode,
                          },
                        ],
                      })
                    }
                  >
                    <Link2 size={15} aria-hidden="true" />
                    {t("integrations.center.prepare.held.link")}
                  </button>
                  {canCreateProduct &&
                    item.partnerName &&
                    createDraft?.issueId !== item.issueId && (
                      <button
                        type="button"
                        className="cust-ghost ifood-prepare-create-open"
                        disabled={
                          busy || !reasonReady || categories.length === 0
                        }
                        onClick={() => openCreate(item.issueId)}
                      >
                        <PackagePlus size={15} aria-hidden="true" />
                        {t("integrations.center.prepare.create.open")}
                      </button>
                    )}
                  {chosen?.link && (
                    <small className="ifood-prepare-replace">
                      {t("integrations.center.prepare.held.replaceWarning", {
                        name:
                          chosen.link.partnerName ??
                          chosen.link.partnerCode ??
                          "",
                      })}
                    </small>
                  )}
                  {canCreateProduct &&
                    item.partnerName &&
                    categories.length === 0 && (
                      <small className="ifood-prepare-replace">
                        {t("integrations.center.prepare.create.noCategories")}
                      </small>
                    )}
                  {createDraft?.issueId === item.issueId && (
                    <div
                      className="ifood-prepare-create"
                      role="group"
                      aria-label={t("integrations.center.prepare.create.aria", {
                        name: partnerName,
                      })}
                    >
                      <p className="ifood-prepare-create-lead">
                        {t("integrations.center.prepare.create.lead", {
                          name: partnerName,
                        })}
                      </p>
                      <div className="ifood-prepare-create-fields">
                        <label className="ifood-prepare-pick">
                          <span>
                            {t("integrations.center.prepare.create.category")}
                          </span>
                          <select
                            value={createDraft.categoryId}
                            disabled={createProduct.isPending}
                            onChange={(event) => {
                              setCreateError(null);
                              setCreateDraft({
                                ...createDraft,
                                categoryId: event.target.value,
                              });
                            }}
                          >
                            <option value="">
                              {t(
                                "integrations.center.prepare.create.categoryPlaceholder",
                              )}
                            </option>
                            {categories.map((category) => (
                              <option key={category.id} value={category.id}>
                                {category.name}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="ifood-prepare-pick ifood-prepare-price">
                          <span>
                            {t("integrations.center.prepare.create.price")}
                          </span>
                          <input
                            value={createDraft.price}
                            inputMode="decimal"
                            autoComplete="off"
                            maxLength={20}
                            placeholder={formatCurrency(0)}
                            disabled={createProduct.isPending}
                            aria-invalid={createError ? true : undefined}
                            onChange={(event) => {
                              setCreateError(null);
                              setCreateDraft({
                                ...createDraft,
                                price: event.target.value,
                              });
                            }}
                            onKeyDown={(event) => {
                              if (
                                event.key === "Enter" &&
                                createDraft.categoryId &&
                                reasonReady &&
                                !busy
                              ) {
                                submitCreate();
                              }
                            }}
                          />
                        </label>
                        <div className="ifood-prepare-create-actions">
                          <button
                            type="button"
                            className="cust-primary"
                            disabled={
                              busy ||
                              !reasonReady ||
                              !createDraft.categoryId ||
                              !createDraft.price.trim()
                            }
                            aria-busy={createProduct.isPending || undefined}
                            onClick={submitCreate}
                          >
                            <PackagePlus size={15} aria-hidden="true" />
                            {t(
                              createProduct.isPending
                                ? "integrations.center.prepare.create.submitting"
                                : "integrations.center.prepare.create.submit",
                            )}
                          </button>
                          <button
                            type="button"
                            className="cust-ghost"
                            disabled={createProduct.isPending}
                            onClick={() => {
                              setCreateDraft(null);
                              setCreateError(null);
                            }}
                          >
                            {t("integrations.center.prepare.create.cancel")}
                          </button>
                        </div>
                      </div>
                      {createError ? (
                        <p className="ifood-prepare-create-error" role="alert">
                          <AlertTriangle size={14} aria-hidden="true" />
                          <span>{createError}</span>
                        </p>
                      ) : (
                        !reasonReady && (
                          <small className="ifood-prepare-create-hint">
                            {t("integrations.center.prepare.reason.tooShort")}
                          </small>
                        )
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <ol className="ifood-prepare-steps">
        {AuthorityPanel && (
          <li>
            <h5>{t("integrations.center.prepare.authority.step")}</h5>
            <p>{t("integrations.center.prepare.authority.hint")}</p>
            <AuthorityPanel
              token={token}
              connection={connection}
              onNotice={say}
              onError={fail}
              pilotDefault
            />
          </li>
        )}
        <li>
          <h5>{t("integrations.center.prepare.menu.step")}</h5>
          <p>{t("integrations.center.prepare.menu.hint")}</p>

          <label className="ifood-prepare-reason">
            <span>{t("integrations.center.prepare.reason.label")}</span>
            <input
              value={reason}
              maxLength={REASON_MAX}
              disabled={busy}
              onChange={(event) => setReason(event.target.value)}
            />
            {!reasonReady && (
              <small>{t("integrations.center.prepare.reason.tooShort")}</small>
            )}
          </label>

          {links.isLoading ? (
            <p role="status">{t("integrations.center.prepare.loading")}</p>
          ) : links.isError || !data ? (
            <div className="ifood-prepare-error" role="alert">
              <AlertTriangle size={15} aria-hidden="true" />
              <span>{t("integrations.center.prepare.loadError")}</span>
              <button
                type="button"
                className="cust-ghost"
                onClick={() => void links.refetch()}
              >
                {t("integrations.center.prepare.retry")}
              </button>
            </div>
          ) : (
            <>
              <div className="ifood-prepare-toolbar">
                <label className="ifood-prepare-search">
                  <Search size={15} aria-hidden="true" />
                  <input
                    type="search"
                    value={search}
                    placeholder={t("integrations.center.prepare.menu.search")}
                    aria-label={t(
                      "integrations.center.prepare.menu.searchAria",
                    )}
                    onChange={(event) => setSearch(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && data.truncated) {
                        setServerSearch(search.trim());
                      }
                    }}
                  />
                </label>
                <span className="ifood-prepare-progress">
                  {t("integrations.center.prepare.menu.progress", {
                    linked: activeLinked,
                    total: activeTotal,
                  })}
                </span>
                {bulk.ready.length > 0 && !confirmBulk && (
                  <button
                    type="button"
                    className="cust-ghost"
                    disabled={busy || !reasonReady}
                    onClick={() => setConfirmBulk(true)}
                  >
                    <Link2 size={15} aria-hidden="true" />
                    {t("integrations.center.prepare.menu.bulk", {
                      count: bulk.ready.length,
                    })}
                  </button>
                )}
              </div>

              {confirmBulk && (
                <div className="ifood-prepare-confirm" role="group">
                  <p>
                    {t("integrations.center.prepare.menu.bulkConfirm", {
                      count: bulk.ready.length,
                    })}
                  </p>
                  {bulk.skipped > 0 && (
                    <small>
                      {t("integrations.center.prepare.menu.bulkSkipped", {
                        count: bulk.skipped,
                      })}
                    </small>
                  )}
                  <div>
                    <button
                      type="button"
                      className="cust-primary"
                      disabled={busy || !reasonReady}
                      onClick={() => void saveSameName()}
                    >
                      {t("integrations.center.prepare.menu.confirm")}
                    </button>
                    <button
                      type="button"
                      className="cust-ghost"
                      onClick={() => setConfirmBulk(false)}
                    >
                      {t("integrations.center.prepare.menu.cancel")}
                    </button>
                  </div>
                </div>
              )}

              {data.truncated && (
                <p className="ifood-prepare-hint">
                  {t("integrations.center.prepare.menu.truncated")}
                </p>
              )}

              {shown.length === 0 ? (
                <p className="ifood-prepare-hint">
                  {t("integrations.center.prepare.menu.empty")}
                </p>
              ) : (
                <div className="ifood-prepare-table-wrap">
                  <table className="ifood-prepare-table">
                    <thead>
                      <tr>
                        <th scope="col">
                          {t(
                            "integrations.center.prepare.menu.columns.product",
                          )}
                        </th>
                        <th scope="col">
                          {t("integrations.center.prepare.menu.columns.name")}
                        </th>
                        <th scope="col">
                          {t("integrations.center.prepare.menu.columns.code")}
                        </th>
                        <th scope="col">
                          {t("integrations.center.prepare.menu.columns.state")}
                        </th>
                        <th scope="col">
                          <span className="sr-only">
                            {t(
                              "integrations.center.prepare.menu.columns.actions",
                            )}
                          </span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {shown.map((product) => {
                        const draft = draftOf(product);
                        const name = draft.name.trim();
                        const code = draft.code.trim();
                        const changed = product.link
                          ? name !== (product.link.partnerName ?? "") ||
                            code !== (product.link.partnerCode ?? "")
                          : true;
                        const valid =
                          name.length > 0 &&
                          name.length <= NAME_MAX &&
                          code.length <= CODE_MAX &&
                          !/\s/.test(code);
                        const state = product.link
                          ? changed && drafts[product.id]
                            ? "changed"
                            : "linked"
                          : product.isActive
                            ? "unlinked"
                            : "inactive";
                        return (
                          <tr key={product.id} className={`is-${state}`}>
                            <th scope="row">
                              <span>{product.name}</span>
                              {product.sku && <small>{product.sku}</small>}
                              {!product.hasKitchenStation &&
                                product.isActive && (
                                  <small className="ifood-prepare-warn">
                                    {t(
                                      "integrations.center.prepare.menu.noStation",
                                    )}
                                  </small>
                                )}
                            </th>
                            <td>
                              <input
                                value={draft.name}
                                maxLength={NAME_MAX}
                                disabled={busy}
                                aria-label={t(
                                  "integrations.center.prepare.menu.nameAria",
                                  { product: product.name },
                                )}
                                onChange={(event) =>
                                  editDraft(product, {
                                    name: event.target.value,
                                  })
                                }
                              />
                            </td>
                            <td>
                              <input
                                value={draft.code}
                                maxLength={CODE_MAX}
                                disabled={busy}
                                aria-label={t(
                                  "integrations.center.prepare.menu.codeAria",
                                  { product: product.name },
                                )}
                                onChange={(event) =>
                                  editDraft(product, {
                                    code: event.target.value,
                                  })
                                }
                              />
                            </td>
                            <td>
                              <span className="ifood-prepare-state">
                                {t(
                                  `integrations.center.prepare.menu.state.${state}`,
                                )}
                              </span>
                            </td>
                            <td className="ifood-prepare-row-actions">
                              {(!product.link || changed) && (
                                <button
                                  type="button"
                                  className="cust-primary"
                                  disabled={busy || !valid || !reasonReady}
                                  onClick={() => saveRow(product)}
                                >
                                  {t(
                                    product.link
                                      ? "integrations.center.prepare.menu.save"
                                      : "integrations.center.prepare.menu.link",
                                  )}
                                </button>
                              )}
                              {product.link && (
                                <button
                                  type="button"
                                  className="cust-ghost"
                                  disabled={busy || !reasonReady}
                                  aria-label={t(
                                    "integrations.center.prepare.menu.unlinkAria",
                                    { product: product.name },
                                  )}
                                  onClick={() => unlink.mutate(product.id)}
                                >
                                  <Unlink size={15} aria-hidden="true" />
                                  {t("integrations.center.prepare.menu.unlink")}
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {data.otherLinks.length > 0 && (
                <p className="ifood-prepare-hint">
                  {t("integrations.center.prepare.menu.other", {
                    count: data.otherLinks.length,
                  })}
                </p>
              )}
            </>
          )}
        </li>
      </ol>
    </section>
  );
}

/**
 * Frase da recusa. O 409 de item ja vinculado traz o nome do outro produto no
 * corpo, e a tela o diz; o resto vai pelo tradutor comum das telas de operacao.
 */
function describeError(
  value: unknown,
  t: (key: string, values?: Record<string, unknown>) => string,
  action: "link" | "create" = "link",
) {
  if (value instanceof ApiError) {
    const payload =
      value.payload && typeof value.payload === "object"
        ? (value.payload as Record<string, unknown>)
        : {};
    const code = typeof payload.code === "string" ? payload.code : null;
    // O 409 sem codigo do criar vem do cardapio (`ProductsService.create`):
    // ja existe produto com esse nome. O caminho e vincular a ele.
    if (action === "create" && value.status === 409 && !code) {
      return t("integrations.center.prepare.create.nameTaken");
    }
    if (action === "create" && value.status === 403 && !code) {
      return t("integrations.center.prepare.create.forbidden");
    }
    if (code === "INTEGRATION_PRODUCT_LINK_TAKEN") {
      return typeof payload.productName === "string"
        ? t("integrations.center.prepare.errors.takenBy", {
            name: payload.productName,
          })
        : t("integrations.center.prepare.errors.taken");
    }
    if (code && KNOWN_ERRORS.has(code)) {
      return t(`integrations.center.prepare.errors.${code}`);
    }
  }
  return operatorErrorMessage(
    value,
    t,
    t(
      action === "create"
        ? "integrations.center.prepare.create.generic"
        : "integrations.center.prepare.errors.generic",
    ),
  );
}
