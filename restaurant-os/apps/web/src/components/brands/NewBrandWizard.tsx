import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Check, X } from "lucide-react";
import { useId, useMemo, useRef, useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { useBrandLens } from "../../lib/brand-lens";
import { SLUG_SHAPE, storefrontLink } from "../settings/storefront/slug";
import {
  ACCENT_PRESETS,
  onBrandAccessible,
  parseHex,
} from "../../design-system/v2/accent-runtime";
import { ApiError, api, type StorefrontBrand } from "../../lib/api";
import { operatorErrorMessage } from "../../lib/operator-error";
import { storefrontAdminApi } from "../../lib/storefront-admin-api";
import { useDialogLifecycle } from "../../ui/dialog-lifecycle";
import { StoreMediaField } from "../../ui/components/StoreMediaField";
import { useStorefrontCommand } from "../settings/storefront-admin-command";
import { BrandLogo } from "../layout/BrandLogo";
import "./new-brand-wizard.css";

/*
 * NOVA MARCA, UMA PERGUNTA POR VEZ.
 *
 * Regra da tela: so entra pergunta que o sistema cumpre. Por isso a etapa de
 * operacao nao grava nada: marca, por definicao, divide cozinha, estoque,
 * entregadores e CNPJ. Quem responde "nao" esta descrevendo outra filial, e a
 * tela diz isso em vez de aceitar uma resposta que nada faria.
 */
const LAST_STEP = 5;
const PLAN_LIMIT_CODES = new Set([
  "COMMERCIAL_CAPABILITY_DISABLED",
  "INTEGRATION_CONNECTION_QUOTA_EXCEEDED",
]);
const OPERATION_KEYS = ["kitchen", "stock", "delivery", "fiscal"] as const;
type OperationKey = (typeof OPERATION_KEYS)[number];
type MenuMode = "ALL" | "SOME" | "NONE";

function slugFromName(name: string) {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50);
}

function YesNo({
  label,
  value,
  onChange,
}: {
  label: string;
  value: boolean;
  onChange: (value: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <span
      className={`nbw-yn${value ? "" : " is-no"}`}
      role="group"
      aria-label={label}
    >
      <i aria-hidden="true" />
      <button type="button" aria-pressed={value} onClick={() => onChange(true)}>
        {t("shell.brand.wizard.yes")}
      </button>
      <button
        type="button"
        aria-pressed={!value}
        onClick={() => onChange(false)}
      >
        {t("shell.brand.wizard.no")}
      </button>
    </span>
  );
}

export function NewBrandWizard({
  token,
  onClose,
  onCreated,
}: {
  token: string;
  onClose: () => void;
  onCreated: (brandId: string) => Promise<void> | void;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const command = useStorefrontCommand(token);
  const lens = useBrandLens();

  const [step, setStep] = useState(1);
  const [direction, setDirection] = useState<"next" | "back">("next");
  const [name, setName] = useState("");
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  // Comeca numa cor que nenhuma outra marca usa: duas lojas iguais confundem.
  const [accentColor, setAccentColor] = useState<string>(() => {
    // A primeira cor e a padrao do painel, a mesma da loja principal sem cor.
    const used = new Set([
      ACCENT_PRESETS[0].hex.toLowerCase(),
      ...lens.brands.map((brand) => brand.accentColor?.toLowerCase()),
    ]);
    return (
      ACCENT_PRESETS.find((preset) => !used.has(preset.hex.toLowerCase()))
        ?.hex ?? ACCENT_PRESETS[0].hex
    );
  });
  const [menuMode, setMenuMode] = useState<MenuMode>("ALL");
  const [picked, setPicked] = useState<string[]>([]);
  const [operation, setOperation] = useState<Record<OperationKey, boolean>>({
    kitchen: true,
    stock: true,
    delivery: true,
    fiscal: true,
  });
  const [hasStore, setHasStore] = useState(true);
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [hasIfood, setHasIfood] = useState(false);
  const [merchantId, setMerchantId] = useState("");
  const [created, setCreated] = useState<StorefrontBrand | null>(null);
  const [ifoodError, setIfoodError] = useState<string | null>(null);
  const [slugError, setSlugError] = useState<string | null>(null);
  const [logoBusy, setLogoBusy] = useState(false);
  const [linking, setLinking] = useState(false);
  const [ifoodLinked, setIfoodLinked] = useState(false);
  const [copied, setCopied] = useState(false);
  useDialogLifecycle(dialogRef, closeWizard);

  const categoriesQuery = useQuery({
    queryKey: ["categories", "new-brand"],
    queryFn: () => api.categories(token),
  });
  const productsQuery = useQuery({
    queryKey: ["products", "new-brand"],
    queryFn: () => api.products(token, { isActive: true }),
  });
  const configQuery = useQuery({
    queryKey: ["new-brand-storefront-config"],
    queryFn: ({ signal }) => api.storefront.config(token, signal),
  });
  const categories = useMemo(
    () => categoriesQuery.data ?? [],
    [categoriesQuery.data],
  );

  const effectiveSlug = slugTouched ? slug : slugFromName(name);
  const operationBlocked = OPERATION_KEYS.some((key) => !operation[key]);
  const nameOk = name.trim().length >= 2;
  const slugOk = !hasStore || SLUG_SHAPE.test(effectiveSlug);
  // O botao parado sempre diz por que: quem nao ve o motivo acha que travou.
  const why =
    step === 1 && logoBusy
      ? "whyLogo"
      : step === 1 && !nameOk
        ? "whyName"
        : step === 2 && menuMode === "SOME" && picked.length === 0
          ? "whyMenu"
          : step === 3 && operationBlocked
            ? "whyOperation"
            : step === 4 && !slugOk
              ? "whySlug"
              : null;
  const blocked = why !== null || command.busy || linking;

  const previewCategories = useMemo(() => {
    if (menuMode === "NONE") return [];
    return categories.filter(
      (category) => menuMode === "ALL" || picked.includes(category.id),
    );
  }, [categories, menuMode, picked]);
  const previewProducts = useMemo(() => {
    const ids = new Set(previewCategories.map((category) => category.id));
    return (productsQuery.data ?? [])
      .filter((product) => product.category && ids.has(product.category.id))
      .slice(0, 4);
  }, [previewCategories, productsQuery.data]);

  function go(next: number) {
    setDirection(next > step ? "next" : "back");
    setStep(next);
  }

  async function create() {
    setSlugError(null);
    const body = {
      name: name.trim(),
      ...(hasStore ? { slug: effectiveSlug } : {}),
      logoUrl,
      accentColor,
      menuMode,
      ...(menuMode === "SOME" ? { categoryIds: picked } : {}),
    };
    // A chave leva o corpo: corrigir o link e tentar de novo e outra tentativa.
    const brand = await command.run(
      `brand:new:${JSON.stringify(body)}`,
      (commandToken, options) =>
        storefrontAdminApi.createBrand(commandToken, body, options),
    );
    if (!brand) {
      // Endereco tomado e nome repetido voltam para o campo que pode resolver.
      setSlugError(t("shell.brand.wizard.createFailed"));
      return;
    }
    const merchant = merchantId.trim();
    if (hasIfood && merchant) {
      setLinking(true);
      try {
        await api.createManagedIfoodConnection(token, {
          displayName: `iFood ${brand.name}`.slice(0, 120),
          merchantId: merchant,
          brandId: brand.id,
        });
        setIfoodLinked(true);
      } catch (error) {
        setIfoodError(
          error instanceof ApiError &&
            PLAN_LIMIT_CODES.has(
              (error.payload as { code?: string } | null)?.code ?? error.code,
            )
            ? t("shell.brand.wizard.ifoodPlanLimit")
            : operatorErrorMessage(
                error,
                t,
                t("shell.brand.wizard.ifoodFailed"),
              ),
        );
      } finally {
        setLinking(false);
      }
    }
    // A loja ja existe: a tela seguinte diz o que falta para ela vender.
    setCreated(brand);
  }

  // Fechar no meio da criacao deixaria a marca criada e a lista velha.
  function closeWizard() {
    if (command.busy || linking) return;
    if (created) finishCreated();
    else onClose();
  }

  function finishCreated() {
    if (!created) return;
    void Promise.resolve(onCreated(created.id)).then(onClose);
  }

  const stepKey = `step${step}`;
  const summary = [
    [t("shell.brand.wizard.summary.name"), name.trim()],
    [
      t("shell.brand.wizard.summary.menu"),
      menuMode === "ALL"
        ? t("shell.brand.wizard.menu.all")
        : menuMode === "SOME"
          ? t("shell.brand.wizard.summary.menuSome", { count: picked.length })
          : t("shell.brand.wizard.menu.none"),
    ],
    [
      t("shell.brand.wizard.summary.operation"),
      t("shell.brand.wizard.summary.operationValue"),
    ],
    [
      t("shell.brand.wizard.summary.store"),
      hasStore ? storefrontLink(effectiveSlug) : t("shell.brand.wizard.no"),
    ],
    [
      t("shell.brand.wizard.summary.ifood"),
      !hasIfood
        ? t("shell.brand.wizard.no")
        : merchantId.trim()
          ? t("shell.brand.wizard.summary.ifoodNow")
          : t("shell.brand.wizard.summary.ifoodLater"),
    ],
  ];

  return (
    <div
      className="nbw-shade"
      data-ui-version="2"
      data-ui-scope="portal"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeWizard();
      }}
    >
      <div
        ref={dialogRef}
        className="nbw-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        style={
          {
            "--nbw-color": accentColor,
            "--nbw-on-color": onBrandAccessible(
              parseHex(accentColor) ?? { r: 0, g: 0, b: 0 },
            ),
          } as CSSProperties
        }
      >
        <div className="nbw-main">
          <header className="nbw-head">
            <div>
              <h2 id={titleId}>
                {created
                  ? t("shell.brand.wizard.doneTitle", { name: created.name })
                  : t(`shell.brand.wizard.${stepKey}.title`)}
              </h2>
              <p>
                {created
                  ? t("shell.brand.wizard.doneHint")
                  : t(`shell.brand.wizard.${stepKey}.hint`)}
              </p>
            </div>
            <button
              type="button"
              className="nbw-x"
              aria-label={t("shell.brand.wizard.close")}
              onClick={closeWizard}
            >
              <X size={18} />
            </button>
          </header>

          {created ? (
            <div className="nbw-body">
              {ifoodError ? (
                <p className="nbw-warn" role="alert">
                  <b>{t("shell.brand.wizard.ifoodFailed")}</b>
                  <span>{ifoodError}</span>
                </p>
              ) : null}
              <ol className="nbw-next">
                {menuMode === "ALL" ? null : (
                  <li>
                    <b>{t("shell.brand.wizard.nextMenu")}</b>
                    <small>{t("shell.brand.wizard.nextMenuHint")}</small>
                  </li>
                )}
                {created.productsWithoutCategory ? (
                  <li>
                    <b>
                      {t("shell.brand.wizard.nextOrphans", {
                        count: created.productsWithoutCategory,
                      })}
                    </b>
                    <small>{t("shell.brand.wizard.nextOrphansHint")}</small>
                  </li>
                ) : null}
                {created.slug ? (
                  <li>
                    <b>{t("shell.brand.wizard.nextLink")}</b>
                    <small>{storefrontLink(created.slug)}</small>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard
                          ?.writeText(storefrontLink(created.slug as string))
                          .then(() => setCopied(true))
                          .catch(() => undefined);
                      }}
                    >
                      {t(
                        copied
                          ? "shell.brand.wizard.nextCopied"
                          : "shell.brand.wizard.nextCopy",
                      )}
                    </button>
                  </li>
                ) : null}
                {ifoodLinked ? null : (
                  <li>
                    <b>{t("shell.brand.wizard.nextIfood")}</b>
                    <small>{t("shell.brand.wizard.ifoodLaterHint")}</small>
                  </li>
                )}
              </ol>
            </div>
          ) : (
            <>
              <div
                className="nbw-progress"
                role="progressbar"
                aria-label={t("shell.brand.wizard.progress", {
                  step,
                  total: LAST_STEP,
                })}
                aria-valuemin={1}
                aria-valuemax={LAST_STEP}
                aria-valuenow={step}
              >
                {Array.from({ length: LAST_STEP }, (_, index) => (
                  <i key={index} className={index < step ? "is-done" : ""} />
                ))}
              </div>

              <div
                key={step}
                className={`nbw-body${direction === "back" ? " is-back" : ""}`}
              >
                {step === 1 ? (
                  <>
                    <label className="nbw-field">
                      <span>{t("shell.brand.wizard.name")}</span>
                      <input
                        value={name}
                        maxLength={60}
                        autoFocus
                        placeholder={t("shell.brand.wizard.namePlaceholder")}
                        onChange={(event) => setName(event.target.value)}
                      />
                    </label>
                    <StoreMediaField
                      kind="STORE_LOGO"
                      shape="logo"
                      value={logoUrl}
                      label={t("shell.brand.wizard.logo")}
                      cta={t("shell.brand.wizard.logoCta")}
                      linkInput={false}
                      storageConfigured={
                        configQuery.data?.imageStorageActive ?? false
                      }
                      draftOnly
                      onBusyChange={setLogoBusy}
                      onChange={async (next) => {
                        setLogoUrl(next);
                        return true;
                      }}
                    />
                    <div className="nbw-field">
                      <span>{t("shell.brand.wizard.color")}</span>
                      <div className="nbw-swatches">
                        {ACCENT_PRESETS.map((preset) => (
                          <button
                            key={preset.hex}
                            type="button"
                            className={`nbw-swatch${accentColor === preset.hex ? " is-on" : ""}`}
                            style={{ backgroundColor: preset.hex }}
                            aria-label={preset.hex}
                            aria-pressed={accentColor === preset.hex}
                            onClick={() => setAccentColor(preset.hex)}
                          />
                        ))}
                        <label className="nbw-swatch-custom">
                          <span className="nbw-sr">
                            {t("shell.brand.wizard.colorOther")}
                          </span>
                          <input
                            type="color"
                            value={accentColor}
                            onChange={(event) =>
                              setAccentColor(event.target.value)
                            }
                          />
                        </label>
                      </div>
                    </div>
                  </>
                ) : null}

                {step === 2 ? (
                  <>
                    {(["ALL", "SOME", "NONE"] as const).map((mode) => (
                      <div key={mode}>
                        <button
                          type="button"
                          className={`nbw-option${menuMode === mode ? " is-on" : ""}`}
                          aria-pressed={menuMode === mode}
                          onClick={() => setMenuMode(mode)}
                        >
                          <span className="nbw-radio" aria-hidden="true" />
                          <span>
                            <b>
                              {t(`shell.brand.wizard.menu.${mode.toLowerCase()}`)}
                            </b>
                            <small>
                              {t(
                                `shell.brand.wizard.menu.${mode.toLowerCase()}Hint`,
                              )}
                            </small>
                          </span>
                        </button>
                        {mode === "SOME" && menuMode === "SOME" ? (
                          <div className="nbw-chips">
                            {categories.map((category) => {
                              const on = picked.includes(category.id);
                              return (
                                <button
                                  key={category.id}
                                  type="button"
                                  className={`nbw-chip${on ? " is-on" : ""}`}
                                  aria-pressed={on}
                                  onClick={() =>
                                    setPicked((current) =>
                                      on
                                        ? current.filter(
                                            (id) => id !== category.id,
                                          )
                                        : [...current, category.id],
                                    )
                                  }
                                >
                                  {category.name}
                                </button>
                              );
                            })}
                          </div>
                        ) : null}
                      </div>
                    ))}
                  </>
                ) : null}

                {step === 3 ? (
                  <>
                    {OPERATION_KEYS.map((key) => (
                      <div key={key} className="nbw-question">
                        <span>
                          <b>{t(`shell.brand.wizard.operation.${key}`)}</b>
                          <small>
                            {t(`shell.brand.wizard.operation.${key}Hint`)}
                          </small>
                        </span>
                        <YesNo
                          label={t(`shell.brand.wizard.operation.${key}`)}
                          value={operation[key]}
                          onChange={(value) =>
                            setOperation((current) => ({
                              ...current,
                              [key]: value,
                            }))
                          }
                        />
                      </div>
                    ))}
                    {operationBlocked ? (
                      <div className="nbw-warn" role="alert">
                        <span>
                          <b>{t("shell.brand.wizard.operation.otherBranch")}</b>
                          <span>
                            {t("shell.brand.wizard.operation.otherBranchHint")}
                          </span>
                        </span>
                        <button
                          type="button"
                          className="nbw-mini"
                          onClick={() =>
                            setOperation({
                              kitchen: true,
                              stock: true,
                              delivery: true,
                              fiscal: true,
                            })
                          }
                        >
                          {t("shell.brand.wizard.operation.reset")}
                        </button>
                      </div>
                    ) : null}
                  </>
                ) : null}

                {step === 4 ? (
                  <>
                    <div className="nbw-question">
                      <span>
                        <b>{t("shell.brand.wizard.channels.store")}</b>
                        <small>{t("shell.brand.wizard.channels.storeHint")}</small>
                      </span>
                      <YesNo
                        label={t("shell.brand.wizard.channels.store")}
                        value={hasStore}
                        onChange={setHasStore}
                      />
                    </div>
                    {hasStore ? (
                      <label className="nbw-field nbw-rise">
                        <span>{t("shell.brand.wizard.channels.link")}</span>
                        <input
                          value={effectiveSlug}
                          maxLength={50}
                          onChange={(event) => {
                            setSlugTouched(true);
                            setSlugError(null);
                            // Sem tirar o hifen no meio da digitacao.
                            setSlug(
                              event.target.value
                                .toLowerCase()
                                .replace(/[^a-z0-9-]/g, ""),
                            );
                          }}
                        />
                        {effectiveSlug ? (
                          <small>{storefrontLink(effectiveSlug)}</small>
                        ) : null}
                        {slugError ?? command.error ? (
                          <small className="nbw-error" role="alert">
                            {command.error ?? slugError}
                          </small>
                        ) : null}
                      </label>
                    ) : null}
                    <div className="nbw-question">
                      <span>
                        <b>{t("shell.brand.wizard.channels.ifood")}</b>
                        <small>{t("shell.brand.wizard.channels.ifoodHint")}</small>
                      </span>
                      <YesNo
                        label={t("shell.brand.wizard.channels.ifood")}
                        value={hasIfood}
                        onChange={setHasIfood}
                      />
                    </div>
                    {hasIfood ? (
                      <label className="nbw-field nbw-rise">
                        <span>{t("shell.brand.wizard.channels.ifoodId")}</span>
                        <input
                          value={merchantId}
                          maxLength={191}
                          autoCapitalize="none"
                          spellCheck={false}
                          placeholder="00000000-0000-0000-0000-000000000000"
                          onChange={(event) => setMerchantId(event.target.value)}
                        />
                      </label>
                    ) : null}
                    <div className="nbw-question">
                      <span>
                        <b>99</b>
                        <small>{t("shell.brand.wizard.channels.ninetyNine")}</small>
                      </span>
                      <span className="nbw-soon">
                        {t("shell.brand.wizard.channels.soon")}
                      </span>
                    </div>
                  </>
                ) : null}

                {step === 5 ? (
                  <>
                    {summary.map(([label, value]) => (
                      <div key={label} className="nbw-summary">
                        <span>{label}</span>
                        <b>{value}</b>
                      </div>
                    ))}
                    {command.error ? (
                      <p className="nbw-error" role="alert">
                        {command.error}
                      </p>
                    ) : null}
                  </>
                ) : null}
              </div>
            </>
          )}

          <footer className="nbw-foot">
            {why && !created ? (
              <small className="nbw-why" aria-live="polite">
                {t(`shell.brand.wizard.${why}`)}
              </small>
            ) : null}
            {created ? (
              <span />
            ) : (
              <button
                type="button"
                className="nbw-ghost"
                onClick={() => (step === 1 ? onClose() : go(step - 1))}
              >
                {step > 1 ? <ArrowLeft size={16} aria-hidden="true" /> : null}
                {step === 1
                  ? t("shell.brand.wizard.cancel")
                  : t("shell.brand.wizard.back")}
              </button>
            )}
            {created ? (
              <button
                type="button"
                className="nbw-primary"
                onClick={finishCreated}
              >
                {t("shell.brand.wizard.enter", { name: created.name })}
                <ArrowRight size={16} aria-hidden="true" />
              </button>
            ) : step === LAST_STEP ? (
              <button
                type="button"
                className="nbw-primary"
                disabled={blocked}
                onClick={() => void create()}
              >
                <Check size={16} aria-hidden="true" />
                {t("shell.brand.wizard.create")}
              </button>
            ) : (
              <button
                type="button"
                className="nbw-primary"
                disabled={blocked}
                onClick={() => go(step + 1)}
              >
                {t("shell.brand.wizard.next")}
                <ArrowRight size={16} aria-hidden="true" />
              </button>
            )}
          </footer>
        </div>

        <aside className="nbw-preview" aria-label={t("shell.brand.wizard.preview")}>
          <small>{t("shell.brand.wizard.preview")}</small>
          <div className="nbw-phone">
            <div className="nbw-phone__top">
              <BrandLogo
                brand={{
                  name: name.trim() || "?",
                  logoUrl,
                  accentColor,
                }}
                size={34}
              />
              <b>{name.trim() || t("shell.brand.wizard.previewName")}</b>
            </div>
            <div className="nbw-phone__hero">
              {name.trim() || t("shell.brand.wizard.previewName")}
            </div>
            {previewCategories.length > 0 ? (
              <>
                <div className="nbw-phone__chips">
                  {previewCategories.slice(0, 3).map((category) => (
                    <span key={category.id}>{category.name}</span>
                  ))}
                </div>
                {previewProducts.map((product) => (
                  <div key={product.id} className="nbw-phone__item">
                    {product.name}
                  </div>
                ))}
              </>
            ) : (
              <div className="nbw-phone__empty">
                {t("shell.brand.wizard.previewEmpty")}
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
