import { useTranslation } from "react-i18next";
import {
  Banknote,
  Check,
  ChevronLeft,
  Clock,
  CreditCard,
  Info,
  Lock,
  Plus,
  Ticket,
  Trash2,
  UserRound,
  Zap,
} from "lucide-react";
import { formatCurrency } from "../../clients-format";
import type { StorefrontPaymentMethod } from "../../../../../lib/storefront-payment-status";
import { initialsOf } from "../../status-text";
import { SAMPLE_ORDER, couponMath } from "../model";
import { hot, usePreview } from "../preview-context";
import {
  CouponCard,
  ModesCard,
  Price,
  ProductCard,
  StatusBar,
  Totals,
} from "../parts";
import { HomeScreen } from "./HomeScreens";

/*
 * O CAMINHO DO PEDIDO: produto, sacola, finalizacao (receber), criar conta,
 * pagar e "pedido enviado". A sacola e a mesma em todas as telas (dois itens
 * do cardapio de verdade), e a conta do cupom e a da loja (`couponMath`): o
 * teste do cliente novo anda por estas telas sem nada mudar no meio — se o
 * desconto sumir entre duas delas, e defeito, como o painel diz ao dono.
 */

function useMath(delivery: boolean) {
  const data = usePreview();
  return couponMath({
    coupon: data.cartCoupon,
    platformOn: data.caps.coupon,
    profile: data.profile,
    bag: data.bag,
    delivery,
  });
}

function Bar({ title, sub, back = true }: { title: string; sub?: string; back?: boolean }) {
  return (
    <div className="sfs-bar">
      {back ? (
        <span className="sfs-round">
          <ChevronLeft size={20} aria-hidden="true" />
        </span>
      ) : null}
      <div>
        <h2>{title}</h2>
        {sub ? <small>{sub}</small> : null}
      </div>
    </div>
  );
}

function stepsOn(view: { checkoutVariant: string; requireCustomerAccountBeforePayment: boolean }) {
  return view.checkoutVariant === "STEPS" || view.requireCustomerAccountBeforePayment;
}

function Steps({ at }: { at: number }) {
  const { t } = useTranslation();
  const data = usePreview();
  if (!stepsOn(data.view)) return null;
  return (
    <div
      className="sfs-steps"
      {...hot("jeito", t("storefrontV5.preview.hot.checkout"), "finalizacao")}
    >
      {(["receive", "pay", "review"] as const).map((step, index) => (
        <div key={step} className={index < at ? "on" : undefined}>
          {t(`storefrontV5.preview.store.step.${step}`, { n: index + 1 })}
        </div>
      ))}
    </div>
  );
}

export function ProductScreen() {
  const { t } = useTranslation();
  const data = usePreview();
  const item = data.bag[0]?.item;
  if (!item) return <HomeScreen />;
  const sheet = data.view.productVariant === "SHEET";
  const attrs = hot("jeito", t("storefrontV5.preview.hot.product"), "produto");
  const inner = (
    <>
      <h2>{item.name}</h2>
      <div className="sfs-prod__price">
        <Price cents={item.priceCents} />
        {item.minutes ? (
          <span className="sfs-eta">
            <Clock size={13} aria-hidden="true" />
            {t("storefrontV5.preview.store.minutes", { count: item.minutes })}
          </span>
        ) : null}
      </div>
      <div className="sfs-label">{t("storefrontV5.preview.store.note")}</div>
      <div className="sfs-field sfs-field--tall">
        {t("storefrontV5.preview.store.notePlaceholder")}
      </div>
    </>
  );
  const bar = (
    <div className="sfs-addbar" {...attrs}>
      <span className="sfs-qty">{t("storefrontV5.preview.store.qty", { n: 1 })}</span>
      <span className="sfs-btn sfs-btn--row">
        <span>{t("storefrontV5.preview.store.add")}</span>
        <span>{formatCurrency(item.priceCents)}</span>
      </span>
    </div>
  );
  const image = item.imageUrl ? { backgroundImage: `url("${item.imageUrl}")` } : undefined;
  if (sheet)
    return (
      <HomeScreen
        overlay={
          <>
            <div className="sfs-dim" />
            <div className="sfs-sheet sfs-sheet--product" {...attrs}>
              <div className="sfs-prod-img sfs-prod-img--sheet" style={image}>
                {item.imageUrl ? null : (
                  <span className="sfs-pcard__initial">{initialsOf(item.name)}</span>
                )}
              </div>
              <div className="sfs-prod">{inner}</div>
              {bar}
            </div>
          </>
        }
      />
    );
  return (
    <>
      <StatusBar light />
      <div className="sfs__scroll" {...attrs}>
        <div className="sfs-prod-img" style={image}>
          {item.imageUrl ? null : (
            <span className="sfs-pcard__initial">{initialsOf(item.name)}</span>
          )}
          <span className="sfs-round sfs-round--line sfs-prod-img__back">
            <ChevronLeft size={20} aria-hidden="true" />
          </span>
        </div>
        <div className="sfs-prod">{inner}</div>
      </div>
      {bar}
    </>
  );
}

function BagItems({ editable = false }: { editable?: boolean }) {
  const { t } = useTranslation();
  const data = usePreview();
  return (
    <div className="sfs-card">
      {data.bag.map((line) => (
        <div key={line.item.id} className="sfs-item">
          <span
            className="sfs-item__img"
            style={line.item.imageUrl ? { backgroundImage: `url("${line.item.imageUrl}")` } : undefined}
          />
          <div>
            <b>{line.item.name}</b>
            <Price cents={line.item.priceCents} />
            {editable ? (
              <span className="sfs-link sfs-item__edit">
                {t("storefrontV5.preview.store.itemEdit")}
              </span>
            ) : null}
          </div>
          <span className="sfs-qty">
            <Trash2 size={16} aria-hidden="true" />
            {t("storefrontV5.preview.store.qty", { n: line.quantity })}
            <Plus size={16} aria-hidden="true" />
          </span>
        </div>
      ))}
    </div>
  );
}

export function CartScreen() {
  const { t } = useTranslation();
  const data = usePreview();
  const math = useMath(false);
  const upsell = data.items
    .filter((item) => data.view.upsellProductIds.includes(item.id))
    .filter((item) => !data.bag.some((line) => line.item.id === item.id))
    .slice(0, 4);
  const minimum = data.view.minOrderCents > math.subtotal;
  return (
    <>
      <StatusBar solid />
      <div className="sfs__scroll">
        <div className="sfs-scr">
          <Bar
            title={t("storefrontV5.preview.store.bag")}
            sub={t("storefrontV5.preview.store.bagSub", {
              name: data.label,
              count: data.bag.reduce((sum, line) => sum + line.quantity, 0),
            })}
          />
          {/* Como a sacola real (m3 da revisao de fidelidade): "Editar" no
              item e "+ Adicionar mais itens" embaixo. */}
          <BagItems editable />
          <span className="sfs-link sfs-addmore">
            {t("storefrontV5.preview.store.addMore")}
          </span>
          {upsell.length ? (
            <div
              data-anchor="upsell"
              {...hot("destaques", t("storefrontV5.preview.hot.upsell"), "peca")}
            >
              <div className="sfs-sec sfs-sec--tight">
                <h2>{t("storefrontV5.preview.store.upsell")}</h2>
                <small>{t("storefrontV5.preview.store.upsellHint")}</small>
              </div>
              <div className="sfs-upsell">
                {upsell.map((item) => (
                  <ProductCard key={item.id} item={item} compact />
                ))}
              </div>
            </div>
          ) : null}
          <CouponCard math={math} />
          {minimum ? (
            <div
              className="sfs-notice sfs-notice--flat"
              {...hot("tempos", t("storefrontV5.preview.hot.minimum"), "minimo")}
            >
              <Info size={20} aria-hidden="true" />
              <span>
                {t("storefrontV5.preview.store.minimum", {
                  value: formatCurrency(data.view.minOrderCents),
                })}
              </span>
            </div>
          ) : null}
          <Totals math={math} delivery={false} />
        </div>
      </div>
      <div className="sfs-addbar">
        <span className="sfs-btn sfs-btn--row">
          <span>{t("storefrontV5.preview.store.continue")}</span>
          <span>{formatCurrency(math.total)}</span>
        </span>
      </div>
    </>
  );
}

const PAY_ICON: Record<StorefrontPaymentMethod, typeof Zap> = {
  onlinePix: Zap,
  onlineCard: CreditCard,
  cashOnDelivery: Banknote,
  cardOnDelivery: CreditCard,
  pixOnDelivery: Zap,
  voucher: Ticket,
};
const PAY_PANEL = {
  onlinePix: "pix",
  onlineCard: "cartao",
  cashOnDelivery: "entrega",
  cardOnDelivery: "entrega",
  pixOnDelivery: "entrega",
  voucher: "entrega",
} as const;

function PayList({ subtotal }: { subtotal: number }) {
  const { t } = useTranslation();
  const data = usePreview();
  const online = data.payments.filter((item) => item.online);
  const prepay =
    data.view.onlinePixMode === "REQUIRED" && subtotal > data.view.prepayAboveCents;
  const door = prepay ? [] : data.payments.filter((item) => !item.online);
  if (!online.length && !door.length)
    return (
      <div className="sfs-notice sfs-notice--flat">
        <Info size={20} aria-hidden="true" />
        <span>{t("storefrontV5.preview.store.noPayments")}</span>
      </div>
    );
  return (
    <div data-anchor="pay">
      {online.length ? (
        <>
          <div className="sfs-label">{t("storefrontV5.preview.store.payNow")}</div>
          {online.map((item, index) => {
            const Icon = PAY_ICON[item.method];
            return (
              <div
                key={item.method}
                className={`sfs-pay${index === 0 ? " on" : ""}`}
                {...hot(PAY_PANEL[item.method], t(`storefrontV5.preview.hot.${item.method}`))}
              >
                <span className="sfs-pay__ic">
                  <Icon size={20} aria-hidden="true" />
                </span>
                <b>
                  {t(`storefrontV5.preview.store.pay.${item.method}`)}
                  <small>
                    {item.method === "onlineCard"
                      ? data.view.cardMaxInstallments > 1
                        ? t("storefrontV5.preview.store.installments", {
                            count: data.view.cardMaxInstallments,
                          })
                        : t("storefrontV5.preview.store.oneShot")
                      : t("storefrontV5.preview.store.payHint.onlinePix")}
                  </small>
                </b>
                <span className="sfs-radio" />
              </div>
            );
          })}
          <div className="sfs-lock">
            <Lock size={16} aria-hidden="true" />
            {t("storefrontV5.preview.store.paidFirst")}
          </div>
        </>
      ) : null}
      {door.length ? (
        <>
          <div className="sfs-label">
            {t(
              data.view.acceptsDelivery
                ? "storefrontV5.preview.store.payAtDoor"
                : "storefrontV5.preview.store.payAtPickup",
            )}
          </div>
          {door.map((item) => {
            const Icon = PAY_ICON[item.method];
            return (
              <div
                key={item.method}
                className="sfs-pay"
                {...hot("entrega", t("storefrontV5.preview.hot.door"))}
              >
                <span className="sfs-pay__ic">
                  <Icon size={20} aria-hidden="true" />
                </span>
                <b>
                  {t(`storefrontV5.preview.store.pay.${item.method}`)}
                  {item.method === "cardOnDelivery" ? (
                    <small>
                      {t(
                        data.view.acceptsDebitOnDelivery
                          ? "storefrontV5.preview.store.payHint.creditDebit"
                          : "storefrontV5.preview.store.payHint.credit",
                      )}
                    </small>
                  ) : item.method === "cashOnDelivery" ? (
                    <small>{t("storefrontV5.preview.store.payHint.cash")}</small>
                  ) : item.method === "voucher" ? (
                    <small>{t("storefrontV5.preview.store.payHint.voucher")}</small>
                  ) : null}
                </b>
                <span className="sfs-radio" />
              </div>
            );
          })}
        </>
      ) : null}
      {prepay && data.payments.some((item) => !item.online) ? (
        <div
          className="sfs-notice sfs-notice--flat"
          {...hot("pix", t("storefrontV5.preview.hot.onlinePix"))}
        >
          <Info size={20} aria-hidden="true" />
          <span>
            {t("storefrontV5.preview.store.prepay", {
              value: formatCurrency(data.view.prepayAboveCents),
            })}
          </span>
        </div>
      ) : null}
    </div>
  );
}

export function CheckoutScreen() {
  const { t } = useTranslation();
  const data = usePreview();
  const delivery =
    data.welcomeStep === "receber" && data.panel === "boasvindas"
      ? data.modes.includes("delivery")
      : !data.modes.includes("pickup") && data.modes.includes("delivery");
  const math = useMath(delivery);
  const steps = stepsOn(data.view);
  return (
    <>
      <StatusBar solid />
      <div className="sfs__scroll">
        <div className="sfs-scr">
          <Bar
            title={t("storefrontV5.preview.store.checkout")}
            sub={
              steps
                ? t("storefrontV5.preview.store.stepOf", { n: 1, total: 3 })
                : data.network || data.name
            }
          />
          <Steps at={1} />
          <div className="sfs-card">
            <div className="sfs-label sfs-label--plain">
              {t("storefrontV5.preview.store.howReceive")}
            </div>
            <ModesCard flat selected={delivery ? "delivery" : "pickup"} />
          </div>
          {data.cartCoupon && data.caps.coupon ? <CouponCard math={math} /> : null}
          {steps ? <Totals math={math} delivery={delivery} /> : <PayList subtotal={math.subtotal} />}
        </div>
      </div>
      <div className="sfs-addbar">
        <span className="sfs-btn sfs-btn--row">
          <span>
            {t(
              steps
                ? "storefrontV5.preview.store.continue"
                : "storefrontV5.preview.store.placeOrder",
            )}
          </span>
          <span>{formatCurrency(math.total)}</span>
        </span>
      </div>
    </>
  );
}

/** "Crie sua conta" (a tela real de `PasswordLogin`, modo cadastro). */
export function RegisterScreen() {
  const { t } = useTranslation();
  const data = usePreview();
  if (!data.view.customerLoginEnabled)
    return (
      <>
        <StatusBar solid />
        <div className="sfs-404">
          <div>
            <b>{t("storefrontV5.preview.register.offTitle")}</b>
            <small>{t("storefrontV5.preview.register.offBody")}</small>
          </div>
        </div>
      </>
    );
  return (
    <>
      <StatusBar light />
      <div
        className="sfs__scroll"
        {...hot("contacliente", t("storefrontV5.preview.hot.account"))}
      >
        <div className="sfs-entry">
          <span className="sfs-round">
            <ChevronLeft size={20} aria-hidden="true" />
          </span>
          <span className="sfs-entry__mark">
            {initialsOf(data.network || data.name).charAt(0)}
          </span>
          <h2>{t("storefrontV5.preview.register.title")}</h2>
          <p>{data.network || data.name}</p>
        </div>
        <div className="sfs-scr sfs-scr--entry">
          <p className="sfs-muted">{t("storefrontV5.preview.register.body")}</p>
          <div className="sfs-flabel">{t("storefrontV5.preview.register.phone")}</div>
          <div className="sfs-field sfs-field--on">
            {t("storefrontV5.preview.register.phoneSample")}
          </div>
          <div className="sfs-flabel">{t("storefrontV5.preview.register.password")}</div>
          <div className="sfs-field">{"•••••"}</div>
          <small className="sfs-muted sfs-hintline">
            {t("storefrontV5.preview.register.passwordHint")}
          </small>
          <div className="sfs-btn">{t("storefrontV5.preview.register.submit")}</div>
          <div className="sfs-btn sfs-btn--ghost">
            {t("storefrontV5.preview.register.privacy")}
          </div>
        </div>
      </div>
    </>
  );
}

export function PaymentScreen() {
  const { t } = useTranslation();
  const data = usePreview();
  const welcomeFlow = data.panel === "boasvindas";
  const delivery = welcomeFlow && data.modes.includes("delivery");
  const math = useMath(delivery);
  const steps = stepsOn(data.view);
  return (
    <>
      <StatusBar solid />
      <div className="sfs__scroll">
        <div className="sfs-scr">
          <Bar
            title={t("storefrontV5.preview.store.checkout")}
            sub={
              steps
                ? t("storefrontV5.preview.store.stepOf", { n: 2, total: 3 })
                : t("storefrontV5.preview.store.onePage")
            }
          />
          <Steps at={2} />
          {data.view.requireCustomerAccountBeforePayment ? (
            <div
              className="sfs-acct"
              {...hot("contacliente", t("storefrontV5.preview.hot.account"))}
            >
              <UserRound size={20} aria-hidden="true" />
              <span>{t("storefrontV5.preview.store.accountCreated")}</span>
            </div>
          ) : null}
          <PayList subtotal={math.subtotal} />
          {welcomeFlow ? <Totals math={math} delivery={delivery} /> : null}
        </div>
      </div>
      <div className="sfs-addbar">
        <span className="sfs-btn sfs-btn--row">
          <span>{t("storefrontV5.preview.store.continue")}</span>
          <span>{formatCurrency(math.total)}</span>
        </span>
      </div>
    </>
  );
}

export function SentScreen() {
  const { t } = useTranslation();
  const data = usePreview();
  const delivery = data.modes.includes("delivery") && !data.modes.includes("pickup");
  const math = useMath(delivery);
  return (
    <>
      <StatusBar solid />
      <div className="sfs__scroll">
        <div className="sfs-scr sfs-center">
          <div className="sfs-sent__ok">
            <Check size={38} aria-hidden="true" />
          </div>
          <h2 className="sfs-title-xl">{t("storefrontV5.preview.store.sent")}</h2>
          <p className="sfs-muted">
            {t("storefrontV5.preview.store.sentSub", {
              name: data.name,
              number: SAMPLE_ORDER.sent,
            })}
          </p>
          <div className="sfs-card sfs-left">
            {data.bag.map((line) => (
              <div key={line.item.id} className="sfs-row">
                <span>
                  {t("storefrontV5.preview.store.lineItem", {
                    n: line.quantity,
                    name: line.item.name,
                  })}
                </span>
                <b>{formatCurrency(line.item.priceCents * line.quantity)}</b>
              </div>
            ))}
            {math.state === "applied" && math.discount > 0 && data.cartCoupon ? (
              <div className="sfs-row sfs-row--ok">
                <span>
                  {t("storefrontV5.preview.store.couponLine", {
                    code: data.cartCoupon.code,
                  })}
                </span>
                <b>{`−${formatCurrency(math.discount)}`}</b>
              </div>
            ) : null}
            <div className="sfs-row sfs-row--total">
              <span>{t("storefrontV5.preview.store.total")}</span>
              <b>{formatCurrency(math.total)}</b>
            </div>
          </div>
          <div className="sfs-btn">{t("storefrontV5.preview.store.track")}</div>
        </div>
      </div>
    </>
  );
}
