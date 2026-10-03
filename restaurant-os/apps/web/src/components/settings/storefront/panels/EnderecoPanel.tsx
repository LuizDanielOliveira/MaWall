import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CircleAlert, Info, Route, TriangleAlert } from "lucide-react";
import { useStorefrontEngine } from "../engine-context";
import { usePanelChrome, usePanelTab } from "../panel-chrome";
import { PanelTab } from "../panel-kit";
import { SLUG_SHAPE, STOREFRONT_ORIGIN, normalizeSlug } from "../slug";

/*
 * Avancado › Endereco do link (P2, P3). Trocar o endereco e PARA SEMPRE: o
 * anterior fica reservado e redireciona, e os QR impressos continuam
 * funcionando pelo redirecionamento. Por isso o rodape "Trocar endereco" so
 * PERGUNTA — a troca acontece no "Trocar endereco" da confirmacao, no lugar.
 *
 * O rascunho mora no motor (`slugDraft`): fechar a gaveta nao perde o que foi
 * digitado. A recusa do servidor (endereco ja usado) aparece na faixa de
 * falha da gaveta, com o motivo que ele deu.
 */
const SLUG_MAX = 50;

export function EnderecoPanel() {
  const { t } = useTranslation();
  const engine = useStorefrontEngine();
  const { tab } = usePanelTab();
  const { data } = engine;
  const [asking, setAsking] = useState(false);
  const keep = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (asking) keep.current?.focus();
  }, [asking]);
  const normalized = normalizeSlug(engine.slugDraft);
  const current = data.slug ?? "";
  const dirty = Boolean(normalized) && normalized !== current;
  const valid = SLUG_SHAPE.test(normalized);
  const host = STOREFRONT_ORIGIN.replace(/^https?:\/\//, "");
  useEffect(() => {
    if (!dirty) setAsking(false);
  }, [dirty]);
  usePanelChrome({
    footer:
      tab === "anteriores"
        ? { mode: "simple" }
        : {
            mode: "draft",
            label: t(
              current
                ? "storefrontV5.ops.endereco.change"
                : "storefrontV5.ops.endereco.use",
            ),
            dirty,
            saving: engine.claim.isPending,
            canSave: valid && engine.canManage,
            onSave: () => setAsking(true),
            onDiscard: () => {
              setAsking(false);
              engine.setSlugDraft(current);
            },
          },
  });
  return (
    <div className="sfx-pbody">
      <PanelTab tab="endereco">
        <div className="sfx-part">
          {current ? (
            <div className="sfx-field">
              <span className="sfx-field__label" id="sfx-slug-current">
                {t("storefrontV5.ops.endereco.current")}
              </span>
              <p className="sfx-urlpill" aria-labelledby="sfx-slug-current">
                <span>
                  {host}
                  {t("storefrontV5.ops.endereco.pathPrefix")}
                  <b>{current}</b>
                </span>
              </p>
            </div>
          ) : null}
          <div className={`sfx-field${dirty && !valid ? " is-error" : ""}`}>
            <div className="sfx-field__top">
              <label className="sfx-field__label" htmlFor="sfx-slug-input">
                {t(
                  current
                    ? "storefrontV5.ops.endereco.newLabel"
                    : "storefrontV5.ops.endereco.chooseLabel",
                )}
              </label>
              <span className="sfx-field__count" aria-hidden="true">
                {t("storefrontV5.ops.field.count", {
                  used: normalized.length,
                  max: SLUG_MAX,
                })}
              </span>
            </div>
            <div className="sfx-inp sfx-inp--mono">
              <input
                id="sfx-slug-input"
                type="text"
                value={engine.slugDraft}
                maxLength={SLUG_MAX}
                placeholder={t("storefrontV5.ops.endereco.placeholder")}
                disabled={!engine.canManage}
                spellCheck={false}
                autoCapitalize="off"
                autoComplete="off"
                aria-invalid={dirty && !valid}
                aria-describedby="sfx-slug-hint"
                onChange={(event) => engine.setSlugDraft(event.target.value)}
                onBlur={() => engine.setSlugDraft(normalized || current)}
              />
            </div>
            <p className="sfx-field__hint" id="sfx-slug-hint">
              {t("storefrontV5.ops.endereco.preview")}{" "}
              <b className="sfx-mono">
                {host}
                {t("storefrontV5.ops.endereco.pathPrefix")}
                {normalized || t("storefrontV5.ops.endereco.ellipsis")}
              </b>
            </p>
            {dirty && !valid ? (
              <p className="sfx-field__error" role="alert">
                <CircleAlert size={15} aria-hidden="true" />
                <span>{t("storefrontV5.ops.endereco.invalid")}</span>
              </p>
            ) : null}
          </div>
          {asking && dirty && valid ? (
            <div
              className="sfx-confirm"
              role="group"
              aria-label={t("storefrontV5.ops.endereco.askTitle", {
                slug: normalized,
              })}
            >
              <p className="sfx-confirm__question">
                <TriangleAlert size={16} aria-hidden="true" />
                {t("storefrontV5.ops.endereco.askTitle", { slug: normalized })}
              </p>
              <p className="sfx-confirm__text">
                {current
                  ? t("storefrontV5.ops.endereco.askBody", { old: current })
                  : t("storefrontV5.ops.endereco.askFirst")}
              </p>
              <div className="sfx-confirm__actions">
                <button
                  type="button"
                  className="sfx-btn sfx-btn--danger"
                  disabled={engine.claim.isPending || !engine.canManage}
                  onClick={() => {
                    setAsking(false);
                    engine.claim.mutate(normalized);
                  }}
                >
                  {t(
                    current
                      ? "storefrontV5.ops.endereco.change"
                      : "storefrontV5.ops.endereco.use",
                  )}
                </button>
                <button
                  ref={keep}
                  type="button"
                  className="sfx-btn"
                  onClick={() => setAsking(false)}
                >
                  {t("storefrontV5.ops.endereco.back")}
                </button>
              </div>
            </div>
          ) : null}
          {current ? (
            <p className="sfx-note sfx-note--warn">
              <TriangleAlert size={16} aria-hidden="true" />
              <span>{t("storefrontV5.ops.endereco.irreversible")}</span>
            </p>
          ) : (
            <p className="sfx-note">
              <Info size={16} aria-hidden="true" />
              <span>{t("storefrontV5.ops.endereco.tip")}</span>
            </p>
          )}
        </div>
      </PanelTab>
      <PanelTab tab="anteriores">
        <div className="sfx-part">
          <p className="sfx-phint">{t("settings.storefront.retired.hint")}</p>
          {data.retiredSlugs.length ? (
            <ul className="sfx-list">
              {data.retiredSlugs.map((slug) => (
                <li key={slug} className="sfx-li sfx-li--static">
                  <span className="sfx-li__em" aria-hidden="true">
                    <Route size={18} />
                  </span>
                  <span className="sfx-li__t">
                    <b className="sfx-mono">
                      {t("storefrontV5.ops.endereco.pathPrefix")}
                      {slug}
                    </b>
                    <small>
                      {t("storefrontV5.ops.endereco.redirects", {
                        slug: current,
                      })}
                    </small>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <div className="sfx-empty sfx-empty--small">
              <span className="sfx-empty__art" aria-hidden="true">
                <Route size={22} />
              </span>
              <span>{t("storefrontV5.panels.endereco.noRetired")}</span>
            </div>
          )}
        </div>
      </PanelTab>
    </div>
  );
}
