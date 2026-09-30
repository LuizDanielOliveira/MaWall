import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../../lib/api";
import {
  authenticationTransitionPending,
  onAuthenticationTransition,
} from "../../lib/authorization-session";
import {
  MAX_PUBLIC_ORDER_CENTS,
  formatCurrency,
  parseMoneyInput,
  moneyInputErrorKey,
} from "../../ui/formatters";
import {
  StorefrontToggleField,
  StorefrontNumberField,
  StorefrontSelectField,
  type StorefrontBlockProps,
} from "./storefront-v5-fields";

export function StorefrontScheduleBlock(
  props: StorefrontBlockProps & {
    token: string | null;
    onFreeDeliverySaved: () => void;
  },
) {
  const { t } = useTranslation();
  const freeValue = props.data.freeDeliveryAboveCents ?? null;
  const [freeDraft, setFreeDraft] = useState(() =>
    freeValue === null ? "" : formatCurrency(freeValue),
  );
  const [freeDirty, setFreeDirty] = useState(false);
  const [freeBusy, setFreeBusy] = useState(false);
  const [freeState, setFreeState] = useState<string | null>(null);
  const freeController = useRef<AbortController | null>(null);
  useEffect(() => {
    const unsubscribe = onAuthenticationTransition(() => {
      if (authenticationTransitionPending()) {
        freeController.current?.abort();
        setFreeBusy(false);
      }
    });
    return () => {
      unsubscribe();
      freeController.current?.abort();
    };
  }, []);
  useEffect(() => {
    setFreeDraft(freeValue === null ? "" : formatCurrency(freeValue));
    setFreeDirty(false);
  }, [freeValue]);
  async function saveFree(value: number | null) {
    if (props.disabled || freeBusy || !props.token) return;
    setFreeBusy(true);
    setFreeState(null);
    const active = new AbortController();
    freeController.current = active;
    try {
      await api.storefront.setFreeDelivery(props.token, value, active.signal);
      if (active.signal.aborted) return;
      setFreeDirty(false);
      setFreeState(t("storefrontV5.saved"));
      props.onFreeDeliverySaved();
    } catch {
      if (!active.signal.aborted)
        setFreeState(t("storefrontV5.freeDeliveryFailed"));
    } finally {
      if (!active.signal.aborted) setFreeBusy(false);
      if (freeController.current === active) freeController.current = null;
    }
  }
  return (
    <section
      className="sfp__block sfv__block"
      aria-labelledby="sfv-schedule-title"
    >
      <h4 id="sfv-schedule-title">{t("storefrontV5.sections.schedule")}</h4>
      <p className="sfv__hint">{t("storefrontV5.sectionHints.schedule")}</p>
      <StorefrontToggleField
        {...props}
        field="acceptsTable"
        disabled={
          props.disabled ||
          (!props.data.acceptsTable && props.data.activeTableQrCount < 1)
        }
        hint={t("storefrontV5.hints.acceptsTable", {
          count: props.data.activeTableQrCount,
        })}
      />
      <StorefrontNumberField
        {...props}
        field="deliveryExtraMinutes"
        min={0}
        max={120}
      />
      <details className="sfv__advanced">
        <summary>{t("storefrontV5.setup.scheduleDetails")}</summary>
        <StorefrontToggleField {...props} field="scheduleEnabled" />
        <div className="sfv__grid">
          <StorefrontNumberField
            {...props}
            field="scheduleMinLeadMinutes"
            min={10}
            max={240}
          />
          <StorefrontNumberField
            {...props}
            field="scheduleMaxDays"
            min={1}
            max={14}
          />
          <StorefrontSelectField
            {...props}
            field="scheduleSlotMinutes"
            options={[15, 30, 60]}
          />
          <StorefrontNumberField
            {...props}
            field="scheduleSlotCapacity"
            min={0}
            max={500}
          />
        </div>
        <p className="sfv__notice">
          {t("storefrontV5.slotPreview", {
            lead: props.data.scheduleMinLeadMinutes,
            days: props.data.scheduleMaxDays,
            minutes: props.data.scheduleSlotMinutes,
            capacity:
              props.data.scheduleSlotCapacity || t("storefrontV5.unlimited"),
          })}
        </p>
        <div className="sfv__field">
          <label htmlFor="sfv-free-delivery">
            {t("storefrontV5.fields.freeDeliveryAboveCents")}
          </label>
          <input
            id="sfv-free-delivery"
            type="text"
            inputMode="decimal"
            value={freeDraft}
            disabled={props.disabled || freeBusy}
            onChange={(event) => {
              setFreeDraft(event.target.value);
              setFreeDirty(true);
            }}
            onBlur={() => {
              if (!freeDirty || !freeDraft.trim()) return;
              const parsed = parseMoneyInput(freeDraft, {
                minCents: 0,
                maxCents: MAX_PUBLIC_ORDER_CENTS,
              });
              if (!parsed.ok) {
                setFreeState(t(moneyInputErrorKey(parsed.code)));
                return;
              }
              if (parsed.cents !== props.data.freeDeliveryAboveCents)
                void saveFree(parsed.cents);
            }}
          />
          <p className="sfv__hint">
            {t("storefrontV5.hints.freeDeliveryAboveCents")}
          </p>
          <div className="sfv__actions">
            <button
              type="button"
              disabled={
                props.disabled ||
                freeBusy ||
                props.data.freeDeliveryAboveCents == null
              }
              onClick={() => void saveFree(null)}
            >
              {t("storefrontV5.disableFreeDelivery")}
            </button>
          </div>
          {freeState ? <p role="status">{freeState}</p> : null}
        </div>
      </details>
    </section>
  );
}
