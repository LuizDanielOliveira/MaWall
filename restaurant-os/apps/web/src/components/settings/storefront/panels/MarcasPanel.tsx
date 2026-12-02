import { MAIN_STORE_ID, useBrandLens } from "../../../../lib/brand-lens";
import { askBrandSwitch } from "../../../../lib/brand-switch-guard";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, ExternalLink, Pencil, Plus, Store } from "lucide-react";
import { useContext, useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import type {
  StorefrontBrand,
  StorefrontBrandInput,
} from "../../../../lib/api";
import { ACCENT_PRESETS } from "../../../../design-system/v2/accent-runtime";
import { enderecoDoCardapio } from "../../../../lib/cardapio-entradas";
import { storefrontAdminApi as api } from "../../../../lib/storefront-admin-api";
import { StoreMediaField } from "../../../../ui/components/StoreMediaField";
import { useStorefrontCommand } from "../../storefront-admin-command";
import { useStorefrontEngine } from "../engine-context";
import { PanelHostContext, usePanelChrome } from "../panel-chrome";
import { BrandPartnerNotes } from "../home/AirSwitch";
import { brandPartnerStores, useBrandLive } from "../home/use-air-switch";
import { BrandSeparation } from "./BrandSeparation";
import { PanelNote, SwitchRow } from "../panel-kit";
import { previewBus } from "../preview-bus";
import { storefrontLink } from "../slug";

/*
 * Aparencia › Marcas: varias lojas para o cliente, uma operacao por dentro.
 * Cada marca tem endereco, logo, cor e as proprias categorias; cozinha,
 * entregas, estoque e caixa continuam sendo os desta filial.
 */
const NEW_BRAND = "new";
const DEFAULT_ACCENT = ACCENT_PRESETS[0].hex;

type Draft = {
  name: string;
  slug: string;
  description: string;
  logoUrl: string | null;
  coverUrl: string | null;
  accentColor: string | null;
};

const EMPTY_DRAFT: Draft = {
  name: "",
  slug: "",
  description: "",
  logoUrl: null,
  coverUrl: null,
  accentColor: null,
};

/** "Pizza da Vila" vira "pizza-da-vila": a sugestao que o dono pode trocar. */
function slugFromName(name: string) {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50);
}

function initialsOf(name: string) {
  return name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toLocaleUpperCase() ?? "")
    .join("");
}

export function MarcasPanel() {
  const { t } = useTranslation();
  const engine = useStorefrontEngine();
  const client = useQueryClient();
  const command = useStorefrontCommand(engine.token);
  const setBrandLive = useBrandLive(command);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [initial, setInitial] = useState<Draft>(EMPTY_DRAFT);
  const [slugTouched, setSlugTouched] = useState(false);
  const key = ["storefront-brands", engine.branchId];
  const list = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api.brands(engine.token as string, { signal }),
    enabled: Boolean(engine.token && engine.canManage),
  });
  const brands = list.data ?? [];
  const disabled = !engine.canManage || command.busy;
  // Marca que ja tem link nao fica sem: para parar de vender existe tirar do ar.
  const slugLost =
    !draft.slug &&
    Boolean(brands.find((brand) => brand.id === editing)?.slug);
  const canSave =
    draft.name.trim().length >= 2 &&
    !slugLost &&
    (draft.slug.length >= 3 || !draft.slug);
  const lens = useBrandLens();
  const mainStore = lens.brands.find((brand) => brand.id === MAIN_STORE_ID);

  function open(brand: StorefrontBrand | null) {
    setEditing(brand?.id ?? NEW_BRAND);
    setSlugTouched(Boolean(brand));
    const start = brand
      ? {
          name: brand.name,
          slug: brand.slug ?? "",
          description: brand.description ?? "",
          logoUrl: brand.logoUrl,
          coverUrl: brand.coverUrl,
          accentColor: brand.accentColor,
        }
      : EMPTY_DRAFT;
    setInitial(start);
    setDraft(start);
  }

  // Dentro de uma marca, este painel ja abre nela; escondido, nao segura nada.
  const host = useContext(PanelHostContext);
  const visible = host?.active ?? true;
  const locked = Boolean(host) && host?.panel !== "marcas";
  const openedFor = useRef<string | null>(null);
  const lensBrand =
    lens.activeBrand && lens.activeBrand.id !== MAIN_STORE_ID
      ? lens.activeBrand
      : null;
  const lensBrandId = lensBrand?.id ?? null;
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  useEffect(() => {
    // Trocar de marca com alteracao por salvar nao joga fora o que foi digitado:
    // ao salvar ou descartar, este efeito roda de novo e abre a marca ativa.
    if (editing && dirty) return;
    if (!visible || !lensBrand) {
      // So fecha o que este efeito abriu: quem escolheu na lista segue editando.
      if (openedFor.current && editing === openedFor.current) setEditing(null);
      openedFor.current = null;
      return;
    }
    if (openedFor.current === lensBrand.id) return;
    openedFor.current = lensBrand.id;
    open(lensBrand);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lensBrandId, visible, dirty]);

  async function refresh() {
    // O seletor le a mesma lista: o nome novo aparece nele na hora.
    await client.invalidateQueries({ queryKey: ["storefront-brands"] });
    void client.invalidateQueries({ queryKey: ["categories"] });
  }

  async function save(event?: FormEvent) {
    event?.preventDefault();
    if (!canSave || disabled) return;
    const body: StorefrontBrandInput = {
      name: draft.name.trim(),
      ...(draft.slug ? { slug: draft.slug } : {}),
      description: draft.description.trim() || null,
      logoUrl: draft.logoUrl,
      coverUrl: draft.coverUrl,
      accentColor: draft.accentColor,
    };
    const target = editing;
    const saved = await command.run(
      `brand:${target}:${JSON.stringify(body)}`,
      (token, options) =>
        target === NEW_BRAND
          ? api.createBrand(token, body, options)
          : api.updateBrand(token, target as string, body, options),
    );
    if (saved) {
      if (locked) setInitial(draft);
      else setEditing(null);
      await refresh();
    }
  }

  async function toggle(
    brand: StorefrontBrand,
    isActive: boolean,
    closeIfood: boolean,
  ) {
    // O mesmo gesto da chave do Inicio: primeiro a marca, depois o iFood.
    if (await setBrandLive(brand, isActive, closeIfood)) await refresh();
  }

  // Quem publica limpa no desmonte: nenhum rascunho sobrevive ao painel.
  useEffect(() => {
    if (!editing || !visible) return;
    previewBus.set({
      brandDraft: {
        id: editing,
        name: draft.name.trim() || t("storefrontV5.ops.marcas.add"),
        logoUrl: draft.logoUrl,
        coverUrl: draft.coverUrl,
        description: draft.description.trim() || null,
        accentColor: draft.accentColor,
      },
    });
    return () => previewBus.set({ brandDraft: null });
  }, [visible, draft.coverUrl, draft.description, editing, draft.name, draft.logoUrl, draft.accentColor, t]);

  usePanelChrome({
    footer: editing
      ? {
          mode: "draft",
          label: t("storefrontV5.ops.marcas.save"),
          dirty,
          saving: command.busy,
          error: command.error,
          canSave: canSave && engine.canManage,
          onSave: () => void save(),
          onDiscard: () => (locked ? setDraft(initial) : setEditing(null)),
        }
      : { mode: "list", hint: t("storefrontV5.ops.marcas.footer") },
    ...(editing && !locked
      ? {
          heading: {
            title:
              editing === NEW_BRAND
                ? t("storefrontV5.ops.marcas.add")
                : initial.name,
            back: {
              label: t("storefrontV5.ops.marcas.back"),
              onBack: () => setEditing(null),
            },
          },
        }
      : {}),
    ...(editing && locked
      ? { heading: { title: t("shell.brand.editing", { name: initial.name }) } }
      : {}),
  });

  if (editing) {
    const sharedNote =
      locked && (host?.panel === "sobre" || host?.panel === "cor")
        ? t(`shell.brand.${host.panel}Shared`)
        : null;
    return (
      <div className="sfx-pbody">
        {sharedNote ? (
          <p className="sfx-brand-note">
            <span>{sharedNote}</span>
            {mainStore ? (
              <button
                type="button"
                className="sfx-btn sfx-btn--ghost"
                onClick={() =>
                  askBrandSwitch(() => lens.selectBrand(MAIN_STORE_ID))
                }
              >
                {t("shell.brand.goMain", { name: mainStore.name })}
              </button>
            ) : null}
          </p>
        ) : null}
        <form className="sfx-part sfx-brand-editor" onSubmit={save}>
          <div className="sfx-field">
            <label className="sfx-field__label" htmlFor="sfx-brand-name">
              {t("storefrontV5.ops.marcas.name")}
            </label>
            <div className="sfx-inp">
              <input
                id="sfx-brand-name"
                value={draft.name}
                maxLength={60}
                autoComplete="off"
                autoFocus={!locked}
                disabled={disabled}
                placeholder={t("storefrontV5.ops.marcas.namePlaceholder")}
                onChange={(event) => {
                  const name = event.target.value;
                  setDraft((current) => ({
                    ...current,
                    name,
                    slug: slugTouched ? current.slug : slugFromName(name),
                  }));
                }}
              />
            </div>
          </div>
          <div className="sfx-field">
            <label className="sfx-field__label" htmlFor="sfx-brand-slug">
              {t("storefrontV5.ops.marcas.slug")}
            </label>
            <div className="sfx-inp sfx-inp--mono">
              <input
                id="sfx-brand-slug"
                value={draft.slug}
                maxLength={50}
                autoComplete="off"
                disabled={disabled}
                onChange={(event) => {
                  setSlugTouched(true);
                  setDraft((current) => ({
                    ...current,
                    slug: event.target.value
                      .toLowerCase()
                      .replace(/[^a-z0-9-]/g, ""),
                  }));
                }}
              />
            </div>
            <p className="sfx-field__hint">
              {draft.slug
                ? storefrontLink(draft.slug)
                : slugLost
                  ? t("shell.brand.slugRequired")
                  : t("storefrontV5.ops.marcas.slugHint")}
            </p>
          </div>
          <div className="sfx-field">
            <label className="sfx-field__label" htmlFor="sfx-brand-about">
              {t("storefrontV5.ops.marcas.description")}
            </label>
            <div className="sfx-inp">
              <textarea
                id="sfx-brand-about"
                rows={2}
                maxLength={280}
                value={draft.description}
                disabled={disabled}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    description: event.target.value,
                  }))
                }
              />
            </div>
          </div>
          <StoreMediaField
            kind="STORE_LOGO"
            shape="logo"
            value={draft.logoUrl}
            label={t("storefrontV5.ops.marcas.logo")}
            cta={t("storefrontV5.ops.media.dropLogo")}
            linkInput={false}
            disabled={disabled}
            storageConfigured={engine.data.imageStorageActive}
            draftOnly
            onChange={async (logoUrl) => {
              setDraft((current) => ({ ...current, logoUrl }));
              return true;
            }}
          />
          <StoreMediaField
            kind="STORE_COVER"
            shape="cover"
            value={draft.coverUrl}
            label={t("storefrontV5.fields.coverUrl")}
            cta={t("storefrontV5.ops.media.dropCover")}
            linkInput={false}
            disabled={disabled}
            storageConfigured={engine.data.imageStorageActive}
            draftOnly
            onChange={async (coverUrl) => {
              setDraft((current) => ({ ...current, coverUrl }));
              return true;
            }}
          />
          <div className="sfx-field">
            <label className="sfx-field__label" htmlFor="sfx-brand-color">
              {t("storefrontV5.ops.marcas.color")}
            </label>
            <div className="sfx-brand-color">
              <input
                id="sfx-brand-color"
                type="color"
                value={draft.accentColor ?? DEFAULT_ACCENT}
                disabled={disabled}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    accentColor: event.target.value,
                  }))
                }
              />
              {draft.accentColor ? (
                <button
                  type="button"
                  className="sfx-btn sfx-btn--ghost"
                  disabled={disabled}
                  onClick={() =>
                    setDraft((current) => ({ ...current, accentColor: null }))
                  }
                >
                  {t("storefrontV5.ops.marcas.colorReset")}
                </button>
              ) : (
                <span className="sfx-field__hint">
                  {t("storefrontV5.ops.marcas.colorHint")}
                </span>
              )}
            </div>
          </div>
        </form>
      </div>
    );
  }

  const addButton = (
    <button
      type="button"
      className="sfx-btn sfx-btn--primary"
      disabled={disabled}
      onClick={lens.openNewBrand}
    >
      <Plus size={16} aria-hidden="true" />
      {t("storefrontV5.ops.marcas.add")}
    </button>
  );

  return (
    <div className="sfx-pbody">
      <div className="sfx-part">
        {list.isError ? (
          <p className="sfx-field__error" role="alert">
            {t("storefrontV5.ops.marcas.loadFailed")}{" "}
            <button
              type="button"
              className="sfx-field__retry"
              onClick={() => void list.refetch()}
            >
              {t("storefrontV5.ops.marcas.retry")}
            </button>
          </p>
        ) : null}
        {command.error ? (
          <p className="sfx-field__error" role="alert">
            {command.error}
          </p>
        ) : null}
        {list.isSuccess && brands.length === 0 ? (
          <div className="sfx-empty">
            <span className="sfx-empty__art" aria-hidden="true">
              <Store size={26} />
            </span>
            <b>{t("storefrontV5.ops.marcas.emptyTitle")}</b>
            <span>{t("storefrontV5.ops.marcas.emptyHint")}</span>
            {addButton}
          </div>
        ) : null}
        {brands.length > 0 ? (
          <>
            <ol className="sfx-list sfx-brand-list">
              {mainStore ? (
                <li className="sfx-brand">
                  <span className="sfx-brand__mark" aria-hidden="true">
                    {mainStore.logoUrl ? (
                      <img src={mainStore.logoUrl} alt="" loading="lazy" />
                    ) : (
                      initialsOf(mainStore.name)
                    )}
                  </span>
                  <span className="sfx-brand__text">
                    <b>
                      {mainStore.name}{" "}
                      <span className="sfx-pill">
                        {t("shell.brand.mainBadge")}
                      </span>
                    </b>
                    {mainStore.slug ? (
                      <a
                        href={storefrontLink(mainStore.slug)}
                        target="_blank"
                        rel="noreferrer"
                      >
                        /{mainStore.slug}
                        <ExternalLink size={12} aria-hidden="true" />
                      </a>
                    ) : null}
                    <small>{t("shell.brand.mainMenu")}</small>
                  </span>
                  <button
                    type="button"
                    className="sfx-btn sfx-btn--ghost sfx-btn--icon"
                    aria-label={t("storefrontV5.ops.marcas.edit", {
                      name: mainStore.name,
                    })}
                    onClick={() => lens.selectBrand(MAIN_STORE_ID)}
                  >
                    <Pencil size={16} aria-hidden="true" />
                  </button>
                </li>
              ) : null}
              {brands.map((brand) => (
                <li key={brand.id} className="sfx-brand">
                  <span
                    className="sfx-brand__mark"
                    aria-hidden="true"
                    style={
                      brand.accentColor
                        ? { backgroundColor: brand.accentColor }
                        : undefined
                    }
                  >
                    {brand.logoUrl ? (
                      <img src={brand.logoUrl} alt="" loading="lazy" />
                    ) : (
                      initialsOf(brand.name)
                    )}
                  </span>
                  <span className="sfx-brand__text">
                    <b>{brand.name}</b>
                    {brand.slug ? (
                      <a
                        href={storefrontLink(brand.slug)}
                        target="_blank"
                        rel="noreferrer"
                      >
                        /{brand.slug}
                        <ExternalLink size={12} aria-hidden="true" />
                      </a>
                    ) : null}
                    <small>
                      {t("storefrontV5.ops.marcas.categories", {
                        count: brand.categoryCount,
                      })}
                    </small>
                  </span>
                  <button
                    type="button"
                    className="sfx-btn sfx-btn--ghost sfx-btn--icon"
                    aria-label={t("storefrontV5.ops.marcas.edit", {
                      name: brand.name,
                    })}
                    disabled={disabled}
                    onClick={() => open(brand)}
                  >
                    <Pencil size={16} aria-hidden="true" />
                  </button>
                  <div className="sfx-brand__switch">
                    <BrandLiveSwitch
                      brand={brand}
                      disabled={disabled}
                      onToggle={(next, closeIfood) =>
                        void toggle(brand, next, closeIfood)
                      }
                    />
                    <BrandPartnerNotes brandId={brand.id} />
                  </div>
                  <BrandSeparation
                    brand={brand}
                    disabled={disabled}
                    onDone={refresh}
                  />
                </li>
              ))}
            </ol>
            {addButton}
            <PanelNote>{t("storefrontV5.ops.marcas.categoriesNote")}</PanelNote>
            {engine.canViewCatalog ? (
              <a
                className="sfx-linkbtn sfx-self-start"
                href={enderecoDoCardapio("categorias")}
              >
                {t("storefrontV5.ops.marcas.categoriesLink")}
                <ChevronRight size={14} aria-hidden="true" />
              </a>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Desligar a marca aqui faz a mesma pergunta do Inicio e de Situacao, com a
 * caixa do iFood ja marcada a cada vez (decisao do dono): por este caminho a
 * marca saia do ar calada, e o iFood dela continuava vendendo.
 */
function BrandLiveSwitch({
  brand,
  disabled,
  onToggle,
}: {
  brand: StorefrontBrand;
  disabled: boolean;
  onToggle: (isActive: boolean, closeIfood: boolean) => void;
}) {
  const { t } = useTranslation();
  const [closePartners, setClosePartners] = useState(true);
  const stores = brandPartnerStores(brand);
  return (
    <SwitchRow
      label={t("storefrontV5.ops.marcas.activeNamed", { name: brand.name })}
      checked={brand.isActive}
      disabled={disabled}
      onChange={(next) => onToggle(next, !next && closePartners)}
      confirmOff={{
        question: t("shell.brand.confirmOffBrand", { name: brand.name }),
        keep: t("storefrontV5.shell.confirm.keep"),
        confirm: t("storefrontV5.shell.confirm.turnOffStore"),
        onAsk: () => setClosePartners(true),
        option: stores.length
          ? {
              label: t("shell.brand.closeIfood", {
                names: stores.map((store) => store.displayName).join(" · "),
              }),
              checked: closePartners,
              onChange: setClosePartners,
            }
          : undefined,
      }}
    />
  );
}
