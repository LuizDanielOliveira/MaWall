import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Check,
  ChevronRight,
  Eye,
  MessageCircleMore,
  PhoneCall,
  RotateCcw,
  Store,
  SwatchBook,
  TriangleAlert,
} from "lucide-react";
import { dashboardSettingsPath } from "../../lib/dashboard-route";
import { useImageProbe } from "../../lib/image-probe";
import {
  adviseImage,
  formatImageBytes,
  type ImageUsage,
} from "../../lib/image-weight";
import { StoreMediaField } from "../../ui/components/StoreMediaField";
import {
  ACCENT_PRESETS,
  contrastRatio,
  onBrandAccessible,
  parseHex,
} from "../../design-system/v2/accent-runtime";
import { STOREFRONT_ORIGIN } from "../../lib/storefront-origin";
import {
  StorefrontChoiceField,
  StorefrontFieldStatus,
  StorefrontSwitchField,
  StorefrontTextField,
  type StorefrontBlockProps,
} from "./storefront-v5-fields";
import {
  setPreviewAccent,
  usePreviewAccent,
} from "./storefront/panels/preview-accent";

/**
 * As partes do bloco de identidade, uma por aba da casa nova (SPEC §3.1):
 * Marca › Fotos (A1, A2) e › Nomes (A3-A6), Sobre e contato › Sobre a loja
 * (A7) e › Contato (A8, A9), Cor e tema › Tema (A10) e › Cor da loja (A11).
 */
export type StorefrontIdentityPart =
  "photos" | "names" | "about" | "contact" | "theme" | "accent";

type IdentityProps = StorefrontBlockProps & {
  storeName: string;
  canManageNetwork: boolean;
  onMediaPreview: (field: "logoUrl" | "coverUrl", url: string | null) => void;
  /** A cor da filial (Personalizacao), so leitura aqui. */
  accentColor?: string;
  /** Identidade de autorizacao: a cor de teste da previa nao cruza filial. */
  identity: string;
  slug: string | null;
  part: StorefrontIdentityPart;
};

export function StorefrontIdentityBlock(props: IdentityProps) {
  switch (props.part) {
    case "photos":
      return <IdentityPhotos {...props} />;
    case "names":
      return <IdentityNames {...props} />;
    case "about":
      return (
        <div className="sfx-part">
          <AboutField {...props} />
        </div>
      );
    case "contact":
      return <IdentityContact {...props} />;
    case "theme":
      return <IdentityTheme {...props} />;
    case "accent":
      return <IdentityAccent {...props} />;
  }
}

/** As iniciais que a loja mostra sem logo (a mesma regra da loja). */
function initialsOf(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toLocaleUpperCase() ?? "")
    .join("");
}

/*
 * MARCA › FOTOS. O logo (quadrado, guia circular, sem alvo — a loja recorta
 * no circulo) e a capa (16:9, com o alvo do ponto focal gravado pelo servidor
 * desde o contrato c3: a loja usa o ponto como `object-position` no topo).
 * Embaixo, como o link aparece no WhatsApp: a mesma capa, o nome e a frase.
 */
function IdentityPhotos(props: IdentityProps) {
  const { t } = useTranslation();
  const { data } = props;
  const offline = !data.imageStorageActive;
  const focal = data.coverFocal
    ? { x: data.coverFocal.x / 100, y: data.coverFocal.y / 100 }
    : { x: 0.5, y: 0.5 };
  const link = props.slug ? `${STOREFRONT_ORIGIN}/pedir/${props.slug}` : null;
  const host = STOREFRONT_ORIGIN.replace(/^https?:\/\//, "");
  const title = data.networkName
    ? t("storefrontV5.ops.marca.waTitle", {
        store: props.storeName,
        network: data.networkName,
      })
    : props.storeName;
  return (
    <div className="sfx-part">
      {offline ? (
        <p className="sfx-note sfx-note--warn" role="status">
          <TriangleAlert size={16} aria-hidden="true" />
          <span>{t("storefrontV5.ops.media.offBanner")}</span>
        </p>
      ) : null}
      <div className="sfx-photos">
        <div className="sfx-photos__logo">
          <StoreMediaField
            kind="STORE_LOGO"
            shape="logo"
            value={data.logoUrl}
            label={t("storefrontV5.fields.logoUrl")}
            labelAside={
              <StorefrontFieldStatus
                states={props.states}
                field="logoUrl"
                detail={false}
              />
            }
            cta={t("storefrontV5.ops.media.dropLogo")}
            linkInput={false}
            disabled={props.disabled}
            storageConfigured={data.imageStorageActive}
            quietOff
            onDraft={(logoUrl) => props.onDraft({ logoUrl })}
            onPreview={(url) => props.onMediaPreview("logoUrl", url)}
            onChange={(logoUrl) => props.onCommit({ logoUrl })}
            hint={t("storefrontV5.ops.marca.logoHint", {
              initials: initialsOf(props.storeName) || "?",
            })}
          />
          <ImageWeightNote
            id="sfv-logo-weight"
            usage="logo"
            url={data.logoUrl ?? ""}
          />
        </div>
        <div className="sfx-photos__cover">
          <StoreMediaField
            kind="STORE_COVER"
            shape="cover"
            value={data.coverUrl}
            label={t("storefrontV5.fields.coverUrl")}
            labelAside={
              <>
                <span className="sfx-media__note">
                  {t("storefrontV5.ops.marca.coverNote")}
                </span>
                <StorefrontFieldStatus
                  states={props.states}
                  field="coverUrl"
                  detail={false}
                />
              </>
            }
            disabled={props.disabled}
            storageConfigured={data.imageStorageActive}
            quietOff
            focal={focal}
            onFocal={(x, y) =>
              void props.onCommit({
                coverFocal: { x: Math.round(x * 100), y: Math.round(y * 100) },
              })
            }
            onDraft={(coverUrl) => props.onDraft({ coverUrl })}
            onPreview={(url) => props.onMediaPreview("coverUrl", url)}
            onChange={(coverUrl) => props.onCommit({ coverUrl })}
          />
          <StorefrontFieldStatus
            states={props.states}
            field="coverFocal"
            detail
          />
          <ImageWeightNote
            id="sfv-cover-weight"
            usage="cover"
            url={data.coverUrl ?? ""}
          />
        </div>
      </div>
      {/* Recolhido de saida, como no desenho: a gaveta nao rola, e a
          previa do WhatsApp e consulta, nao ajuste. */}
      <details className="sfx-wa">
        <summary className="sfx-psec__title">
          <ChevronRight size={14} aria-hidden="true" className="sfx-wa__chev" />
          {t("storefrontV5.ops.marca.waTitleLabel")}
        </summary>
        <div className="sfx-wa__bubble">
          <div className="sfx-wa__card">
            <span
              className="sfx-wa__img"
              style={
                data.coverUrl
                  ? {
                      backgroundImage: `url("${data.coverUrl}")`,
                      backgroundPosition: `${data.coverFocal?.x ?? 50}% ${data.coverFocal?.y ?? 50}%`,
                    }
                  : props.accentColor
                    ? { backgroundColor: props.accentColor }
                    : undefined
              }
              aria-hidden="true"
            />
            <span className="sfx-wa__t">
              <b>{title}</b>
              <small>
                {data.description || t("storefrontV5.ops.marca.waFallback")}
              </small>
              <small>{host}</small>
            </span>
          </div>
          {link ? <span className="sfx-wa__url">{link}</span> : null}
        </div>
      </details>
    </div>
  );
}

/** MARCA › NOMES (A3-A6): o nome da filial e so leitura; rede exige `tenant.manage`. */
function IdentityNames(props: IdentityProps) {
  const { t } = useTranslation();
  return (
    <div className="sfx-part">
      <div className="sfx-field sfx-field--locked">
        <div className="sfx-field__top">
          <span className="sfx-field__label" id="sfx-store-name">
            {t("storefrontV5.panels.marca.storeName")}
          </span>
          <span className="sfx-fst">
            <Store size={13} aria-hidden="true" />
            {t("storefrontV5.ops.marca.fromBranch")}
          </span>
        </div>
        <p
          className="sfx-inp sfx-inp--readonly"
          aria-labelledby="sfx-store-name"
        >
          {props.storeName}
        </p>
        {/* Sem atalho "Abrir cadastro": o nome da filial nao se edita em
            nenhuma tela do painel da filial (so na plataforma), e um link
            para lugar nenhum seria pior que a frase. */}
        <p className="sfx-field__hint">
          {t("storefrontV5.ops.marca.storeNameHint")}
        </p>
      </div>
      <StorefrontTextField
        {...props}
        field="networkName"
        maxLength={48}
        disabled={props.disabled || !props.canManageNetwork}
        hint={
          props.canManageNetwork
            ? t("storefrontV5.ops.marca.networkHint")
            : t("storefrontV5.networkPermission")
        }
      />
      <div className="sfx-row2">
        <StorefrontTextField
          {...props}
          field="branchLabel"
          maxLength={24}
          hint={t("storefrontV5.ops.marca.branchLabelHint")}
        />
        <StorefrontTextField
          {...props}
          field="tagline"
          maxLength={48}
          hint={t("storefrontV5.ops.marca.taglineHint")}
        />
      </div>
    </div>
  );
}

function AboutField(props: IdentityProps) {
  const { t } = useTranslation();
  return (
    <StorefrontTextField
      {...props}
      field="description"
      maxLength={280}
      multiline
      rows={6}
      placeholder={t("storefrontV5.ops.sobre.placeholder")}
      hint={t("storefrontV5.ops.sobre.hint")}
    />
  );
}

/*
 * SOBRE E CONTATO › CONTATO. Com menos de 8 digitos a loja ESCONDE o telefone
 * (`apps/menu/src/components/StoreContact.tsx`); a frase diz isso antes de o
 * dono descobrir que o botao sumiu.
 */
function IdentityContact(props: IdentityProps) {
  const { t } = useTranslation();
  const digits = String(props.data.contactPhone ?? "").replace(
    /\D/g,
    "",
  ).length;
  const short = digits > 0 && digits < 8;
  return (
    <div className="sfx-part">
      <StorefrontTextField
        {...props}
        field="contactPhone"
        maxLength={24}
        mono
        inputMode="tel"
        sanitize={(value) => value.replace(/[^\d()+\-\s]/g, "")}
        hint={t("storefrontV5.ops.sobre.phoneHint")}
      />
      {short ? (
        <p className="sfx-note sfx-note--warn" role="status">
          <TriangleAlert size={16} aria-hidden="true" />
          <span>{t("storefrontV5.ops.sobre.phoneShort")}</span>
        </p>
      ) : null}
      <StorefrontSwitchField
        {...props}
        field="contactWhatsApp"
        icon={<MessageCircleMore size={19} />}
        label={t("storefrontV5.ops.sobre.whatsapp")}
        on={t("storefrontV5.ops.sobre.whatsappOn")}
        off={t("storefrontV5.ops.sobre.whatsappOff")}
      />
      <p className="sfx-lockline">
        <PhoneCall size={15} aria-hidden="true" />
        {t("storefrontV5.ops.sobre.contactNote")}
      </p>
    </div>
  );
}

/** A miniatura de um tema: a capa (ou a cor) e duas linhas no fundo do tema. */
function ThemeMini({
  theme,
  cover,
  accent,
}: {
  theme: "light" | "dark" | "auto";
  cover: string | null;
  accent?: string;
}) {
  return (
    <span className={`sfx-thmini sfx-thmini--${theme}`} aria-hidden="true">
      <span
        className="sfx-thmini__top"
        style={
          cover
            ? { backgroundImage: `url("${cover}")` }
            : accent
              ? { backgroundColor: accent }
              : undefined
        }
      />
      <i />
      <i />
      <em style={accent ? { backgroundColor: accent } : undefined} />
    </span>
  );
}

/** COR E TEMA › TEMA (A10): tres cartoes com miniatura; grava no toque. */
function IdentityTheme(props: IdentityProps) {
  const { t } = useTranslation();
  const options = (["light", "dark", "auto"] as const).map((value) => ({
    value,
    title: t(`storefrontV5.ops.cor.theme.${value}`),
    hint: t(`storefrontV5.ops.cor.theme.${value}Hint`),
    picture: (
      <ThemeMini
        theme={value}
        cover={props.data.coverUrl}
        accent={props.accentColor}
      />
    ),
  }));
  return (
    <div className="sfx-part">
      <StorefrontChoiceField
        {...props}
        field="theme"
        label={t("storefrontV5.ops.cor.themeLabel")}
        options={options}
        columns={3}
      />
      <p className="sfx-note">
        <Eye size={16} aria-hidden="true" />
        <span>{t("storefrontV5.ops.cor.themeNote")}</span>
      </p>
    </div>
  );
}

/*
 * COR E TEMA › COR DA LOJA (A11). A cor e a da FILIAL (Configuracoes ›
 * Personalizacao): gravar aqui seria outra rota e outra permissao. O painel
 * mostra a cor, o contraste MEDIDO do texto sobre ela e deixa experimentar
 * outra so na previa — nada grava, e a previa marca "Cor de teste".
 */
function IdentityAccent(props: IdentityProps) {
  const { t } = useTranslation();
  const accent = props.accentColor ?? null;
  const testing = usePreviewAccent(props.identity);
  // A amostra grande mostra a cor de TESTE quando ha uma (com o selo "Cor de
  // teste") e mede o contraste DELA: o "e se?" aparece aqui mesmo, sem
  // depender de quem mais escuta a escolha.
  const shown = testing ?? accent;
  const parsed = useMemo(() => (shown ? parseHex(shown) : null), [shown]);
  const ink = parsed ? onBrandAccessible(parsed) : null;
  const inkRgb = ink ? parseHex(ink) : null;
  const ratio = parsed && inkRgb ? contrastRatio(parsed, inkRgb) : null;
  // A tinta escolhida pela regra do sistema e clara (branco) ou escura: a
  // frase diz qual, sem repetir a cor literal aqui.
  const inkIsLight = inkRgb ? inkRgb.r + inkRgb.g + inkRgb.b > 600 : false;
  const [announced, setAnnounced] = useState<string | null>(null);
  return (
    <div className="sfx-part">
      <div className="sfx-corbig">
        <span
          className="sfx-corbig__sw"
          style={shown ? { backgroundColor: shown } : undefined}
          aria-hidden="true"
        />
        <div className="sfx-corbig__t">
          {testing ? (
            <span className="sfx-pill sfx-pill--warn sfx-self-start">
              <Eye size={13} aria-hidden="true" />
              {t("storefrontV5.ops.cor.testBadge")}
            </span>
          ) : (
            <span className="sfx-psec__title">
              {t("storefrontV5.ops.cor.branchColor")}
            </span>
          )}
          <b className="sfx-mono">
            {shown ? shown.toUpperCase() : t("storefrontV5.ops.cor.noColor")}
          </b>
          {ratio !== null ? (
            <span
              className={`sfx-contrast ${ratio >= 4.5 ? "is-ok" : "is-bad"}`}
            >
              {ratio >= 4.5 ? (
                <Check size={15} aria-hidden="true" />
              ) : (
                <TriangleAlert size={15} aria-hidden="true" />
              )}
              {t(
                inkIsLight
                  ? "storefrontV5.ops.cor.contrastLight"
                  : "storefrontV5.ops.cor.contrastDark",
                { ratio: ratio.toFixed(1).replace(".", ",") },
              )}
            </span>
          ) : null}
        </div>
      </div>
      <div className="sfx-field">
        <div className="sfx-field__top">
          <span className="sfx-field__label" id="sfx-test-accent">
            {t("storefrontV5.ops.cor.tryLabel")}
          </span>
          {testing ? (
            <button
              type="button"
              className="sfx-linkbtn"
              onClick={() => {
                setPreviewAccent(props.identity, null);
                setAnnounced(t("storefrontV5.ops.cor.tryReset"));
              }}
            >
              <RotateCcw size={14} aria-hidden="true" />
              {t("storefrontV5.ops.cor.tryReset")}
            </button>
          ) : null}
        </div>
        <div
          className="sfx-swrow"
          role="radiogroup"
          aria-labelledby="sfx-test-accent"
        >
          {ACCENT_PRESETS.map((preset) => {
            const checked =
              (testing ?? accent)?.toLowerCase() === preset.hex.toLowerCase();
            return (
              <button
                key={preset.id}
                type="button"
                role="radio"
                aria-checked={checked}
                className="sfx-swpick"
                style={{ backgroundColor: preset.hex }}
                aria-label={t("storefrontV5.ops.cor.tryOne", {
                  color: t(`storefrontV5.ops.cor.presets.${preset.id}`),
                })}
                onClick={() => {
                  const next =
                    accent && accent.toLowerCase() === preset.hex.toLowerCase()
                      ? null
                      : preset.hex;
                  setPreviewAccent(props.identity, next);
                  setAnnounced(
                    t("storefrontV5.ops.cor.tryOne", {
                      color: t(`storefrontV5.ops.cor.presets.${preset.id}`),
                    }),
                  );
                }}
              />
            );
          })}
        </div>
        <p className="sfx-field__hint">
          <Eye size={14} aria-hidden="true" />{" "}
          {t("storefrontV5.ops.cor.tryHint", {
            color: accent
              ? accent.toUpperCase()
              : t("storefrontV5.ops.cor.noColor"),
          })}
        </p>
        <span className="sfx-sr" role="status">
          {announced}
        </span>
      </div>
      <p className="sfx-note">
        <SwatchBook size={16} aria-hidden="true" />
        <span>{t("storefrontV5.ops.cor.whereNote")}</span>
      </p>
      <a
        className="sfx-btn sfx-self-start"
        href={dashboardSettingsPath("personalization")}
      >
        <SwatchBook size={16} aria-hidden="true" />
        {t("storefrontV5.ops.cor.openPersonalization")}
        <ChevronRight size={16} aria-hidden="true" />
      </a>
    </div>
  );
}

function ImageWeightNote({
  id,
  usage,
  url,
}: {
  id: string;
  usage: ImageUsage;
  url: string;
}) {
  const { t, i18n } = useTranslation();
  const probe = useImageProbe(url);

  // Medindo, nada: a linha "medindo" aparecia e sumia empurrando a gaveta.
  if (probe.status === "idle" || probe.status === "loading") return null;

  // A previa cai nas iniciais quando o endereco falha, e o bloco de falha dela
  // ja diz isso. Aqui basta nao mentir um veredito sobre foto que nao existe.
  if (probe.status === "broken") return null;

  const { measurement } = probe;
  const advice = adviseImage(usage, measurement);
  // Foto no tamanho certo nao pede acao: a nota so aparece quando ha o que
  // fazer (pesada ou crua). A gaveta nao rola (SPEC §2), e o aviso que
  // importa e o que manda trocar a foto.
  if (advice.level === "ok") return null;

  return (
    <p
      className={`sfx-weight sfp__weight--${advice.level}`}
      id={id}
      role="status"
    >
      <strong>
        {t("imageAdvice.size", {
          width: measurement.width,
          height: measurement.height,
        })}
        {measurement.bytes === null ? null : (
          <>
            {" · "}
            {t("imageAdvice.weight", {
              size: formatImageBytes(measurement.bytes, i18n.language),
              seconds: advice.slow4gSeconds,
            })}
          </>
        )}
      </strong>
      <span>
        {t(`imageAdvice.${advice.level}`, {
          shown: advice.shownWidth,
          ideal: advice.idealWidth,
        })}
      </span>
    </p>
  );
}
