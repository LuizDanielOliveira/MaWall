import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Bike, Package, Salad, TriangleAlert } from "lucide-react";
import type { StorefrontConfigInput } from "../../../../lib/api";
import { Toggle } from "../../../../ui/components/Toggle";
import { StorefrontFieldStatus } from "../../storefront-v5-fields";
import { useStorefrontEngine } from "../engine-context";
import { fulfillmentSignal, type FulfillmentMode } from "../signals";

/*
 * OS TRES JEITOS DE RECEBER COMO CARTOES GRANDES (SPEC §1.1, D1-D3; capturas
 * 14, 18 e 37): Retirada · Entrega · Na mesa, cada um com o interruptor do
 * design system e o estado S3 DENTRO do cartao — oferecido, desligado, ou
 * ligado mas a loja ainda nao oferece (com o porque).
 *
 * Desligar e venda saindo do ar: a pergunta aparece NO LUGAR dos cartoes, com
 * o foco em "Manter ligado" — nunca um modal, nunca um aviso flutuante. Ligar
 * nao pergunta. Os cartoes ficam no DOM (escondidos) durante a pergunta: o
 * interruptor tocado continua sendo o mesmo elemento quando ela fecha.
 *
 * O MESMO componente no quadro (compacto) e no painel. So o do painel leva o
 * gancho `data-field`: com a gaveta aberta, o quadro fica atras do veu, e o
 * interruptor que vale (para o teclado, o leitor de tela e os contratos) e o
 * de dentro do dialogo.
 */
type Mode = {
  mode: FulfillmentMode;
  field: "acceptsPickup" | "acceptsDelivery" | "acceptsTable";
  confirm: "pickupOff" | "deliveryOff" | "tableOff";
};
const MODES: readonly Mode[] = [
  { mode: "pickup", field: "acceptsPickup", confirm: "pickupOff" },
  { mode: "delivery", field: "acceptsDelivery", confirm: "deliveryOff" },
  { mode: "table", field: "acceptsTable", confirm: "tableOff" },
];

function ModeIcon({ mode }: { mode: FulfillmentMode }) {
  if (mode === "pickup") return <Package size={20} />;
  if (mode === "delivery") return <Bike size={20} />;
  return <Salad size={20} />;
}

export function RecebeChoices({ compact = false }: { compact?: boolean }) {
  const { t } = useTranslation();
  const engine = useStorefrontEngine();
  const { view, data } = engine;
  const published = engine.publishedState;
  const [asking, setAsking] = useState<Mode | null>(null);
  const keep = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (asking) keep.current?.focus();
  }, [asking]);
  const qrCount = data.activeTableQrCount;

  /** A frase do cartao: o estado S3 e, quando ligado sem efeito, o porque. */
  function stateLine(item: Mode): {
    text: string;
    tone: "ok" | "warn" | "off";
  } {
    const on = view[item.field] === true;
    if (!on)
      return {
        // No quadro, so "Desligada": o custo de desligar e dito no painel e na
        // pergunta de confirmacao, e o cartao pequeno nao cresce.
        text: t(
          compact
            ? `storefrontV5.cards.recebe.offShort.${item.mode}`
            : `storefrontV5.ops.recebe.off.${item.mode}`,
        ),
        tone: "off",
      };
    const signal = fulfillmentSignal(item.mode, data, published);
    if (signal === "offered")
      return {
        // No quadro, a frase curta ("Oferecida", "8 mesas com QR"): o detalhe
        // (balcao, taxa no endereco) esta no painel, e tres linhas nao cabem
        // no cartao de 1280 px.
        text:
          item.mode === "table"
            ? t(
                compact
                  ? "storefrontV5.cards.recebe.onShortTable"
                  : "storefrontV5.ops.recebe.offeredTable",
                { count: qrCount },
              )
            : t(
                compact
                  ? `storefrontV5.cards.recebe.onShort.${item.mode}`
                  : `storefrontV5.ops.recebe.offered.${item.mode}`,
              ),
        tone: "ok",
      };
    if (signal === "unavailable") {
      const why =
        item.mode === "table"
          ? published?.capabilities.table === false
            ? "release"
            : qrCount < 1
              ? "noQr"
              : "generic"
          : item.mode === "delivery"
            ? "location"
            : "generic";
      return {
        text: t(`storefrontV5.ops.recebe.unavailable.${why}`),
        tone: "warn",
      };
    }
    // "unknown": loja fora do ar, sem endereco ou leitura que nao voltou.
    return {
      text: t(
        data.enabled && data.slug
          ? "storefrontV5.ops.recebe.unverified"
          : "storefrontV5.ops.recebe.unpublished",
      ),
      tone: "warn",
    };
  }

  const commit = (field: Mode["field"], value: boolean) =>
    void engine.onCommit({ [field]: value } as Partial<StorefrontConfigInput>);

  return (
    <div className={`sfx-recebe${compact ? " sfx-recebe--card" : ""}`}>
      <div className="sfx-recebe__grid" hidden={asking !== null}>
        {MODES.map((item) => {
          const on = view[item.field] === true;
          const line = stateLine(item);
          const lockedOn = item.field === "acceptsTable" && !on && qrCount < 1;
          const label = t(`storefrontV5.home.modes.${item.mode}`);
          return (
            <div
              key={item.field}
              className={[
                "sfx-rcard",
                on ? "is-on" : "",
                on && line.tone === "warn" ? "is-warn" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              data-field={compact ? undefined : item.field}
              data-mode={item.mode}
              data-on={on ? "true" : "false"}
            >
              <span className="sfx-rcard__ic" aria-hidden="true">
                <ModeIcon mode={item.mode} />
              </span>
              <span className="sfx-rcard__tog">
                <Toggle
                  checked={on}
                  disabled={!engine.canManage || lockedOn}
                  ariaLabel={label}
                  onChange={(value) => {
                    if (!value) setAsking(item);
                    else commit(item.field, true);
                  }}
                />
              </span>
              <b className="sfx-rcard__t">
                {label}
                <StorefrontFieldStatus
                  states={engine.states}
                  field={item.field}
                  detail={false}
                />
              </b>
              <small className="sfx-rcard__s">
                {line.tone === "warn" ? (
                  <TriangleAlert size={13} aria-hidden="true" />
                ) : null}
                {line.text}
              </small>
              {lockedOn && !compact ? (
                <small className="sfx-rcard__s">
                  {t("storefrontV5.ops.recebe.tableNeedsQr")}
                </small>
              ) : null}
            </div>
          );
        })}
      </div>
      {asking ? (
        <div
          className="sfx-recebe__ask"
          data-field={compact ? undefined : asking.field}
        >
          <div
            className="sfx-confirm"
            role="group"
            aria-label={t(`storefrontV5.shell.confirm.${asking.confirm}`)}
            // Esc aqui e "Manter ligado" e fecha so a pergunta (m4 da revisao
            // de fidelidade); antes ele subia e fechava a gaveta inteira.
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              event.preventDefault();
              event.stopPropagation();
              const field = asking.field;
              const host = event.currentTarget.closest(".sfx-recebe");
              setAsking(null);
              // O foco volta ao interruptor (que continua ligado) depois que a
              // grade reaparece.
              window.requestAnimationFrame(() =>
                host
                  ?.querySelector<HTMLInputElement>(`[data-field="${field}"] input`)
                  ?.focus(),
              );
            }}
          >
            <p className="sfx-confirm__question">
              <TriangleAlert size={16} aria-hidden="true" />
              {t(`storefrontV5.shell.confirm.${asking.confirm}`)}
            </p>
            <p className="sfx-confirm__text">
              {t(`storefrontV5.ops.recebe.confirmBody.${asking.mode}`)}
            </p>
            <div className="sfx-confirm__actions">
              <button
                ref={keep}
                type="button"
                className="sfx-btn"
                onClick={() => setAsking(null)}
              >
                {t("storefrontV5.shell.confirm.keep")}
              </button>
              <button
                type="button"
                className="sfx-btn sfx-btn--danger"
                onClick={() => {
                  const field = asking.field;
                  setAsking(null);
                  commit(field, false);
                }}
              >
                {t("storefrontV5.shell.confirm.turnOff")}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
