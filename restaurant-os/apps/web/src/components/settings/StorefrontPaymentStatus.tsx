import { useTranslation } from "react-i18next";
import { Check, Clock, X } from "lucide-react";
import type {
  StorefrontPaymentMethod,
  StorefrontPaymentState,
} from "../../lib/storefront-payment-status";

/**
 * O selo do estado PUBLICADO de uma forma de pagamento (S4), com o motivo
 * quando ela esta ligada aqui e ainda nao aparece na loja. O juizo e de
 * `storefrontPaymentState` (lido da loja publicada, a mesma leitura do
 * cliente); este componente so pinta — o selo NUNCA afirma "ativo" por
 * deducao do que foi gravado.
 *
 * Estado nunca so por cor: o texto diz o estado e o icone repete (check,
 * relogio, x). `sfp__pub`/`sfp__pub-why` e `data-state` ficam como ganchos
 * dos contratos de pagamento da aba; quem pinta e `sfx-paystat` (trecho B de
 * `storefront-panels.css`).
 *
 * `compact` tira a frase do motivo (cartoes do quadro, onde ela nao cabe; o
 * motivo continua no painel aberto).
 *
 * As tres formas da PORTA so ficam pendentes por um motivo (a loja publicada
 * ainda e a versao anterior): a frase curta delas cabe numa linha da gaveta,
 * que nao rola (SPEC §2). Pix, cartao e vale do site guardam a frase longa,
 * porque cada uma diz ONDE destravar (Recebimento, plataforma).
 */
/**
 * No quadro (`compact`), os estados de frase longa ganham o rotulo curto: o
 * selo mora numa coluna de ~100 px e "Aguardando liberacao" saia da coluna,
 * por cima da vizinha. O porque continua no painel, com o selo inteiro.
 */
const SHORT_STATES: ReadonlySet<StorefrontPaymentState> = new Set([
  "pending",
  "unpublished",
  "unverified",
  "blocked",
]);

const DOOR_METHODS: ReadonlySet<StorefrontPaymentMethod> = new Set([
  "cashOnDelivery",
  "cardOnDelivery",
  "pixOnDelivery",
]);
export function StorefrontPaymentStatus({
  method,
  state,
  compact = false,
}: {
  method: StorefrontPaymentMethod;
  state: StorefrontPaymentState;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const tone =
    state === "active"
      ? "ok"
      : state === "blocked"
        ? "bad"
        : state === "pending"
          ? "warn"
          : state === "off"
            ? "off"
            : "info";
  return (
    <span className="sfx-paystat sfp__pub-wrap" data-payment-method={method}>
      <span
        className={`sfx-paystat__pill sfx-pill sfx-pill--${tone} sfp__pub`}
        data-state={state}
      >
        {state === "active" ? (
          <Check size={13} aria-hidden="true" />
        ) : state === "off" ? (
          <X size={13} aria-hidden="true" />
        ) : (
          <Clock size={13} aria-hidden="true" />
        )}
        {compact && SHORT_STATES.has(state)
          ? t(`storefrontV5.ops.paystat.short.${state}`)
          : t(`settings.storefront.payment.status.${state}`)}
      </span>
      {/* A loja recusa todo pedido (M-A): o porque aparece UMA vez, no Pix,
          que e onde a saida mora ("Oferecer"). */}
      {state === "blocked" && !compact && method === "onlinePix" ? (
        <span className="sfx-paystat__why sfp__pub-why">
          {t("storefrontV5.ops.paystat.blockedWhy")}
        </span>
      ) : null}
      {state === "pending" && !compact ? (
        <span className="sfx-paystat__why sfp__pub-why">
          {DOOR_METHODS.has(method)
            ? t("storefrontV5.ops.entrega.pendingDoor")
            : t(`settings.storefront.payment.pending.${method}`)}
        </span>
      ) : null}
    </span>
  );
}
