import { useTranslation } from "react-i18next";
import {
  CalendarClock,
  CircleAlert,
  Info,
  TriangleAlert,
  X,
} from "lucide-react";
import {
  StorefrontNumberField,
  StorefrontSegmentField,
  StorefrontSwitchField,
  type StorefrontBlockProps,
} from "./storefront-v5-fields";
import {
  useFreeDeliveryDraft,
  type FreeDeliveryDraft,
} from "./storefront-free-delivery";

/**
 * As partes do bloco, uma por casa da aba nova (SPEC §3.1): minutos a mais
 * da entrega (Tempos e valores › Tempo de preparo), Frete gratis (D8) e
 * Pedidos agendados (Avancado, X11). Sem `part`, as tres.
 */
export type StorefrontSchedulePart =
  "deliveryExtra" | "scheduling" | "freeDelivery";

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
    : (["deliveryExtra", "freeDelivery", "scheduling"] as const);
  return (
    <div className="sfx-part">
      {parts.map((part) =>
        part === "deliveryExtra" ? (
          <DeliveryExtra key={part} {...props} />
        ) : part === "freeDelivery" ? (
          <FreeDeliveryEditor
            key={part}
            {...props}
            draft={props.freeDelivery ?? own}
            inline={!props.freeDelivery}
          />
        ) : (
          <Scheduling key={part} {...props} />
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

/*
 * PEDIDOS AGENDADOS (X11): desligado DE PROPOSITO, por decisao do dono
 * (SPEC §12.2), e guardado aqui. Os quatro campos so ficam editaveis com a
 * chave ligada — mexer neles desligado nao muda nada na loja, e um campo
 * aceso prometeria o contrario.
 */
function Scheduling(props: ScheduleProps) {
  const { t } = useTranslation();
  const on = props.data.scheduleEnabled === true;
  const locked = props.disabled || !on;
  return (
    <>
      <p className="sfx-note sfx-note--warn">
        <TriangleAlert size={16} aria-hidden="true" />
        <span>{t("storefrontV5.ops.agendados.decision")}</span>
      </p>
      <StorefrontSwitchField
        {...props}
        field="scheduleEnabled"
        icon={<CalendarClock size={19} />}
        label={t("storefrontV5.ops.agendados.switch")}
        on={t("storefrontV5.ops.agendados.on")}
        off={t("storefrontV5.ops.agendados.off")}
      />
      <div className={`sfx-row2${on ? "" : " is-dim"}`}>
        <StorefrontNumberField
          {...props}
          disabled={locked}
          field="scheduleMinLeadMinutes"
          min={10}
          max={240}
          unit={t("storefrontV5.ops.tempos.minutes")}
        />
        <StorefrontNumberField
          {...props}
          disabled={locked}
          field="scheduleMaxDays"
          min={1}
          max={14}
          unit={t("storefrontV5.ops.agendados.days")}
        />
        <StorefrontSegmentField
          {...props}
          disabled={locked}
          field="scheduleSlotMinutes"
          options={([15, 30, 60] as const).map((value) => ({
            value,
            title: t(`storefrontV5.options.${value}`),
          }))}
        />
        <StorefrontNumberField
          {...props}
          disabled={locked}
          field="scheduleSlotCapacity"
          min={0}
          max={500}
        />
      </div>
      {on ? (
        <p className="sfx-note">
          <Info size={16} aria-hidden="true" />
          <span>
            {t("storefrontV5.slotPreview", {
              lead: props.data.scheduleMinLeadMinutes,
              days: props.data.scheduleMaxDays,
              minutes: props.data.scheduleSlotMinutes,
              capacity:
                props.data.scheduleSlotCapacity || t("storefrontV5.unlimited"),
            })}
          </span>
        </p>
      ) : null}
    </>
  );
}
