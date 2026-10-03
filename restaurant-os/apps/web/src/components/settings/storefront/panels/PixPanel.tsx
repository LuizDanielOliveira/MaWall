import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Landmark, ShieldCheck, TriangleAlert } from "lucide-react";
import { formatCurrency, formatTime } from "../../../../ui/formatters";
import { StorefrontPaymentStatus } from "../../StorefrontPaymentStatus";
import {
  StorefrontMoneyField,
  StorefrontSegmentField,
} from "../../storefront-v5-fields";
import { useStorefrontEngine } from "../engine-context";

/*
 * Pagamentos › Pix pelo site ($1, $2, $6). SO INTERFACE: as mesmas chaves
 * (`onlinePixMode`, `prepayAboveCents`) e o mesmo PUT de sempre — nada aqui
 * toca o caminho do dinheiro.
 *
 * Este seletor e a UNICA coisa entre a loja e um cliente pagando de verdade
 * (canario do Pix, 25/08/2026). O estado PUBLICADO vem do selo, lido da loja
 * publica (X21) — "Ativo na loja" so quando a loja oferece de fato.
 *
 * "Exigir acima de R$ 0,00" e SO PAGAMENTO ONLINE: dinheiro, cartao na porta e
 * vale somem da loja. Por isso chegar nesse estado — escolhendo "Exigir" com o
 * piso em zero ou digitando zero — pergunta antes, no proprio painel.
 */
export function PixPanel() {
  const { t } = useTranslation();
  const engine = useStorefrontEngine();
  const { view, data } = engine;
  const [ask, setAsk] = useState<null | "mode" | "zero">(null);
  const keep = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (ask) keep.current?.focus();
  }, [ask]);
  const readAt = engine.published.dataUpdatedAt;
  const state = engine.paymentStates.onlinePix;
  // m-A: com o cartao online ATIVO, a exigencia acima do valor e "pagar pelo
  // site" (Pix ou cartao) — a API aceita o cartao ali, e a loja o oferece.
  const card = engine.paymentStates.onlineCard === "active";
  return (
    <div className="sfx-pbody">
      <div className="sfx-statusline">
        <StorefrontPaymentStatus method="onlinePix" state={state} />
        {state !== "pending" && readAt && engine.publishedState ? (
          <span className="sfx-field__hint">
            {t("storefrontV5.ops.pay.readAt", {
              time: formatTime(new Date(readAt)),
            })}
          </span>
        ) : null}
      </div>
      <StorefrontSegmentField
        {...engine.blockProps}
        field="onlinePixMode"
        label={t("storefrontV5.ops.pix.modeLabel")}
        options={(["DISABLED", "OFFERED", "REQUIRED"] as const).map(
          (value) => ({
            value,
            title: t(`storefrontV5.ops.pix.mode.${value}`),
          }),
        )}
        hint={
          card && view.onlinePixMode === "REQUIRED"
            ? t("storefrontV5.ops.pix.requiredHintCard")
            : t(
                `settings.storefront.payment.pixHint.${view.onlinePixMode.toLowerCase()}`,
              )
        }
        onPick={(value) => {
          if (value === "REQUIRED" && data.prepayAboveCents === 0) {
            setAsk("mode");
            return;
          }
          setAsk(null);
          void engine.onCommit({ onlinePixMode: value });
        }}
      />
      {ask ? (
        <div
          className="sfx-confirm"
          role="group"
          aria-label={t("storefrontV5.ops.pix.zeroAsk")}
        >
          <p className="sfx-confirm__question">
            <TriangleAlert size={16} aria-hidden="true" />
            {t("storefrontV5.ops.pix.zeroAsk")}
          </p>
          <p className="sfx-confirm__text">
            {t("storefrontV5.ops.pix.zeroBody")}
          </p>
          <div className="sfx-confirm__actions">
            <button
              type="button"
              className="sfx-btn sfx-btn--danger"
              onClick={() => {
                const which = ask;
                setAsk(null);
                void engine.onCommit(
                  which === "mode"
                    ? { onlinePixMode: "REQUIRED" }
                    : { prepayAboveCents: 0 },
                );
              }}
            >
              {t("storefrontV5.ops.pix.zeroYes")}
            </button>
            <button
              ref={keep}
              type="button"
              className="sfx-btn"
              onClick={() => setAsk(null)}
            >
              {t("storefrontV5.ops.pix.zeroNo")}
            </button>
          </div>
        </div>
      ) : null}
      {view.onlinePixMode === "REQUIRED" && ask !== "mode" ? (
        <>
          <StorefrontMoneyField
            {...engine.blockProps}
            field="prepayAboveCents"
            label={t("settings.storefront.payment.prepayAbove")}
            hint={t(
              card
                ? "storefrontV5.ops.pix.aboveHintCard"
                : "storefrontV5.ops.pix.aboveHint",
            )}
            onValidCommit={(cents) => {
              if (cents === 0) {
                setAsk("zero");
                return false;
              }
              return true;
            }}
          />
          {data.onlinePixMode === "REQUIRED" && data.prepayAboveCents === 0 ? (
            <p className="sfx-note sfx-note--warn" role="note">
              <TriangleAlert size={16} aria-hidden="true" />
              <span>{t("settings.storefront.payment.onlineOnly")}</span>
            </p>
          ) : data.onlinePixMode === "REQUIRED" ? (
            <p className="sfx-field__hint">
              {t(
                card
                  ? "storefrontV5.ops.pix.aboveExampleCard"
                  : "storefrontV5.ops.pix.aboveExample",
                { amount: formatCurrency(data.prepayAboveCents) },
              )}
            </p>
          ) : null}
        </>
      ) : null}
      <p className="sfx-lockline">
        <ShieldCheck size={15} aria-hidden="true" />
        {t("storefrontV5.ops.pay.kitchenAfter")}
      </p>
      <p className="sfx-note">
        <Landmark size={16} aria-hidden="true" />
        <span>{t("storefrontV5.ops.pix.whereMoney")}</span>
      </p>
    </div>
  );
}
