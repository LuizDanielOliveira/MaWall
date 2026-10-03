import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  Banknote,
  Check,
  Clock,
  CreditCard,
  ShieldCheck,
  SlidersHorizontal,
  TriangleAlert,
  Wallet,
  X,
  Zap,
} from "lucide-react";
import type { StorefrontPaymentMethod } from "../../../../lib/storefront-payment-status";
import { formatCurrency } from "../../../../ui/formatters";
import { StorefrontPaymentStatus } from "../../StorefrontPaymentStatus";
import { useStorefrontEngine } from "../engine-context";
import { mpLinked, useMercadoPagoAccount } from "./mp-account";
import { SummaryCard } from "./SummaryCard";

/*
 * O QUADRO DE PAGAMENTOS (SPEC §3; captura 15): cada forma com o selo do que
 * a loja PUBLICADA oferece (S4, lido da mesma projecao que o cliente le) —
 * "Ativo na loja" so quando a loja oferece de fato, "Aguardando liberacao"
 * quando falta a outra chave, "nao conferido" quando a leitura nao voltou.
 * Nada aqui grava: os cartoes so mostram e levam ao painel.
 */
type DoorTile = {
  key: string;
  method: StorefrontPaymentMethod | null;
  on: boolean;
  icon: ReactNode;
};

export function PagamentosCards() {
  const { t } = useTranslation();
  const engine = useStorefrontEngine();
  const { view, data } = engine;
  const states = engine.paymentStates;
  const account = useMercadoPagoAccount();
  const pixOn = view.onlinePixMode !== "DISABLED";
  const door: DoorTile[] = [
    {
      key: "cash",
      method: "cashOnDelivery",
      on: view.acceptsCashOnDelivery,
      icon: <Banknote size={18} />,
    },
    {
      key: "card",
      method: "cardOnDelivery",
      on: view.acceptsCardOnDelivery,
      icon: <CreditCard size={18} />,
    },
    {
      key: "debit",
      method: null,
      on: view.acceptsDebitOnDelivery,
      icon: <CreditCard size={18} />,
    },
    {
      key: "pix",
      method: "pixOnDelivery",
      on: view.acceptsPixOnDelivery,
      icon: <Zap size={18} />,
    },
    {
      key: "voucher",
      method: "voucher",
      on: view.acceptsVoucher,
      icon: <Wallet size={18} />,
    },
  ];
  const doorOn = door.filter((tile) => tile.on).length;
  return (
    <div className="sfx-board sfx-board--pagamentos">
      <SummaryCard
        panel="pix"
        sub={false}
        status={
          <StorefrontPaymentStatus
            method="onlinePix"
            state={states.onlinePix}
            compact
          />
        }
        brief={t(`settings.storefront.payment.status.${states.onlinePix}`)}
      >
        <div className="sfx-paymock">
          <span className={`sfx-payrow${pixOn ? "" : " is-off"}`}>
            <span className="sfx-payrow__ic" aria-hidden="true">
              <Zap size={18} />
            </span>
            <span className="sfx-payrow__t">
              <b>{t("storefrontV5.cards.pix.name")}</b>
              <small>{t("storefrontV5.cards.pix.instant")}</small>
            </span>
            <i aria-hidden="true" />
          </span>
          <span className="sfx-paymock__mode">
            <SlidersHorizontal size={14} aria-hidden="true" />
            {view.onlinePixMode === "REQUIRED"
              ? t("storefrontV5.cards.pix.requiredAbove", {
                  amount: formatCurrency(view.prepayAboveCents),
                })
              : t(`storefrontV5.ops.pix.mode.${view.onlinePixMode}`)}
          </span>
        </div>
        <span className="sfx-lockline">
          <ShieldCheck size={14} aria-hidden="true" />
          {t("storefrontV5.cards.pix.kitchen")}
        </span>
      </SummaryCard>

      <SummaryCard
        panel="cartao"
        sub={false}
        status={
          <StorefrontPaymentStatus
            method="onlineCard"
            state={states.onlineCard}
            compact
          />
        }
        brief={t(`settings.storefront.payment.status.${states.onlineCard}`)}
      >
        <div className="sfx-paymock">
          <span
            className={`sfx-payrow${view.acceptsOnlineCard ? "" : " is-off"}`}
          >
            <span className="sfx-payrow__ic" aria-hidden="true">
              <CreditCard size={18} />
            </span>
            <span className="sfx-payrow__t">
              <b>{t("storefrontV5.cards.cartao.name")}</b>
              <small>
                {view.cardMaxInstallments > 1
                  ? t("storefrontV5.cards.cartao.upTo", {
                      count: view.cardMaxInstallments,
                    })
                  : t("storefrontV5.cards.cartao.cash")}
              </small>
            </span>
            <i aria-hidden="true" />
          </span>
          <span className="sfx-brands" aria-hidden="true">
            <span>{t("storefrontV5.cards.cartao.visa")}</span>
            <span>{t("storefrontV5.cards.cartao.master")}</span>
            <span>{t("storefrontV5.cards.cartao.elo")}</span>
          </span>
        </div>
        <span className="sfx-lockline">
          <ShieldCheck size={14} aria-hidden="true" />
          {t("storefrontV5.cards.cartao.secure")}
        </span>
      </SummaryCard>

      <SummaryCard
        panel="contamp"
        sub={false}
        go={t("storefrontV5.cards.contamp.go")}
        status={
          account.kind === "ready" ? (
            mpLinked(account.status) ? (
              <span className="sfx-pill sfx-pill--ok">
                <Check size={13} aria-hidden="true" />
                {t("storefrontV5.ops.contamp.linked")}
              </span>
            ) : (
              <span className="sfx-pill sfx-pill--bad">
                {t("storefrontV5.ops.contamp.notLinked")}
              </span>
            )
          ) : null
        }
        brief={
          account.kind === "ready"
            ? t(
                mpLinked(account.status)
                  ? "storefrontV5.ops.contamp.linked"
                  : "storefrontV5.ops.contamp.notLinked",
              )
            : t("storefrontV5.cards.contamp.see")
        }
      >
        <div className="sfx-mpvis">
          <span className="sfx-mpmark" aria-hidden="true">
            {t("storefrontV5.ops.contamp.mark")}
          </span>
          <b>{t("storefrontV5.ops.contamp.provider")}</b>
        </div>
        {account.kind === "ready" ? (
          <ul className="sfx-mplist">
            <li className={mpLinked(account.status) ? "is-ok" : "is-bad"}>
              {mpLinked(account.status) ? (
                <Check size={15} aria-hidden="true" />
              ) : (
                <X size={15} aria-hidden="true" />
              )}
              {t(
                mpLinked(account.status)
                  ? "storefrontV5.cards.contamp.linked"
                  : "storefrontV5.cards.contamp.notLinked",
              )}
            </li>
            <li className={account.status.cardReady ? "is-ok" : "is-warn"}>
              {account.status.cardReady ? (
                <Check size={15} aria-hidden="true" />
              ) : (
                <TriangleAlert size={15} aria-hidden="true" />
              )}
              {t(
                account.status.cardReady
                  ? "storefrontV5.ops.contamp.cardReady"
                  : "storefrontV5.ops.contamp.cardPending",
              )}
            </li>
            {account.status.renewalDueInDays !== null ? (
              <li
                className={
                  account.status.renewalDueInDays <= 30 ? "is-warn" : "is-ok"
                }
              >
                <Clock size={15} aria-hidden="true" />
                {account.status.renewalDueInDays < 0
                  ? t("storefrontV5.ops.contamp.expired")
                  : t("storefrontV5.ops.contamp.renewIn", {
                      count: account.status.renewalDueInDays,
                    })}
              </li>
            ) : null}
          </ul>
        ) : (
          <p className="sfx-card__hint">
            {t(
              account.kind === "denied"
                ? "storefrontV5.cards.contamp.denied"
                : account.kind === "failed"
                  ? "storefrontV5.ops.contamp.failed"
                  : "storefrontV5.admin.loading",
            )}
          </p>
        )}
      </SummaryCard>

      <SummaryCard
        panel="entrega"
        span={3}
        statusInHead
        status={
          <span className="sfx-pill">
            {t("storefrontV5.cards.entrega.count", {
              used: doorOn,
              total: door.length,
            })}
          </span>
        }
        sub={false}
        note={t("storefrontV5.cards.entrega.note")}
        brief={t("storefrontV5.cards.entrega.count", {
          used: doorOn,
          total: door.length,
        })}
      >
        <div className="sfx-doorgrid">
          {door.map((tile) => (
            <div key={tile.key} className={tile.on ? undefined : "is-off"}>
              <span className="sfx-doorgrid__ic" aria-hidden="true">
                {tile.icon}
              </span>
              <b>{t(`storefrontV5.cards.entrega.${tile.key}`)}</b>
              <small>
                {tile.key === "cash"
                  ? t("storefrontV5.cards.entrega.cashSub", {
                      amount: formatCurrency(data.maxChangeCents),
                    })
                  : t(`storefrontV5.cards.entrega.${tile.key}Sub`)}
              </small>
              {tile.method ? (
                <StorefrontPaymentStatus
                  method={tile.method}
                  state={states[tile.method]}
                  compact
                />
              ) : (
                <span
                  className={`sfx-pill${tile.on ? " sfx-pill--info" : " sfx-pill--off"}`}
                >
                  {t(
                    tile.on
                      ? "storefrontV5.ops.entrega.infoOnly"
                      : "storefrontV5.ops.board.off",
                  )}
                </span>
              )}
            </div>
          ))}
        </div>
      </SummaryCard>
    </div>
  );
}
