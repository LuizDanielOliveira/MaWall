import { useTranslation } from "react-i18next";
import { CircleAlert, Info, X } from "lucide-react";
import {
  StorefrontNumberField,
  type StorefrontBlockProps,
} from "./storefront-v5-fields";
import {
  useFreeDeliveryDraft,
  type FreeDeliveryDraft,
} from "./storefront-free-delivery";

/**
 * As partes do bloco, uma por casa da aba nova (SPEC §3.1): minutos a mais
 * da entrega (Tempos e valores › Tempo de preparo) e Frete gratis (D8). Sem
 * `part`, as duas. A parte dos pedidos agendados saiu em 02/10/2026: a loja
 * nao oferece mais agendamento (D-R3-2) e o painel so diz isso.
 */
export type StorefrontSchedulePart = "deliveryExtra" | "freeDelivery";

type ScheduleProps = StorefrontBlockProps & {
  token: string | null;
  onFreeDeliverySaved: () => void;
  part?: StorefrontSchedulePart;
  /**
   * O rascunho do frete gratis, quando a GAVETA e quem salva (rodape
   * "Salvar frete gratis"). Sem ele, o bloco cria o proprio e desenha o
   * botao de salvar embaixo do campo (uso solto, fora da gaveta).
   */
  freeDelivery?: FreeDeliveryDraft;
};

export function StorefrontScheduleBlock(props: ScheduleProps) {
  const own = useFreeDeliveryDraft(props);
  const parts = props.part
    ? [props.part]
    : (["deliveryExtra", "freeDelivery"] as const);
  return (
    <div className="sfx-part">
      {parts.map((part) =>
        part === "deliveryExtra" ? (
          <DeliveryExtra key={part} {...props} />
        ) : (
          <FreeDeliveryEditor
            key={part}
            {...props}
            draft={props.freeDelivery ?? own}
            inline={!props.freeDelivery}
          />
        ),
      )}
    </div>
  );
}

function DeliveryExtra(props: ScheduleProps) {
  const { t } = useTranslation();
  return (
    <StorefrontNumberField
      {...props}
      field="deliveryExtraMinutes"
      min={0}
      max={120}
      unit={t("storefrontV5.ops.tempos.minutes")}
      label={t("storefrontV5.ops.tempos.extraLabel")}
      hint={t("storefrontV5.ops.tempos.extraHint", {
        minutes: props.data.deliveryExtraMinutes,
      })}
    />
  );
}

function FreeDeliveryEditor({
  draft,
  inline,
  disabled,
}: ScheduleProps & { draft: FreeDeliveryDraft; inline: boolean }) {
  const { t } = useTranslation();
  return (
    <>
      <div
        className={`sfx-field${draft.invalid ? " is-error" : ""}`}
        data-field="free-delivery"
      >
        <div className="sfx-field__top">
          <label className="sfx-field__label" htmlFor="sfv-free-delivery">
            {t("storefrontV5.fields.freeDeliveryAboveCents")}
          </label>
          {draft.active ? (
            <span className="sfx-pill sfx-pill--ok">
              {t("storefrontV5.ops.tempos.freeOn")}
            </span>
          ) : (
            <span className="sfx-pill sfx-pill--off">
              {t("storefrontV5.ops.tempos.freeOff")}
            </span>
          )}
        </div>
        <div className="sfx-inp sfx-inp--mono">
          <input
            id="sfv-free-delivery"
            type="text"
            inputMode="decimal"
            value={draft.text}
            placeholder={t("storefrontV5.ops.tempos.freePlaceholder")}
            disabled={disabled || draft.saving}
            aria-invalid={Boolean(draft.invalid)}
            aria-describedby="sfv-free-delivery-hint"
            onChange={(event) => draft.setText(event.target.value)}
          />
        </div>
        <p className="sfx-field__hint" id="sfv-free-delivery-hint">
          {t("storefrontV5.ops.tempos.freeHint")}
        </p>
        {draft.invalid ? (
          <p className="sfx-field__error" role="alert">
            <CircleAlert size={15} aria-hidden="true" />
            <span>{draft.invalid}</span>
          </p>
        ) : null}
      </div>
      <p className="sfx-note">
        <Info size={16} aria-hidden="true" />
        <span>{t("storefrontV5.ops.tempos.freeNote")}</span>
      </p>
      {draft.active ? (
        <button
          type="button"
          className="sfx-btn sfx-self-start"
          disabled={disabled || draft.saving}
          onClick={draft.turnOff}
        >
          <X size={16} aria-hidden="true" />
          {t("storefrontV5.disableFreeDelivery")}
        </button>
      ) : null}
      {inline ? (
        <div className="sfx-inline-save">
          {draft.error ? (
            <p className="sfx-field__error" role="alert">
              <CircleAlert size={15} aria-hidden="true" />
              <span>{draft.error}</span>
            </p>
          ) : null}
          <button
            type="button"
            className="sfx-btn sfx-btn--primary"
            disabled={
              disabled || !draft.dirty || Boolean(draft.invalid) || draft.saving
            }
            onClick={draft.save}
          >
            {t("storefrontV5.ops.tempos.freeSave")}
          </button>
        </div>
      ) : null}
    </>
  );
}
