import { useTranslation } from "react-i18next";
import { Clock } from "lucide-react";
import { StorefrontScheduleBlock } from "../../StorefrontScheduleBlock";
import { useFreeDeliveryDraft } from "../../storefront-free-delivery";
import {
  StorefrontFieldStatus,
  StorefrontMoneyField,
} from "../../storefront-v5-fields";
import { useStorefrontEngine } from "../engine-context";
import { usePanelChrome, usePanelTab } from "../panel-chrome";
import { PanelTab } from "../panel-kit";
import { PrepRange } from "./PrepRange";

/*
 * Pedidos e entrega › Tempos e valores (D5-D8).
 *
 * OS DOIS TEMPOS VIAJAM NO MESMO PUT. A guarda do servidor contra minimo
 * maior que maximo so dispara quando os DOIS campos vem no mesmo corpo; a
 * faixa dupla grava o par junto, ao soltar. O frete gratis e um objeto
 * composto (cria um cupom automatico) e salva pelo rodape.
 */
export function TemposPanel() {
  const { t } = useTranslation();
  const engine = useStorefrontEngine();
  const { tab } = usePanelTab();
  const { data, view } = engine;
  const free = useFreeDeliveryDraft({
    data,
    disabled: !engine.canManage,
    token: engine.token,
    onFreeDeliverySaved: engine.invalidate,
  });
  usePanelChrome({
    footer:
      tab === "frete"
        ? {
            mode: "draft",
            label: t("storefrontV5.ops.tempos.freeSave"),
            dirty: free.dirty,
            saving: free.saving,
            error: free.error,
            savedAt: free.savedAt,
            canSave: !free.invalid,
            onSave: free.save,
            onDiscard: free.discard,
          }
        : { mode: "simple" },
  });
  return (
    <div className="sfx-pbody">
      <PanelTab tab="preparo">
        <div className="sfx-part">
          <div className="sfx-field" data-field="prepMinutesMin">
            <div className="sfx-field__top">
              <span className="sfx-field__label" id="sfx-prep-label">
                {t("storefrontV5.ops.tempos.prepLabel")}
              </span>
              <StorefrontFieldStatus
                states={engine.states}
                field="prepMinutesMin"
                detail
              />
            </div>
            <p className="sfx-bigval">
              <Clock size={20} aria-hidden="true" />
              {t("storefrontV5.ops.tempos.prepValue", {
                min: view.prepMinutesMin,
                max: view.prepMinutesMax,
              })}
            </p>
            <PrepRange
              min={view.prepMinutesMin}
              max={view.prepMinutesMax}
              disabled={!engine.canManage}
              labelledBy="sfx-prep-label"
              onDraft={(prepMinutesMin, prepMinutesMax) =>
                engine.onDraft({ prepMinutesMin, prepMinutesMax })
              }
              onCommit={(prepMinutesMin, prepMinutesMax) =>
                void engine.onCommit({ prepMinutesMin, prepMinutesMax })
              }
            />
            <p className="sfx-field__hint">
              {t("storefrontV5.ops.tempos.prepHint")}
            </p>
          </div>
          <StorefrontScheduleBlock
            {...engine.blockProps}
            token={engine.token}
            onFreeDeliverySaved={engine.invalidate}
            part="deliveryExtra"
          />
        </div>
      </PanelTab>
      <PanelTab tab="minimo">
        <div className="sfx-part">
          <StorefrontMoneyField
            {...engine.blockProps}
            field="minOrderCents"
            label={t("settings.storefront.minOrder")}
            hint={t("storefrontV5.ops.tempos.minHint")}
          />
        </div>
      </PanelTab>
      <PanelTab tab="frete">
        <StorefrontScheduleBlock
          {...engine.blockProps}
          token={engine.token}
          onFreeDeliverySaved={engine.invalidate}
          freeDelivery={free}
          part="freeDelivery"
        />
      </PanelTab>
    </div>
  );
}
