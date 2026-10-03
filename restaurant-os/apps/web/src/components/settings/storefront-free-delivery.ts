import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { api, type StorefrontConfig } from "../../lib/api";
import { operatorErrorMessage } from "../../lib/operator-error";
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

/*
 * O RASCUNHO DO FRETE GRATIS fora do arquivo do bloco: o painel Tempos e
 * valores o cria e desenha o rodape da gaveta ("Salvar frete gratis") com
 * ele, e arquivo de componente que exporta gancho quebra o recarregamento a
 * quente (`react-refresh/only-export-components`, regra bloqueante do lint).
 */

/** O que o rascunho precisa do bloco: a config, o bloqueio, a sessao e o aviso. */
export type FreeDeliveryAccess = {
  data: StorefrontConfig;
  disabled: boolean;
  token: string | null;
  onFreeDeliverySaved: () => void;
};

export type FreeDeliveryDraft = {
  text: string;
  setText: (value: string) => void;
  /** O texto difere do valor gravado. */
  dirty: boolean;
  /** Erro de formato do texto (local) — `null` quando valido ou vazio. */
  invalid: string | null;
  saving: boolean;
  error: string | null;
  savedAt: number | null;
  active: boolean;
  save: () => void;
  discard: () => void;
  turnOff: () => void;
};

/**
 * O FRETE GRATIS E UM OBJETO COMPOSTO (SPEC §1.2 item 9): gravar cria ou
 * atualiza um CUPOM automatico pela rota propria (`PUT …/free-delivery`), nao
 * pelo PUT da configuracao. Por isso ele salva por botao, nunca no blur: um
 * campo apagado por engano nao pode desligar uma promocao, e um "0" digitado
 * no caminho nao pode dar frete gratis para toda entrega antes da hora.
 *
 * Campo VAZIO nunca grava nada (nem desliga): desligar e o botao proprio,
 * "Desligar frete gratis", com o efeito dito na frase.
 */
export function useFreeDeliveryDraft(
  props: FreeDeliveryAccess,
): FreeDeliveryDraft {
  const { t } = useTranslation();
  const saved = props.data.freeDeliveryAboveCents ?? null;
  const show = (cents: number | null) =>
    cents === null ? "" : formatCurrency(cents);
  const [text, setText] = useState(() => show(saved));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => {
    const unsubscribe = onAuthenticationTransition(() => {
      if (authenticationTransitionPending()) {
        controller.current?.abort();
        setSaving(false);
      }
    });
    return () => {
      unsubscribe();
      controller.current?.abort();
    };
  }, []);
  useEffect(() => {
    setText(saved === null ? "" : formatCurrency(saved));
  }, [saved]);
  const parsed = text.trim()
    ? parseMoneyInput(text, { minCents: 0, maxCents: MAX_PUBLIC_ORDER_CENTS })
    : null;
  const invalid =
    parsed && !parsed.ok ? t(moneyInputErrorKey(parsed.code)) : null;
  const target = parsed?.ok ? parsed.cents : null;
  const dirty = Boolean(text.trim()) && target !== saved;
  async function write(value: number | null) {
    if (props.disabled || saving || !props.token) return;
    setSaving(true);
    setError(null);
    const active = new AbortController();
    controller.current = active;
    try {
      await api.storefront.setFreeDelivery(props.token, value, active.signal);
      if (active.signal.aborted) return;
      setSavedAt(Date.now());
      props.onFreeDeliverySaved();
    } catch (failure) {
      if (!active.signal.aborted)
        setError(
          operatorErrorMessage(
            failure,
            t,
            t("storefrontV5.freeDeliveryFailed"),
          ),
        );
    } finally {
      if (!active.signal.aborted) setSaving(false);
      if (controller.current === active) controller.current = null;
    }
  }
  return {
    text,
    setText: (value) => {
      setText(value.slice(0, 128));
      setError(null);
    },
    dirty,
    invalid,
    saving,
    error,
    savedAt,
    active: saved !== null,
    save: () => {
      if (!dirty || invalid || target === null) return;
      void write(target);
    },
    discard: () => {
      setText(show(saved));
      setError(null);
    },
    turnOff: () => void write(null),
  };
}
