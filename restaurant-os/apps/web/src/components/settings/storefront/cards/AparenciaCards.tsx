import { MAIN_STORE_ID, useBrandLens } from "../../../../lib/brand-lens";
import { useTranslation } from "react-i18next";
import {
  Check,
  Clock,
  Info,
  MapPinned,
  Megaphone,
  MessageCircleMore,
  PhoneCall,
} from "lucide-react";
import { BrandStack } from "../../../layout/BrandLogo";
import { useStorefrontEngine } from "../engine-context";
import { openSignal } from "../signals";
import { initialsOf } from "../status-text";
import { useSignalInputs } from "../use-signals";
import { contactPhoneShown, firstCatalogPhoto } from "./card-signals";
import { MiniPhone } from "./MiniPhone";
import { SummaryCard } from "./SummaryCard";

/*
 * O QUADRO DE APARENCIA (SPEC §3; captura 12): cada cartao mostra um pedaco
 * do que o cliente ve — a capa com o logo e o nome, a folha de informacoes,
 * a cor e o tema, as duas entradas e o aviso no lugar dele. Tudo vem do que
 * esta na tela (gravado + rascunho), com as fotos reais da filial; o que
 * falta aparece como falta ("Sem capa"), nunca como imagem inventada.
 */
export function AparenciaCards() {
  const { t } = useTranslation();
  const engine = useStorefrontEngine();
  const inputs = useSignalInputs();
  const { view } = engine;
  const lens = useBrandLens();
  const lensActive = lens.activeBrand;
  const lensBrand =
    lensActive && lensActive.id !== MAIN_STORE_ID ? lensActive : null;
  const logo = engine.mediaPreview.logoUrl ?? view.logoUrl;
  const cover = engine.mediaPreview.coverUrl ?? view.coverUrl;
  const accent = engine.accentColor;
  const focal = view.coverFocal ?? { x: 50, y: 50 };
  const phoneOk = contactPhoneShown(view.contactPhone);
  const open = openSignal(inputs.hours, inputs.now);
  const closedNow = open?.kind === "closed" || open?.kind === "paused";
  const photo = firstCatalogPhoto(engine.catalog.data);
  return (
    <div className="sfx-board sfx-board--aparencia">
      <SummaryCard
        panel="marca"
        status={
          logo && cover ? (
            <span className="sfx-pill sfx-pill--ok">
              <Check size={13} aria-hidden="true" />
              {t("storefrontV5.cards.marca.complete")}
            </span>
          ) : (
            <span className="sfx-pill sfx-pill--warn">
              {t("storefrontV5.cards.marca.missing")}
            </span>
          )
        }
        value={
          lensBrand ? (
            lensBrand.slug ? (
              `/${lensBrand.slug}`
            ) : (
              t("shell.brand.noStore")
            )
          ) : (
          <>
            {view.networkName || t("storefrontV5.cards.marca.noNetwork")}
            <span className="sfx-muted">
              {t("storefrontV5.cards.marca.branch", {
                label: view.branchLabel || t("storefrontV5.ops.board.dash"),
              })}
            </span>
          </>
          )
        }
        sub={false}
        brief={
          logo && cover
            ? t("storefrontV5.cards.marca.complete")
            : t("storefrontV5.cards.marca.missing")
        }
      >
        <div
          className="sfx-marcavis"
          style={
            cover
              ? {
                  backgroundImage: `url("${cover}")`,
                  backgroundPosition: `${focal.x}% ${focal.y}%`,
                }
              : accent
                ? { backgroundColor: accent }
                : undefined
          }
        >
          {!cover ? (
            <span className="sfx-pill sfx-pill--warn sfx-marcavis__flag">
              {t("storefrontV5.cards.marca.noCover")}
            </span>
          ) : null}
          <span className="sfx-marcavis__t">
            <span
              className="sfx-marcavis__logo"
              style={logo ? { backgroundImage: `url("${logo}")` } : undefined}
              aria-hidden="true"
            >
              {logo ? null : initialsOf(engine.storeName)}
            </span>
            <span className="sfx-marcavis__name">
              {/* Marca nao tem frase propria: o aviso falaria de campo que nao existe. */}
              {lensBrand ? null : (
                <small>
                  {view.tagline || t("storefrontV5.cards.marca.noTagline")}
                </small>
              )}
              <b>{engine.storeName}</b>
            </span>
          </span>
          {!logo ? (
            <span className="sfx-pill sfx-pill--warn sfx-marcavis__flag sfx-marcavis__flag--l">
              {t("storefrontV5.cards.marca.noLogo")}
            </span>
          ) : null}
        </div>
      </SummaryCard>
      <SummaryCard
        panel="marcas"
        value={t("storefrontV5.cards.marcas.value")}
        brief={t("storefrontV5.cards.marcas.value")}
      >
        {lens.brands.length > 1 ? (
          <div className="sfx-brand-stores">
            <BrandStack brands={lens.brands} />
            <b>{t("shell.brand.yourStores", { count: lens.brands.length })}</b>
          </div>
        ) : null}
      </SummaryCard>

      <SummaryCard
        panel="sobre"
        sub={false}
        status={
          phoneOk ? null : (
            <span className="sfx-pill sfx-pill--warn">
              {t("storefrontV5.cards.sobre.noPhone")}
            </span>
          )
        }
        brief={
          view.description
            ? t("storefrontV5.cards.sobre.hasText")
            : t("storefrontV5.cards.sobre.noText")
        }
      >
        <div className="sfx-minisheet">
          <i className="sfx-minisheet__grab" aria-hidden="true" />
          <b>{engine.storeName}</b>
          <p>{view.description || t("storefrontV5.cards.sobre.empty")}</p>
          {phoneOk ? (
            <span
              className={`sfx-minisheet__btn${view.contactWhatsApp ? " is-wa" : ""}`}
            >
              {view.contactWhatsApp ? (
                <MessageCircleMore size={15} aria-hidden="true" />
              ) : (
                <PhoneCall size={15} aria-hidden="true" />
              )}
              {t(
                view.contactWhatsApp
                  ? "storefrontV5.cards.sobre.whatsapp"
                  : "storefrontV5.cards.sobre.call",
              )}
            </span>
          ) : (
            <span className="sfx-minisheet__btn is-off">
              <MapPinned size={15} aria-hidden="true" />
              {t("storefrontV5.cards.sobre.noPhone")}
            </span>
          )}
        </div>
      </SummaryCard>

      <SummaryCard
        panel="cor"
        sub={
          lensBrand
            ? t("shell.brand.colorOfBrand")
            : t("storefrontV5.cards.cor.sub")
        }
        brief={t(`storefrontV5.ops.cor.theme.${view.theme}`)}
      >
        <div className="sfx-corvis">
          <span
            className="sfx-corvis__sw"
            style={accent ? { backgroundColor: accent } : undefined}
          >
            <span className="sfx-mono">
              {accent
                ? accent.toUpperCase()
                : t("storefrontV5.ops.cor.noColor")}
            </span>
          </span>
          <span className="sfx-corvis__th">
            {(["light", "dark", "auto"] as const).map((theme) => (
              <span
                key={theme}
                className={view.theme === theme ? "is-on" : undefined}
              >
                <i
                  className={`sfx-thsw sfx-thsw--${theme}`}
                  aria-hidden="true"
                />
                {t(`storefrontV5.cards.cor.${theme}`)}
              </span>
            ))}
          </span>
        </div>
      </SummaryCard>

      <SummaryCard
        panel="entrada"
        sub={false}
        brief={t(`storefrontV5.ops.entrada.${view.homeVariant}`)}
      >
        <div className="sfx-entvis">
          {(["CAPA", "PROMO"] as const).map((kind) => (
            <span
              key={kind}
              className={view.homeVariant === kind ? "is-on" : undefined}
            >
              <MiniPhone
                kind={kind}
                size="md"
                cover={cover}
                logo={logo}
                accent={accent}
                banner={photo}
              />
              <small>{t(`storefrontV5.ops.entrada.${kind}`)}</small>
            </span>
          ))}
        </div>
      </SummaryCard>

      <SummaryCard
        panel="aviso"
        sub={false}
        status={
          view.notice ? (
            <span className="sfx-pill sfx-pill--ok">
              <Check size={13} aria-hidden="true" />
              {t("storefrontV5.cards.aviso.on")}
            </span>
          ) : (
            <span className="sfx-pill sfx-pill--off">
              {t("storefrontV5.cards.aviso.off")}
            </span>
          )
        }
        brief={view.notice || t("storefrontV5.cards.aviso.off")}
      >
        <div className="sfx-ministore">
          <span className="sfx-ministore__seg" aria-hidden="true">
            <i className="is-on">{t("storefrontV5.home.modes.pickup")}</i>
            <i>{t("storefrontV5.home.modes.delivery")}</i>
          </span>
          {view.notice && !closedNow ? (
            <span className="sfx-noticevis">
              <Info size={15} aria-hidden="true" />
              <span>{view.notice}</span>
            </span>
          ) : view.notice ? (
            <span className="sfx-noticevis sfx-noticevis--closed">
              <Clock size={15} aria-hidden="true" />
              <span>{t("storefrontV5.cards.aviso.closedNow")}</span>
            </span>
          ) : (
            <span className="sfx-noticevis sfx-noticevis--empty">
              <Megaphone size={15} aria-hidden="true" />
              <span>{t("storefrontV5.cards.aviso.empty")}</span>
            </span>
          )}
        </div>
      </SummaryCard>
    </div>
  );
}
